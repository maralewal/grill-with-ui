// Session folders: where they live, how they are created, listed and read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { Question, SendEvent, State } from "./types.ts";
import { type Args, die, flagValue, print, writeJson } from "./util.ts";

export const HOME = process.env.GRILL_HOME || path.join(os.homedir(), ".grill-with-ui");

export function mustSession(o: Args): string {
  const given = flagValue(o, "session");
  if (!given) die("--session <dir> is required");
  const dir = path.resolve(given);
  if (!fs.existsSync(dir)) die(`no such session folder: ${dir}`);
  return dir;
}

// ---- session key: git common root (all worktrees share it), cwd outside git ----
export function projectRoot(cwd: string): string {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return fs.realpathSync(path.dirname(common));
  } catch { return fs.realpathSync(cwd); }
}
export const keyOf = (root: string): string => root.replace(/^[\\/]+/, "").replace(/[\\/:]+/g, "-");
function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function cmdNew(o: Args): void {
  const project = projectRoot(process.cwd());
  const key = keyOf(project);
  const dir = path.join(HOME, "sessions", key);
  fs.mkdirSync(dir, { recursive: true });
  const id = stamp();
  let session = path.join(dir, id);
  for (let n = 2; fs.existsSync(session); n++) session = path.join(dir, `${id}-${n}`);
  fs.mkdirSync(session);
  const now = new Date().toISOString();
  const topic = flagValue(o, "topic") ?? "", intent = flagValue(o, "intent") ?? "", doc = flagValue(o, "doc") ?? "";
  writeJson(path.join(session, "state.json"), {
    topic, intent, doc, project, created: now, agent: { status: "working", since: now }, terms: [], questions: [],
  });
  fs.writeFileSync(path.join(session, "events.jsonl"), "");
  print({ session, key, project, id: path.basename(session), doc, intent });
}

// ---- events.jsonl helpers ----
export function readEvents(file: string): { line: string; ev: SendEvent }[] {
  if (!fs.existsSync(file)) return [];
  const out: { line: string; ev: SendEvent }[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push({ line, ev: JSON.parse(line) }); } catch { /* partial or corrupt line: skip */ }
  }
  return out;
}
export const lastSeq = (file: string): number => readEvents(file).reduce((m, { ev }) => Math.max(m, Number(ev.seq) || 0), 0);
export function readState(session: string): State | null {
  try { return JSON.parse(fs.readFileSync(path.join(session, "state.json"), "utf8")); } catch { return null; }
}
export const isOpen = (q: Question): boolean => q.status === "open" || q.status === "reopened";
export const handledOf = (st: State | null): number => Number(st?.agent?.handled) || 0;

// ---- sessions (for resume) ----
export function cmdSessions(o: Args): void {
  const dir = path.join(HOME, "sessions", keyOf(projectRoot(process.cwd())));
  if (!fs.existsSync(dir)) return;
  const rows = [];
  for (const id of fs.readdirSync(dir)) {
    const session = path.join(dir, id);
    const st = readState(session);
    if (!st) continue;
    const qs = Array.isArray(st.questions) ? st.questions : [];
    rows.push({
      session, id, topic: st.topic || "", intent: st.intent || "", doc: st.doc || "", created: st.created || "", finished: st.finished || null,
      open: qs.filter(isOpen).length, answered: qs.filter((q) => q.status === "answered").length,
      handled: handledOf(st), lastSeq: lastSeq(path.join(session, "events.jsonl")),
    });
  }
  rows.sort((a, b) => (b.created < a.created ? -1 : b.created > a.created ? 1 : b.id.localeCompare(a.id)));
  for (const r of rows) if (o.flags.all || !r.finished) print(r);
}

// ---- pending (replay on resume) ----
export function cmdPending(o: Args): void {
  const session = mustSession(o);
  const handled = handledOf(readState(session));
  for (const { line, ev } of readEvents(path.join(session, "events.jsonl"))) {
    if ((Number(ev.seq) || 0) > handled) process.stdout.write(line + "\n");
  }
}
