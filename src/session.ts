// Session folders: where they live, how they are named, created, found, listed and read.
//
// A session lives in the project, at <checkout>/docs/grills/<id>/, so it is versioned and other
// agents can read it. `new --private` keeps it under GRILL_HOME instead, where sessions made
// before ids existed (timestamp names) also stay.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { writeLog } from "./log.ts";
import type { Question, SendEvent, State } from "./types.ts";
import { type Args, die, errText, flagValue, print, writeJson } from "./util.ts";

export const HOME = process.env.GRILL_HOME || path.join(os.homedir(), ".grill-with-ui");
const REPO_DIR = ["docs", "grills"];
// Runtime files of a running server; everything else in a session folder is worth versioning.
const GITIGNORE = "server.json\nlistener.json\nserve.log\n*.tmp\n";
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MODES = ["grill", "docs"];

const git = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
/** The git common root, shared by every worktree; the working directory outside git. Keys private sessions. */
export function projectRoot(cwd: string): string {
  try { return fs.realpathSync(path.dirname(git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))); } catch { return fs.realpathSync(cwd); }
}
/** The checkout the command runs in: in-repo sessions belong to it and travel with its branch. */
function checkoutRoot(cwd: string): string {
  try { return fs.realpathSync(git(cwd, ["rev-parse", "--show-toplevel"])); } catch { return fs.realpathSync(cwd); }
}
export const keyOf = (root: string): string => root.replace(/^[\\/]+/, "").replace(/[\\/:]+/g, "-");
const privateDir = (cwd: string): string => path.join(HOME, "sessions", keyOf(projectRoot(cwd)));
const repoDir = (root: string): string => path.join(root, ...REPO_DIR);
export const isPrivate = (session: string): boolean => !path.relative(HOME, session).startsWith("..");
/** How a session names itself in what it stores: its id in the repo (no home path lands in git), its folder otherwise. */
export const refOf = (session: string): string => (isPrivate(session) ? session : path.basename(session));

/** The folders that hold a project's sessions, in-repo first. */
const dirsFrom = (cwd: string): string[] => [repoDir(checkoutRoot(cwd)), privateDir(cwd)];
/** The same, found from one of the project's sessions (the server knows only the session it serves). */
export function dirsOf(session: string): string[] {
  const parent = path.dirname(session);
  if (!isPrivate(session)) return dirsFrom(path.resolve(parent, "..", ".."));
  const project = readState(session)?.project;
  return project && fs.existsSync(project) ? [repoDir(project), parent] : [parent];
}

/** A session given as a folder or as an id; an id is looked up in the repo first, then under GRILL_HOME. */
export function resolveSession(given: string, cwd = process.cwd()): string {
  const dir = path.resolve(cwd, given);
  if (fs.existsSync(dir)) return dir;
  if (!ID.test(given)) die(`no such session folder: ${dir}`);
  const found = dirsFrom(cwd).map((d) => path.join(d, given)).find((d) => fs.existsSync(d));
  return found ?? die(`no such session: ${given} (looked in ${dirsFrom(cwd).join(" and ")})`);
}
export function mustSession(o: Args): string {
  const given = flagValue(o, "session");
  if (!given) die("--session <id or dir> is required");
  return resolveSession(given);
}

const slugify = (s: string): string => s.replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "session";
function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The questions a new session reopens from a finished one, as open round-1 questions that remember the old answer. */
function reopened(oldId: string, old: State, wanted: string[]): Question[] {
  return wanted.map((qid, i) => {
    const q = old.questions.find((x) => x.id === qid) ?? die(`no question ${qid} in ${oldId} (ids: ${old.questions.map((x) => x.id).join(", ") || "none"})`);
    const { id: _id, round: _round, deps: _deps, status: _status, answer, thread: _thread, explore: _explore, updated: _updated, previous: _previous, adr: _adr, ...kept } = q;
    return { ...kept, id: `q${i + 1}`, round: 1, deps: [], status: "open", thread: [], updated: false, previous: { session: oldId, q: qid, ...(answer ? { answer } : {}) } };
  });
}

export function cmdNew(o: Args): void {
  const cwd = process.cwd(), root = checkoutRoot(cwd), project = projectRoot(cwd);
  const mode = flagValue(o, "mode") ?? "grill";
  if (!MODES.includes(mode)) die(`--mode must be ${MODES.join(" or ")}`);

  let questions: Question[] = [], supersedes: State["supersedes"], inherited = "";
  const oldRef = flagValue(o, "supersedes");
  if (oldRef) {
    const oldDir = resolveSession(oldRef), old = readState(oldDir), oldId = path.basename(oldDir);
    if (!old) die(`no readable state.json in ${oldDir}`);
    if (!old.finished) die(`session ${oldId} is not finished; resume it instead of superseding it`);
    const wanted = (flagValue(o, "questions") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!wanted.length) die("--supersedes needs --questions <q1,q2,…>: the questions to reopen");
    questions = reopened(oldId, old, wanted);
    supersedes = { session: oldId, questions: wanted };
    inherited = old.topic ?? "";
  }

  let source: State["source"];
  const from = flagValue(o, "from");
  if (from) {
    const file = path.resolve(cwd, from);
    let bytes: Buffer;
    try { bytes = fs.readFileSync(file); } catch (e) { die(`cannot read the source document ${from}: ${errText(e)}`); }
    const rel = path.relative(root, fs.realpathSync(file));
    source = { path: rel.startsWith("..") ? file : rel, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
  }

  const topic = flagValue(o, "topic") ?? inherited, intent = flagValue(o, "intent") ?? "", doc = flagValue(o, "doc") ?? "";
  const dir = o.flags.private ? privateDir(cwd) : repoDir(root);
  fs.mkdirSync(dir, { recursive: true });
  if (!o.flags.private && !fs.existsSync(path.join(dir, ".gitignore"))) fs.writeFileSync(path.join(dir, ".gitignore"), GITIGNORE);
  const base = `${today()}-${slugify(flagValue(o, "slug") ?? topic)}`;
  let id = base;
  for (let n = 2; fs.existsSync(path.join(dir, id)); n++) id = `${base}-${n}`;
  const session = path.join(dir, id);
  fs.mkdirSync(session);

  const now = new Date().toISOString();
  const state: State = {
    id, topic, intent, doc, mode: mode as State["mode"], ...(source ? { source } : {}), ...(supersedes ? { supersedes } : {}),
    ...(o.flags.private ? { project } : {}), created: now, agent: { status: "working", since: now }, terms: [], questions,
  };
  writeJson(path.join(session, "state.json"), state);
  fs.writeFileSync(path.join(session, "events.jsonl"), "");
  writeLog(session, state);
  print({ session, key: keyOf(project), project, id, doc, intent });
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

// ---- listing (resume, archive) ----
export interface SessionRow {
  session: string; id: string; where: "repo" | "private"; topic: string; intent: string; doc: string; mode: string; created: string;
  finished: State["finished"] | null; open: number; answered: number; handled: number; lastSeq: number;
  supersedes?: State["supersedes"]; supersededBy?: { session: string; questions: string[] }[];
}
/** Every session in the given folders, newest first. "Superseded by" is derived here: an old session is never written. */
export function listSessions(dirs: string[]): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir)) {
      const session = path.join(dir, id);
      const st = readState(session);
      if (!st || rows.some((r) => r.id === id)) continue;
      const qs = Array.isArray(st.questions) ? st.questions : [];
      rows.push({
        session, id, where: isPrivate(session) ? "private" : "repo", topic: st.topic || "", intent: st.intent || "", doc: st.doc || "",
        mode: st.mode || "grill", created: st.created || "", finished: st.finished || null,
        open: qs.filter(isOpen).length, answered: qs.filter((q) => q.status === "answered").length,
        handled: handledOf(st), lastSeq: lastSeq(path.join(session, "events.jsonl")), ...(st.supersedes ? { supersedes: st.supersedes } : {}),
      });
    }
  }
  for (const r of rows) {
    const by = rows.filter((x) => x.supersedes?.session === r.id).map((x) => ({ session: x.id, questions: x.supersedes!.questions }));
    if (by.length) r.supersededBy = by;
  }
  return rows.sort((a, b) => (b.created < a.created ? -1 : b.created > a.created ? 1 : b.id.localeCompare(a.id)));
}
export function cmdSessions(o: Args): void {
  for (const r of listSessions(dirsFrom(process.cwd()))) if (o.flags.all || !r.finished) print(r);
}

// ---- pending (replay on resume) ----
export function cmdPending(o: Args): void {
  const session = mustSession(o);
  const handled = handledOf(readState(session));
  for (const { line, ev } of readEvents(path.join(session, "events.jsonl"))) {
    if ((Number(ev.seq) || 0) > handled) process.stdout.write(line + "\n");
  }
}
