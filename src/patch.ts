// `patch`: the agent's only way to write state.json.
import fs from "node:fs";
import path from "node:path";
import tty from "node:tty";
import { writeLog } from "./log.ts";
import { handledOf, isOpen, mustSession } from "./session.ts";
import type { State } from "./types.ts";
import { type Args, type Obj, die, errText, flagValue, isObj, oneLine, print, writeJson } from "./util.ts";
import { PatchError, bad, validateAxesChange, validateState } from "./validate.ts";

// The agent sends only what changed, so the whole state never passes through its context.
//   null deletes a key, at any level
//   agent, visual: merge one level (visual.thread and visual.queued append)
//   questions: keyed by id. A known id merges one level (its thread appends). An unknown id
//     with a title is a new question, appended with defaults; without a title it is an error.
//   terms: keyed by term; a known term is replaced whole, a new one appended
//   any other key: replaced whole
// Before the merge, the server stamps the times the agent leaves out (see stampTimes).
const fieldsOf = (p: Obj, where: string): [string, any][] => {
  if (Object.hasOwn(p, "__proto__")) bad(`"__proto__" in ${where} is not a state.json field`);
  return Object.entries(p);
};
// A value written whole carries no null-valued keys: null means "delete" everywhere.
const clean = (v: any): any => (Array.isArray(v) ? v.map(clean)
  : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, clean(x)])) : v);
const newQuestionDefaults = () => ({ status: "open", deps: [], options: [], thread: [], durable: false, updated: false });
const THREAD = ["thread"];
const FINISHED_KEYS = ["finished", "visual", "agent"];
const VISUAL_APPENDS = ["thread", "queued"];

// Agents do not reliably know the current time, so the server stamps every time the patch
// leaves out (or gives as null); an explicit time in the patch always wins:
//   agent.since          when the patch gives agent.status
//   <q>.explore.at       when the patch gives a question's explore
//   visual.at            when the patch changes visual.version
//   visual.drawing.since when the patch gives visual.drawing
//   finished.at          when the patch gives finished
//   at on each appended message in a question's thread or visual.thread
// Returns a stamped copy of the patch; shapes it does not recognise are left for the merge
// and validation to reject.
function stampTimes(p: Obj, state: unknown, now: string): Obj {
  const fill = (o: any, k: string): any => (isObj(o) && o[k] == null ? { ...o, [k]: now } : o);
  const messages = (list: any): any => (Array.isArray(list) ? list.map((m: any) => fill(m, "at")) : list);
  const out: Obj = { ...p };
  if (isObj(out.agent) && out.agent.status != null) out.agent = fill(out.agent, "since");
  if (isObj(out.finished)) out.finished = fill(out.finished, "at");
  if (Array.isArray(out.questions)) {
    out.questions = out.questions.map((q: any) => {
      if (!isObj(q)) return q;
      const s: Obj = { ...q };
      if (isObj(s.explore)) s.explore = fill(s.explore, "at");
      if ("thread" in s) s.thread = messages(s.thread);
      return s;
    });
  }
  if (isObj(out.visual)) {
    let v = { ...out.visual };
    const current = isObj(state) && isObj(state.visual) ? state.visual.version : undefined;
    if (v.version != null && v.version !== current) v = fill(v, "at");
    if (isObj(v.drawing)) v.drawing = fill(v.drawing, "since");
    if ("thread" in v) v.thread = messages(v.thread);
    out.visual = v;
  }
  return out;
}

function appendTo(current: unknown, added: unknown, where: string): any[] {
  if (!Array.isArray(added)) bad(`${where} in a patch must be an array of the new entries to append`);
  if (current !== undefined && !Array.isArray(current)) bad(`${where} in state.json is not an array`);
  return [...(current || []), ...added.map(clean)];
}
// One level: each key given replaces that key (null deletes it); keys in `appends` append.
function mergeOne(current: unknown, p: unknown, where: string, appends: string[] = []): Obj {
  if (!isObj(p)) bad(`${where} in a patch must be an object`);
  const out: Obj = isObj(current) ? { ...current } : {};
  for (const [k, v] of fieldsOf(p, where)) {
    if (v === null) delete out[k];
    else if (appends.includes(k)) out[k] = appendTo(out[k], v, `${where}.${k}`);
    else out[k] = clean(v);
  }
  return out;
}
function patchQuestions(current: unknown, list: unknown): Obj[] {
  if (!Array.isArray(list)) bad("questions in a patch must be an array of entries, each with an id");
  if (!Array.isArray(current)) bad("questions in state.json is not an array");
  const qs = current.slice();
  for (const p of list) {
    if (!isObj(p) || typeof p.id !== "string" || !p.id) bad("every question entry in a patch needs a string id");
    const i = qs.findIndex((q) => isObj(q) && q.id === p.id);
    if (i >= 0) { qs[i] = mergeOne(qs[i], p, p.id, THREAD); continue; }
    if (p.title == null) {
      const ids = qs.map((q) => q && q.id).join(", ") || "none yet";
      bad(`no question ${JSON.stringify(p.id)} in state.json (ids: ${ids}); a new question needs round, title, and rec`);
    }
    const missing = ["round", "rec"].filter((k) => p[k] == null);
    if (missing.length) bad(`new question ${p.id} needs ${missing.join(" and ")}`);
    const q = mergeOne({}, p, p.id, THREAD);
    for (const [k, d] of Object.entries(newQuestionDefaults())) if (!(k in q)) q[k] = d;
    qs.push(q);
  }
  return qs;
}
function patchTerms(current: unknown, list: unknown): Obj[] {
  if (!Array.isArray(list)) bad("terms in a patch must be an array of entries, each with a term");
  if (current != null && !Array.isArray(current)) bad("terms in state.json is not an array");
  const ts: Obj[] = ((current as Obj[] | null | undefined) || []).slice();
  for (const t of list) {
    if (!isObj(t) || typeof t.term !== "string" || !t.term) bad("every term entry in a patch needs a string term");
    const i = ts.findIndex((x) => isObj(x) && x.term === t.term);
    if (i >= 0) ts[i] = clean(t); else ts.push(clean(t));
  }
  return ts;
}
export function applyPatch(state: Obj, p: unknown, now: string): Obj {
  if (!isObj(p)) bad("the patch must be a JSON object shaped like state.json");
  const out: Obj = { ...state };
  for (const [k, v] of fieldsOf(stampTimes(p, state, now), "the patch")) {
    if (v === null) delete out[k];
    else if (k === "agent") out.agent = mergeOne(out.agent, v, "agent");
    else if (k === "visual") out.visual = mergeOne(out.visual, v, "visual", VISUAL_APPENDS);
    else if (k === "questions") out.questions = patchQuestions(out.questions, v);
    else if (k === "terms") out.terms = patchTerms(out.terms, v);
    else out[k] = clean(v);
  }
  return out;
}

export function cmdPatch(o: Args): void {
  const session = mustSession(o);
  const file = path.join(session, "state.json");
  let text: string;
  if (o.flags.file !== undefined) {
    const patchFile = flagValue(o, "file");
    if (!patchFile) die("--file needs a path");
    try { text = fs.readFileSync(path.resolve(patchFile), "utf8"); } catch (e) { die(`cannot read the patch file ${patchFile}: ${errText(e)}`); }
  } else {
    // tty.isatty, not process.stdin.isTTY: touching process.stdin creates a stream that makes fd 0
    // non-blocking, and the read below would then fail with EAGAIN if the patch has not arrived yet.
    if (tty.isatty(0)) die("no patch: pipe a JSON patch on stdin or pass --file <path>");
    try { text = fs.readFileSync(0, "utf8"); } catch (e) { die(`cannot read the patch from stdin: ${errText(e)}`); }
  }
  if (!text.trim()) die("empty patch: send a JSON object shaped like state.json");
  let p: unknown;
  try { p = JSON.parse(text); } catch (e) { die(`the patch is not valid JSON (state.json unchanged): ${errText(e)}`); }
  if (!fs.existsSync(file)) die(`no state.json in ${session}; \`new\` creates it`);
  let state: Obj;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { die(`state.json in ${session} is not valid JSON, so it was not patched: ${errText(e)}`); }
  // A finished session is a record others may have read: only Finish's own bookkeeping still lands.
  const frozen = isObj(state.finished) && isObj(p) ? Object.keys(p).filter((k) => !FINISHED_KEYS.includes(k) || (k === "finished" && p[k] === null)) : [];
  if (frozen.length) {
    const id = path.basename(session);
    die(`patch rejected (state.json unchanged): session ${id} is finished and is never rewritten (the patch changes ${frozen.join(", ")}); reopen a question in a new session: new --supersedes ${id} --questions <q>`);
  }
  let next: Obj;
  try { next = applyPatch(state, p, new Date().toISOString()); validateState(next); validateAxesChange(state, next); } catch (e) {
    // Every failure owes the caller one line, never a stack trace: an error the merge never
    // expected (a patch nested deep enough to overflow clean, say) reports the same way.
    die(e instanceof PatchError ? `patch rejected (state.json unchanged): ${oneLine(e.message)}`
      : `could not apply the patch (state.json unchanged): ${errText(e)}`);
  }
  let bytes: number;
  try { bytes = writeJson(file, next); } catch (e) { die(`could not write state.json: ${errText(e)}`, 1); }
  try { writeLog(session, next as State); } catch (e) { die(`state.json was written, but log.md could not be: ${errText(e)}`, 1); }
  // One short line, never the state itself: keeping the state out of the agent's context is the point.
  const valid = next as State;
  print({ ok: true, questions: valid.questions.length, open: valid.questions.filter(isOpen).length, handled: handledOf(valid), bytes });
}
