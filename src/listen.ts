// Is an agent listening for sends? Plus `wait`, the blocking listener for agents without a Monitor tool.
import fs from "node:fs";
import path from "node:path";
import tty from "node:tty";
import { mustSession, lastSeq, readEvents } from "./session.ts";
import { type Args, flagValue, writeJson } from "./util.ts";

// The page warns when no agent is listening, because sends then only queue. A sign of life is a
// heartbeat from a running `wait` (listener.json) or a patch (state.json's mtime: only the agent
// writes it). It counts for LISTENER_FRESH_MS: the wait loop re-runs `wait` every few seconds, so
// this spans the gap between one wait and the next, yet a listener that is gone shows within
// half a minute. A `serve` whose output a Monitor reads is itself the listener (see stdoutIsRead).
const LISTENER_FRESH_MS = 30_000;
const HEARTBEAT_MS = 2000;

export interface Listener { listening: boolean; via: "serve" | "wait" | "patch" | null; at: string | null; session: string }

// Does anything read what this process prints? Under a Monitor stdout is a pipe the harness
// reads. Detached (stdout is serve.log), sent to /dev/null or NUL, or left on a terminal, nobody
// is. If stdout cannot be inspected, assume a pipe: a false "nobody listening" is the worse error.
export function stdoutIsRead(): boolean {
  if (tty.isatty(1)) return false;
  try { const s = fs.fstatSync(1); return !(s.isFile() || s.isCharacterDevice()); } catch { return true; }
}
export function listenerOf(session: string, selfListening: boolean): Listener {
  if (selfListening) return { listening: true, via: "serve", at: new Date().toISOString(), session };
  const signs: { via: "wait" | "patch"; t: number }[] = [];
  try { const t = Date.parse(JSON.parse(fs.readFileSync(path.join(session, "listener.json"), "utf8")).at); if (Number.isFinite(t)) signs.push({ via: "wait", t }); } catch { /* no wait has run */ }
  try { signs.push({ via: "patch", t: fs.statSync(path.join(session, "state.json")).mtimeMs }); } catch { /* no state */ }
  const last = signs.sort((a, b) => b.t - a.t)[0];
  if (!last) return { listening: false, via: null, at: null, session };
  return { listening: Date.now() - last.t <= LISTENER_FRESH_MS, via: last.via, at: new Date(last.t).toISOString(), session };
}

// ---- wait (blocking, for agents without a Monitor tool) ----
export function cmdWait(o: Args): void {
  const session = mustSession(o);
  const events = path.join(session, "events.jsonl");
  // No --after: everything already on disk counts as seen, snapshotted here at startup. A send
  // that lands while this process is still booting is therefore waited past rather than
  // returned, which is why wait mode passes --after <agent.handled> explicitly.
  const afterFlag = flagValue(o, "after");
  const after = afterFlag !== undefined ? Number(afterFlag) : lastSeq(events);
  const deadline = Date.now() + Number(flagValue(o, "timeout") ?? 480) * 1000;
  // The heartbeat tells the page an agent is listening (see listenerOf). A failed write only
  // costs one beat, so it never stops the wait.
  const listenerFile = path.join(session, "listener.json");
  let beat = 0;
  const tick = (): void => {
    if (Date.now() - beat >= HEARTBEAT_MS) {
      beat = Date.now();
      try { writeJson(listenerFile, { via: "wait", pid: process.pid, at: new Date().toISOString() }); } catch { /* next beat */ }
    }
    for (const { line, ev } of readEvents(events)) {
      if ((Number(ev.seq) || 0) > after) { process.stdout.write(line + "\n"); process.exit(0); }
    }
    if (Date.now() >= deadline) process.exit(3);
    setTimeout(tick, 250);
  };
  tick();
}
