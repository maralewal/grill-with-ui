// Tests for session ids and storage: in-repo and private sessions, log.md, resume by id,
// the archive routes, superseding a finished session, and old sessions under GRILL_HOME.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "server.ts");
const home = mkdtempSync(join(tmpdir(), "grill-home-"));
const env = { ...process.env, GRILL_HOME: home };
const project = () => realpathSync(mkdtempSync(join(tmpdir(), "grill-proj-")));
const run = (cwd, args, input) => execFileSync(process.execPath, [SERVER, ...args], { encoding: "utf8", env, cwd, input }).trim();
const fails = (cwd, args, input) => spawnSync(process.execPath, [SERVER, ...args], { encoding: "utf8", env, cwd, input });
const create = (cwd, args = ["--topic", "Session storage"]) => JSON.parse(run(cwd, ["new", ...args]));
const patch = (cwd, id, p) => JSON.parse(run(cwd, ["patch", "--session", id], JSON.stringify(p)));
const stateOf = (dir) => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
const sessions = (cwd, args = []) => run(cwd, ["sessions", ...args]).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const today = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const question = (extra = {}) => ({ id: "q1", round: 1, title: "Where do sessions live?", body: "Everything else hangs on this.",
  options: [{ k: "A", text: "In the repo" }, { k: "B", text: "In the home folder" }], rec: { option: "A", why: "Versioned and readable." }, ...extra });
const answered = { id: "q1", status: "answered", answer: { kind: "option", option: "B", why: "The topic is confidential." },
  thread: [{ who: "user", text: "What breaks with A?" }, { who: "agent", text: "Nothing breaks; it becomes public." }] };

async function serve(cwd, id) {
  const child = spawn(process.execPath, [SERVER, "serve", "--session", id], { env, cwd, stdio: ["ignore", "pipe", "inherit"] });
  const ready = await new Promise((res) => { let buf = ""; child.stdout.on("data", (d) => { buf += d; const i = buf.indexOf("\n"); if (i >= 0) res(JSON.parse(buf.slice(0, i))); }); });
  return { url: ready.url, stop: () => new Promise((res) => { child.on("exit", res); child.kill(); }) };
}

test("new: a session gets a dated, readable id and lives in the project under docs/grills", () => {
  const cwd = project();
  const out = create(cwd, ["--topic", "Wo liegen Sitzungen? Größe & Übersicht!"]);
  assert.equal(out.id, `${today()}-wo-liegen-sitzungen-grosse-ubersicht`);
  assert.equal(out.session, join(cwd, "docs", "grills", out.id));
  const state = stateOf(out.session);
  assert.equal(state.id, out.id);
  assert.equal(state.mode, "grill");
  assert.equal(JSON.stringify(state).includes(cwd), false, "an in-repo session stores no absolute path");
  assert.equal(readFileSync(join(cwd, "docs", "grills", ".gitignore"), "utf8"), "server.json\nlistener.json\nserve.log\n*.tmp\n");
  assert.ok(existsSync(join(out.session, "events.jsonl")));
  assert.match(readFileSync(join(out.session, "log.md"), "utf8"), /^# Wo liegen Sitzungen\?/);
});

test("new: a taken id gets a counter, --slug names the session, a long topic is cut at 40 characters", () => {
  const cwd = project();
  assert.equal(create(cwd).id, `${today()}-session-storage`);
  assert.equal(create(cwd).id, `${today()}-session-storage-2`);
  assert.equal(create(cwd, ["--topic", "Anything", "--slug", "Auth Flow"]).id, `${today()}-auth-flow`);
  const long = create(cwd, ["--topic", "one two three four five six seven eight nine ten eleven twelve"]).id;
  assert.ok(long.length <= 11 + 40 && !long.endsWith("-"), long);
  assert.equal(create(cwd, ["--topic", "???"]).id, `${today()}-session`);
});

test("new --private: the session stays outside the project, under GRILL_HOME", () => {
  const cwd = project();
  const out = create(cwd, ["--topic", "Salaries", "--private"]);
  assert.ok(out.session.startsWith(join(home, "sessions") + "/"), out.session);
  assert.equal(out.id, `${today()}-salaries`);
  assert.equal(existsSync(join(cwd, "docs")), false);
  assert.equal(stateOf(out.session).project, cwd);
});

test("new: --mode docs is stored, an unknown mode is refused", () => {
  const cwd = project();
  assert.equal(stateOf(create(cwd, ["--topic", "T", "--mode", "docs"]).session).mode, "docs");
  const r = fails(cwd, ["new", "--topic", "T", "--mode", "loud"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--mode must be grill or docs/);
});

test("new --from: the source document is recorded with its hash; a missing one is refused", () => {
  const cwd = project();
  writeFileSync(join(cwd, "spec.md"), "# Spec\n\nUndecided: storage.\n");
  const state = stateOf(create(cwd, ["--topic", "Spec", "--from", "spec.md"]).session);
  assert.deepEqual(state.source, { path: "spec.md", sha256: createHash("sha256").update("# Spec\n\nUndecided: storage.\n").digest("hex") });
  const r = fails(cwd, ["new", "--topic", "Spec", "--from", "nope.md"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read the source document nope\.md/);
});

test("patch: an answer keeps its why, and log.md tells the whole decision without the tool", () => {
  const cwd = project();
  const { id, session } = create(cwd, ["--topic", "Session storage", "--intent", "Make sessions versioned."]);
  patch(cwd, id, { terms: [{ term: "Session", def: "One grilling run.", avoid: ["run"] }], questions: [question()] });
  patch(cwd, id, { agent: { status: "waiting", handled: 1 }, questions: [answered,
    { id: "q2", round: 2, deps: ["q1"], title: "Name the folder?", rec: { text: "Yes: docs/grills.", why: "Short." } }] });
  assert.equal(stateOf(session).questions[0].answer.why, "The topic is confidential.");
  const log = readFileSync(join(session, "log.md"), "utf8");
  for (const piece of ["# Session storage", `Session: \`${id}\``, "Make sessions versioned.", "**Session**: One grilling run.", "_Avoid_: run",
    "### Q1 — Where do sessions live?", "Everything else hangs on this.", "- A: In the repo (recommended)", "- B: In the home folder (chosen)",
    "**Recommendation:** A — Versioned and readable.", "**Answer:** B — In the home folder", "**Why:** The topic is confidential.",
    "- **user**: What breaks with A?", "- **agent**: Nothing breaks; it becomes public.", "### Q2 — Name the folder?", "after Q1", "**Recommendation:** Yes: docs/grills. — Short."]) {
    assert.ok(log.includes(piece), `log.md lacks ${JSON.stringify(piece)}:\n${log}`);
  }
  assert.match(log, /## Decisions\n\n- \*\*Q1 — Where do sessions live\?\*\* B — In the home folder\. _Why:_ The topic is confidential\.\n- \*\*Q2 — Name the folder\?\*\* _open_/);
  const bad = fails(cwd, ["patch", "--session", id], JSON.stringify({ questions: [{ id: "q1", answer: { kind: "accept", why: 7 } }] }));
  assert.match(bad.stderr, /q1\.answer\.why must be a string/);
});

test("resume by id: every command takes the id, for any unfinished session, repo or private", () => {
  const cwd = project();
  const a = create(cwd, ["--topic", "First"]), b = create(cwd, ["--topic", "Second"]), c = create(cwd, ["--topic", "Third", "--private"]);
  patch(cwd, b.id, { finished: {} });
  assert.deepEqual(sessions(cwd).map((r) => [r.id, r.where]).sort(), [[a.id, "repo"], [c.id, "private"]]);
  assert.equal(sessions(cwd, ["--all"]).length, 3);
  writeFileSync(join(a.session, "events.jsonl"), JSON.stringify({ type: "send", seq: 1, at: "2026-12-02T10:00:00Z", session: a.id, actions: [{ type: "finish" }] }) + "\n");
  assert.equal(JSON.parse(run(cwd, ["pending", "--session", a.id])).seq, 1);
  assert.equal(patch(cwd, c.id, { note: "resumed" }).ok, true);
  assert.equal(stateOf(c.session).note, "resumed");
  const r = fails(cwd, ["pending", "--session", "2026-01-01-nope"]);
  assert.match(r.stderr, /no such session: 2026-01-01-nope/);
});

test("serve: a send in an in-repo session names the session by id, and the archive routes list and read the project's sessions", async (t) => {
  const cwd = project();
  const old = create(cwd, ["--topic", "Old one"]), live = create(cwd, ["--topic", "Live one"]), secret = create(cwd, ["--topic", "Secret", "--private"]);
  patch(cwd, old.id, { questions: [question()] });
  patch(cwd, old.id, { questions: [answered], finished: {} });
  const s = await serve(cwd, live.id); t.after(s.stop);
  await fetch(s.url + "send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actions: [{ type: "finish" }] }) });
  const line = readFileSync(join(live.session, "events.jsonl"), "utf8");
  assert.equal(JSON.parse(line).session, live.id);
  assert.equal(line.includes(cwd), false);

  const list = await (await fetch(s.url + "sessions")).json();
  assert.deepEqual(list.map((r) => r.id).sort(), [live.id, old.id, secret.id].sort());
  assert.equal(list.find((r) => r.id === live.id).current, true);
  assert.equal(list.find((r) => r.id === old.id).answered, 1);
  assert.ok(list.find((r) => r.id === old.id).finished);
  assert.equal(JSON.stringify(list).includes(cwd), false, "the listing carries no folder paths");
  const state = await (await fetch(`${s.url}sessions/${old.id}/state`)).json();
  assert.equal(state.questions[0].thread[1].text, "Nothing breaks; it becomes public.");
  for (const id of ["nope", "..%2F..%2Fetc", encodeURIComponent("../" + old.id)]) {
    assert.equal((await fetch(`${s.url}sessions/${id}/state`)).status, 404, id);
  }
});

test("supersede: reopening a question of a finished session starts a new session; the old one is never rewritten", () => {
  const cwd = project();
  const old = create(cwd, ["--topic", "Storage"]);
  patch(cwd, old.id, { questions: [question(), question({ id: "q2", title: "Second?" })] });
  const unfinished = fails(cwd, ["new", "--supersedes", old.id, "--questions", "q1"]);
  assert.match(unfinished.stderr, /is not finished; resume it instead/);
  patch(cwd, old.id, { questions: [answered], finished: {} });
  const before = readFileSync(join(old.session, "state.json"), "utf8");

  const next = create(cwd, ["--supersedes", old.id, "--questions", "q1"]);
  assert.equal(next.id, `${today()}-storage-2`);
  const state = stateOf(next.session);
  assert.equal(state.topic, "Storage");
  assert.deepEqual(state.supersedes, { session: old.id, questions: ["q1"] });
  assert.equal(state.questions.length, 1);
  const q = state.questions[0];
  assert.deepEqual([q.id, q.round, q.status, q.title], ["q1", 1, "open", "Where do sessions live?"]);
  assert.deepEqual(q.previous, { session: old.id, q: "q1", answer: { kind: "option", option: "B", why: "The topic is confidential." } });
  assert.equal(q.answer, undefined);
  assert.match(readFileSync(join(next.session, "log.md"), "utf8"), new RegExp(`Supersedes: \`${old.id}\` \\(Q1\\)`));

  const refused = fails(cwd, ["patch", "--session", old.id], JSON.stringify({ questions: [{ id: "q1", status: "reopened" }] }));
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /is finished and is never rewritten/);
  assert.equal(readFileSync(join(old.session, "state.json"), "utf8"), before);
  assert.equal(patch(cwd, old.id, { finished: { visual: "visual.html" } }).ok, true, "Finish may still record its visual");

  const rows = sessions(cwd, ["--all"]);
  assert.deepEqual(rows.find((r) => r.id === old.id).supersededBy, [{ session: next.id, questions: ["q1"] }]);
  assert.deepEqual(rows.find((r) => r.id === next.id).supersedes, { session: old.id, questions: ["q1"] });
  const unknown = fails(cwd, ["new", "--supersedes", old.id, "--questions", "q9"]);
  assert.match(unknown.stderr, /no question q9 in/);
});

test("old sessions under GRILL_HOME stay listed, readable and resumable by their timestamp id", async (t) => {
  const cwd = project();
  const key = cwd.replace(/^\//, "").replace(/\//g, "-");
  const dir = join(home, "sessions", key, "20261102-141530");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ topic: "Old grill", intent: "", doc: "docs/old-design.md", project: cwd, created: "2026-11-02T13:15:30.000Z",
    agent: { status: "waiting", since: "2026-11-02T13:20:00.000Z", handled: 1 }, terms: [],
    questions: [{ id: "q1", round: 1, deps: [], title: "Old question", level: "check", levelReason: "high stakes, clear answer",
      options: [{ k: "A", text: "Yes", ratings: { ux: "good" } }], rec: { option: "A", why: "Because." }, status: "answered", answer: { kind: "accept", option: "A" }, thread: [], durable: true, updated: false }] }));
  writeFileSync(join(dir, "events.jsonl"), JSON.stringify({ type: "send", seq: 1, at: "2026-11-02T13:19:00Z", session: dir, actions: [] }) + "\n"
    + JSON.stringify({ type: "send", seq: 2, at: "2026-11-02T13:25:00Z", session: dir, actions: [{ q: "q1", type: "reopen" }] }) + "\n");

  const row = sessions(cwd).find((r) => r.id === "20261102-141530");
  assert.deepEqual([row.topic, row.where, row.answered, row.lastSeq], ["Old grill", "private", 1, 2]);
  assert.equal(JSON.parse(run(cwd, ["pending", "--session", "20261102-141530"])).seq, 2);
  assert.equal(patch(cwd, "20261102-141530", { agent: { handled: 2 }, questions: [{ id: "q1", status: "reopened", answer: null }] }).open, 1);
  assert.match(readFileSync(join(dir, "log.md"), "utf8"), /### Q1 — Old question/);

  const live = create(cwd, ["--topic", "New grill"]);
  const s = await serve(cwd, live.id); t.after(s.stop);
  assert.equal((await (await fetch(`${s.url}sessions/20261102-141530/state`)).json()).topic, "Old grill");
});

test("a finished session cannot be unfinished by a patch", () => {
  const cwd = project();
  const { id } = create(cwd);
  patch(cwd, id, { finished: {} });
  const r = fails(cwd, ["patch", "--session", id], JSON.stringify({ finished: null }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /is finished and is never rewritten/);
});
