// `serve`: the page server whose stdout wakes the agent, its detached form, and `url`.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { listenerOf, stdoutIsRead } from "./listen.ts";
import { HOME, dirsOf, lastSeq, listSessions, mustSession, refOf } from "./session.ts";
import { type Args, die, flagValue, oneLine, print, sleep, writeJson } from "./util.ts";

// The entry script (server.ts), for re-spawning it detached, and the page beside it.
const SELF = fs.realpathSync(process.argv[1]!);
const PAGE = path.join(path.dirname(SELF), "page.html");
// ui.json is global, not per session: the theme must survive a new grill on a new port.
const THEMES = ["system", "light", "dark"];
const uiFile = path.join(HOME, "ui.json");
const readTheme = (): string => {
  try { const t = JSON.parse(fs.readFileSync(uiFile, "utf8")).theme; return THEMES.includes(t) ? t : "system"; } catch { return "system"; }
};

// ---- serve ----
// A printed URL is a promise the server keeps: the LAN URL is printed only
// when the server actually listens beyond loopback (--lan or an --host that
// binds all interfaces). The default stays loopback-only.
function lanIPv4All(): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a && a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}
// Prefer the Wi-Fi-style private ranges over VPN/carrier addresses: on a machine
// with Tailscale the first non-internal IPv4 can be 100.x, not the LAN one.
function isRFC1918(ip: string): boolean {
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("192.168.")) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m) { const n = Number(m[1]); return n >= 16 && n <= 31; }
  return false;
}
function lanIPv4(): string | null {
  const all = lanIPv4All();
  return all.find(isRFC1918) || all[0] || null;
}
// Loopback in the forms Node reports it: 127.0.0.1, ::1, and IPv4-mapped ::ffff:127.0.0.1.
function isLoopbackAddr(addr: string | undefined): boolean {
  if (!addr) return true;
  if (addr === "::1") return true;
  const v4 = addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  return v4 === "127.0.0.1";
}
function isLoopbackHost(h: string): boolean {
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "::ffff:127.0.0.1";
}
function defaultOpener(url: string): string[] | null {
  if (process.platform === "darwin") return ["open", url];
  if (process.platform === "win32") return ["cmd", "/c", "start", "", url];
  if (process.platform === "linux" || process.platform === "freebsd" || process.platform === "openbsd") return ["xdg-open", url];
  return null;
}
// Best effort by contract: diagnostics go to stderr, stdout keeps the
// ready-plus-sends protocol untouched, and a failed launch never fails setup.
// Exactly one stderr line, once the outcome is known: a missing opener (ENOENT)
// and one that exits non-zero (xdg-open on a headless box) both say "open it by
// hand" — the URL the agent prints is then the way in.
function openPage(url: string, command: string | null): void {
  const argv = command ? [command, url] : defaultOpener(url);
  if (!argv) { process.stderr.write(`grill: no browser opener on this platform; open ${url} by hand\n`); return; }
  let reported = false;
  const report = (ok: boolean): void => {
    if (reported) return;
    reported = true;
    process.stderr.write(ok ? `grill: opened ${url} in the browser\n` : `grill: could not open ${url} automatically; open it by hand\n`);
  };
  let child;
  try {
    child = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
  } catch {
    report(false);
    return;
  }
  child.on("error", () => report(false));
  child.on("exit", (code) => report(code === 0));
  child.unref();
}
export function cmdServe(o: Args): void | Promise<void> {
  const session = mustSession(o);
  const explicitHost = o.flags.host !== undefined ? (flagValue(o, "host") ?? "") : null;
  if (o.flags.lan && explicitHost !== null) die("use --lan or --host <addr>, not both");
  const openCommand = flagValue(o, "open-command") ?? null;
  if (o.flags["open-command"] === true) die("--open-command needs a program path");
  if (o.flags.open && openCommand) die("use --open or --open-command <program>, not both");
  let host = "127.0.0.1";
  let needLanUrl = false;
  if (o.flags.lan) {
    if (!lanIPv4()) die("--lan needs a LAN IPv4 interface and none was found");
    host = "0.0.0.0";
    needLanUrl = true;
  } else if (explicitHost !== null) {
    if (!explicitHost) die("--host needs an address");
    host = explicitHost;
  }
  // Flags are checked here, before detaching, so a bad combination fails in the foreground. The
  // detached child gets every other flag (--lan, --host, --open ...) and does the opening itself,
  // once it listens.
  if (o.flags.detach) return serveDetached(session);
  const anyInterface = host === "0.0.0.0" || host === "::";
  // LAN exposure needs a per-serve secret: 128 bits minted fresh on every serve.
  // It travels in the printed LAN URL (?t=...) and is required on every request
  // whose socket is not loopback. Loopback keeps today's behavior untouched.
  const exposed = needLanUrl || anyInterface || !isLoopbackHost(host);
  const lanToken = exposed ? crypto.randomBytes(16).toString("hex") : null;
  const tokenOk = (got: string | null): boolean => {
    if (!lanToken || typeof got !== "string" || !got) return false;
    const a = Buffer.from(got), b = Buffer.from(lanToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const events = path.join(session, "events.jsonl");
  const stateFile = path.join(session, "state.json");
  const serverFile = path.join(session, "server.json");
  const selfListening = stdoutIsRead();
  let seq = lastSeq(events);
  let lastGoodState: string | null = null;
  let selfHosts: string[] = [];
  let selfOrigins: string[] = [];

  const send = (res: http.ServerResponse, code: number, body: string | Buffer, type: string, headers: http.OutgoingHttpHeaders = {}): void => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...headers }); res.end(body); };
  const json = (res: http.ServerResponse, code: number, obj: unknown, headers?: http.OutgoingHttpHeaders): void => send(res, code, JSON.stringify(obj), "application/json", headers);
  // A Send is a few KB even with long thread messages; 1 MB is generous and keeps a runaway
  // or hostile client from growing this process without bound. Rejects with TOO_LARGE.
  const MAX_BODY = 1024 * 1024;
  const TOO_LARGE = Symbol("too large");
  const readBody = (req: http.IncomingMessage) => new Promise<string>((resolve, reject) => {
    if (Number(req.headers["content-length"]) > MAX_BODY) return reject(TOO_LARGE);
    const chunks: Buffer[] = []; let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > MAX_BODY) { req.removeAllListeners("data"); reject(TOO_LARGE); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
  // Closing the socket while the client is still writing makes the kernel reset the connection
  // and the client never sees the 413. So the rest is read and dropped (never kept), and a
  // client still sending 2 s later is cut off.
  const tooLarge = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    req.resume();
    setTimeout(() => { if (!req.complete) req.socket.destroy(); }, 2000).unref();
    json(res, 413, { error: "request body too large (limit 1 MB)" });
  };
  // DNS rebinding: a web page whose hostname the attacker re-points at 127.0.0.1 becomes
  // "same-origin" with this server in the browser's eyes and could read /state, /events and
  // /visual. Its requests still carry the attacker's hostname in Host, so answer only requests
  // addressed to this server's own loopback names. A mode that listens beyond loopback adds
  // its own host:port to selfHosts (and so to selfOrigins). In LAN mode a non-loopback socket
  // that presents a valid token may use any Host (the page opened as http://<name>.local:<port>/?t=…):
  // the token is the authentication there, and a rebinding page cannot know it. A loopback
  // socket gets no such pass: a foreign Host on loopback is refused whatever the query says.
  const hostAllowed = (req: http.IncomingMessage, u: URL): boolean => selfHosts.includes(String(req.headers.host || "").toLowerCase())
    || (!!lanToken && !isLoopbackAddr(req.socket.remoteAddress) && tokenOk(u.searchParams.get("t")));
  // Browsers set Origin on every POST, same-origin or not; reject a mismatch so another tab (or
  // the sandboxed visual iframe, whose Origin is "null") can't forge a request. No Origin at all —
  // curl, wait mode, this project's own tests — is still allowed. http://localhost:<port> is this
  // same server, so that spelling passes too. In LAN mode a valid token is the authentication, so
  // it skips the allowlist (the page may be opened as http://<name>.local:<port>/?t=…), except for
  // the opaque "null" origin: the visual iframe's src carries the token too.
  const originOk = (req: http.IncomingMessage, u: URL): boolean => {
    const o = req.headers.origin;
    if (o === undefined || selfOrigins.includes(o)) return true;
    return o !== "null" && tokenOk(u.searchParams.get("t"));
  };

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const { pathname } = u;
    if (!hostAllowed(req, u)) return json(res, 403, { error: "unrecognized Host header" });
    // Without the token a LAN neighbor could curl a send into the agent's
    // monitor (no-Origin requests are allowed on loopback, where only local
    // processes can reach the port). Gate every non-loopback socket, all paths.
    if (lanToken && !isLoopbackAddr(req.socket.remoteAddress)) {
      if (!tokenOk(u.searchParams.get("t"))) return json(res, 403, { error: "missing or invalid LAN token" });
    }
    if (req.method === "GET" && pathname === "/") {
      const html = fs.readFileSync(PAGE, "utf8").replace("__GRILL_THEME__", readTheme());
      return send(res, 200, html, "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/state") {
      // `patch` swaps state.json in atomically, but a hand-written file can be caught mid-write:
      // then serve the last parse that worked.
      try { const raw = fs.readFileSync(stateFile, "utf8"); JSON.parse(raw); lastGoodState = raw; } catch { /* keep lastGoodState */ }
      if (lastGoodState === null) return json(res, 404, { error: "no state" });
      return send(res, 200, lastGoodState, "application/json");
    }
    if (req.method === "GET" && pathname === "/listener") return json(res, 200, listenerOf(session, selfListening));
    if (req.method === "GET" && pathname === "/events") return send(res, 200, fs.existsSync(events) ? fs.readFileSync(events) : "", "application/x-ndjson");
    if (req.method === "GET" && pathname === "/visual") {
      const visual = path.join(session, "visual.html"); // written only by the agent; shown by the page in a sandboxed iframe
      if (!fs.existsSync(visual)) return json(res, 404, { error: "no visual" });
      // The iframe's sandbox attribute only applies inside the page; this header sandboxes the
      // visual wherever it is opened (a new tab, a bookmark), so its scripts never get this
      // server's origin and with it /state, /events or a same-origin /send.
      return send(res, 200, fs.readFileSync(visual), "text/html; charset=utf-8", { "content-security-policy": "sandbox allow-scripts" });
    }
    // The archive: this project's other sessions, read-only. An id is served only when the listing knows it.
    if (req.method === "GET" && pathname === "/sessions") {
      return json(res, 200, listSessions(dirsOf(session)).map(({ session: dir, ...row }) => ({ ...row, current: dir === session })));
    }
    const archived = req.method === "GET" ? /^\/sessions\/([^/]+)\/(state|visual)$/.exec(pathname) : null;
    if (archived) {
      let id = ""; try { id = decodeURIComponent(archived[1]!); } catch { /* malformed: no such id */ }
      const file = path.join(listSessions(dirsOf(session)).find((r) => r.id === id)?.session ?? "", archived[2] === "state" ? "state.json" : "visual.html");
      if (!id || !path.isAbsolute(file) || !fs.existsSync(file)) return json(res, 404, { error: "no such session" });
      return archived[2] === "state" ? send(res, 200, fs.readFileSync(file), "application/json")
        : send(res, 200, fs.readFileSync(file), "text/html; charset=utf-8", { "content-security-policy": "sandbox allow-scripts" });
    }
    if (req.method === "POST" && pathname === "/send") {
      if (!originOk(req, u)) return json(res, 403, { error: "cross-origin request rejected" });
      let parsed;
      try { parsed = JSON.parse(await readBody(req)); } catch (e) { return e === TOO_LARGE ? tooLarge(req, res) : json(res, 400, { error: "body must be JSON" }); }
      if (!parsed || !Array.isArray(parsed.actions) || parsed.actions.length === 0) return json(res, 400, { error: "actions must be a non-empty array" });
      const line = JSON.stringify({ type: "send", seq: ++seq, at: new Date().toISOString(), session: refOf(session), actions: parsed.actions });
      fs.appendFileSync(events, line + "\n");
      process.stdout.write(line + "\n"); // this is what wakes the agent
      return json(res, 200, { ok: true, seq });
    }
    if (req.method === "POST" && pathname === "/theme") {
      if (!originOk(req, u)) return json(res, 403, { error: "cross-origin request rejected" });
      let t;
      try { t = JSON.parse(await readBody(req)).theme; } catch (e) { if (e === TOO_LARGE) return tooLarge(req, res); }
      if (!THEMES.includes(t)) return json(res, 400, { error: "theme must be system, light or dark" });
      writeJson(uiFile, { theme: t });
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: "not found" });
  });
  // Port choice: an explicit --port wins; otherwise retry last time's port (so an open tab
  // just resumes polling after a restart) and fall back to ephemeral if it is taken.
  const explicit = flagValue(o, "port") !== undefined;
  let attempt = explicit ? Number(flagValue(o, "port")) : rememberedPort(serverFile);
  srv.on("error", (e: NodeJS.ErrnoException) => {
    if (!srv.listening && !explicit && attempt !== 0 && e.code === "EADDRINUSE") { attempt = 0; srv.listen(0, host); return; }
    die(`server error: ${e.message}`, 1);
  });
  srv.on("listening", () => {
    const { port } = srv.address() as import("node:net").AddressInfo;
    const display = anyInterface ? "127.0.0.1" : host;
    let url = `http://${display}:${port}/`;
    let lanUrl: string | null = null;
    if (lanToken && (needLanUrl || anyInterface)) {
      const lan = lanIPv4();
      if (lan) lanUrl = `http://${lan}:${port}/?t=${lanToken}`;
    } else if (lanToken) {
      // Explicit --host with a non-loopback address: the primary URL is the LAN URL.
      url = `http://${display}:${port}/?t=${lanToken}`;
    }
    // Every URL printed above names a host this server answers to.
    selfHosts = ["127.0.0.1", "localhost", "[::1]"].map((h) => `${h}:${port}`);
    if (lanUrl) selfHosts.push(new URL(lanUrl).host);
    if (!anyInterface && display !== "127.0.0.1" && display !== "localhost") {
      const h = display.toLowerCase();
      selfHosts.push(`${h.includes(":") && !h.startsWith("[") ? `[${h}]` : h}:${port}`);
    }
    selfOrigins = selfHosts.map((h) => `http://${h}`);
    writeJson(serverFile, { url, port, pid: process.pid, started: new Date().toISOString(), host, ...(lanUrl ? { lanUrl } : {}) });
    print({ type: "ready", url, session, ...(lanUrl ? { lanUrl } : {}) });
    if (o.flags.open || openCommand) openPage(url, openCommand);
  });
  srv.listen(attempt, host);
  // server.json stays on exit on purpose: it remembers the port for the next serve, and
  // `url` checks the pid before trusting it.
  const bye = (): never => process.exit(0);
  process.on("SIGINT", bye); process.on("SIGTERM", bye); process.on("SIGHUP", bye);
}

// ---- serve --detach (wait mode, every OS) ----
// A server started as a harness background task, or with a shell `&` that keeps the harness's
// pipes open, can hold the agent's turn so `wait` never runs (issue #33). Instead this process
// starts the same server as a detached child with its output in serve.log and no inherited pipes,
// waits until it is listening, prints its ready line, and exits.
interface ServerInfo { url: string; port: number; pid: number; lanUrl?: string }
async function runningServer(session: string): Promise<ServerInfo | null> {
  let info: ServerInfo | null;
  try { info = JSON.parse(fs.readFileSync(path.join(session, "server.json"), "utf8")); } catch { return null; }
  if (!info || !info.url || !info.pid || !alive(info.pid)) return null;
  try { // the pid may have been reused: trust it only if the server at that url answers for this session
    const probe = new URL(info.url); probe.pathname = "/listener"; // keeps a --host URL's ?t= token
    const r = await fetch(probe, { signal: AbortSignal.timeout(2000) });
    return r.ok && ((await r.json()) as { session?: string }).session === session ? info : null;
  } catch { return null; }
}
async function serveDetached(session: string): Promise<void> {
  const serverFile = path.join(session, "server.json");
  const log = path.join(session, "serve.log");
  const running = await runningServer(session);
  if (running) return print({ type: "ready", url: running.url, session, ...(running.lanUrl ? { lanUrl: running.lanUrl } : {}), pid: running.pid, log, already: true });
  const out = fs.openSync(log, "w");
  // windowsHide: no console window on Windows. detached: its own process group (POSIX: a new
  // session, so a closing terminal's SIGHUP does not reach it).
  const child = spawn(process.execPath, [SELF, ...process.argv.slice(2).filter((a) => a !== "--detach")],
    { detached: true, stdio: ["ignore", out, out], windowsHide: true });
  fs.closeSync(out);
  let exited: string | null = null;
  child.on("exit", (code, signal) => { exited = signal || `exit ${code}`; });
  child.on("error", (e) => { exited = e.message; });
  const lastLogLine = (): string => {
    try { return (fs.readFileSync(log, "utf8").trim().split("\n").pop() || "").replace(/^grill: /, ""); } catch { return ""; }
  };
  const fail = (why: string): never => { const last = oneLine(lastLogLine()); die(`serve --detach: ${why}${last ? `: ${last}` : ""}; see ${log}`, 1); };
  const deadline = Date.now() + 10_000;
  for (;;) {
    let info: ServerInfo | null = null;
    try { info = JSON.parse(fs.readFileSync(serverFile, "utf8")); } catch { /* not written yet */ }
    if (info && info.pid === child.pid && info.url) {
      child.unref();
      return print({ type: "ready", url: info.url, session, ...(info.lanUrl ? { lanUrl: info.lanUrl } : {}), pid: child.pid, log });
    }
    if (exited) return fail(`the server stopped before it was ready (${exited})`);
    if (Date.now() > deadline) { try { process.kill(child.pid!); } catch { /* already gone */ } return fail("the server did not start within 10s"); }
    await sleep(50);
  }
}

function rememberedPort(serverFile: string): number {
  try { const p = Number(JSON.parse(fs.readFileSync(serverFile, "utf8")).port); return Number.isInteger(p) && p > 0 ? p : 0; } catch { return 0; }
}

// ---- url ----
function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch { return false; } }
export function cmdUrl(o: Args): void {
  const session = mustSession(o);
  const serverFile = path.join(session, "server.json");
  const deadline = Date.now() + Number(flagValue(o, "timeout") ?? 5) * 1000;
  const tick = (): void => {
    try {
      const info = JSON.parse(fs.readFileSync(serverFile, "utf8"));
      if (info.url && (!info.pid || alive(info.pid))) {
        process.stdout.write(info.url + "\n");
        if (o.flags.all && info.lanUrl) process.stdout.write(info.lanUrl + "\n");
        process.exit(0);
      }
    } catch { /* not there yet */ }
    if (Date.now() >= deadline) die(`no running server for ${session}`, 1);
    setTimeout(tick, 100);
  };
  tick();
}
