// The shape of state.json that the page and SKILL.md rely on.
import { type Obj, isObj } from "./util.ts";

// The shape the page and SKILL.md rely on (the schema at the end of SKILL.md). Every field the
// page reads is checked for the type the render uses it as: a list it maps is an array, and text
// it shows is a string. Text goes through String() on the page, which throws on an object whose
// own toString is not a function, so "any value" is not safe there. Optional fields stay optional.
export class PatchError extends Error {}
export function bad(msg: string): never { throw new PatchError(msg); }

const STATUSES = ["open", "answered", "deferred", "reopened"];
const ANSWER_KINDS = ["accept", "option", "text"];
// Importance levels and option ratings. A grill without `axes` uses these four; a question
// without `level` and an option without `ratings` render as before (no pill, no chips).
const LEVELS = ["skim", "check", "careful", "yours"];
const RATINGS = ["good", "mixed", "poor", "na"];
const DEFAULT_AXES = [{ key: "ux", name: "User experience" }, { key: "correct", name: "Technical correctness" }, { key: "risk", name: "Risk" }, { key: "cost", name: "Cost" }];
type Test = (v: any) => boolean;
export function validateState(s: Obj): void {
  const need = (ok: unknown, msg: string): void => { if (!ok) bad(msg); };
  const str: Test = (v) => typeof v === "string";
  const strs: Test = (v) => Array.isArray(v) && v.every(str);
  const bool: Test = (v) => typeof v === "boolean";
  const count: Test = (v) => Number.isInteger(v) && v >= 0;
  const check = (o: Obj, k: string, ok: Test, msg: string): void => { if (k in o) need(ok(o[k]), msg); };
  const texts = (o: Obj, keys: string[], where: string): void => { for (const k of keys) check(o, k, str, `${where}.${k} must be a string`); };
  const messages = (list: any, where: string): void => {
    need(Array.isArray(list), `${where} must be an array`);
    list.forEach((m: any, i: number) => need(isObj(m) && (m.who === "user" || m.who === "agent") && str(m.text) && (m.at === undefined || str(m.at)),
      `${where}[${i}] must be {"who":"user"|"agent","text":"…","at":"ISO"}`));
  };
  for (const k of ["id", "topic", "intent", "doc", "project", "created", "note"]) check(s, k, str, `${k} must be a string`);
  check(s, "mode", (v) => v === "grill" || v === "docs", 'mode must be "grill" or "docs"');
  check(s, "source", (v) => isObj(v) && str(v.path) && str(v.sha256), 'source must be {"path","sha256"}');
  check(s, "supersedes", (v) => isObj(v) && str(v.session) && strs(v.questions), 'supersedes must be {"session","questions":[…]}');
  if ("finished" in s) {
    need(isObj(s.finished), 'finished must be an object ({"doc","visual","at"})');
    texts(s.finished, ["doc", "visual", "at"], "finished");
  }
  if ("agent" in s) {
    need(isObj(s.agent), "agent must be an object");
    check(s.agent, "status", (v) => v === "waiting" || v === "working", 'agent.status must be "waiting" or "working"');
    check(s.agent, "since", str, "agent.since must be an ISO time string");
    check(s.agent, "handled", count, "agent.handled must be a whole number (the seq of the last handled send)");
  }
  if ("terms" in s) {
    need(Array.isArray(s.terms), "terms must be an array");
    s.terms.forEach((t: any, i: number) => {
      need(isObj(t) && str(t.term), `terms[${i}] needs a string term`);
      const w = `term ${JSON.stringify(t.term)}`;
      check(t, "def", str, `${w}: def must be a string`);
      check(t, "avoid", strs, `${w}: avoid must be an array of strings`);
    });
  }
  let axisKeys = DEFAULT_AXES.map((a) => a.key);
  if ("axes" in s) {
    need(Array.isArray(s.axes) && s.axes.length > 0, 'axes must be a non-empty array of {"key","name"}; leave it out (patch null) for the default four');
    const seen = new Set();
    s.axes.forEach((a: any, i: number) => {
      need(isObj(a) && str(a.key) && a.key.trim() !== "" && str(a.name) && a.name.trim() !== "", `axes[${i}] must be {"key","name"} with a non-empty string key and name`);
      need(!seen.has(a.key), `axis key ${a.key} appears twice in axes`); seen.add(a.key);
    });
    axisKeys = s.axes.map((a: any) => a.key);
  }
  need(Array.isArray(s.questions), "questions must be an array");
  const ids = new Set();
  s.questions.forEach((q: any, i: number) => {
    need(isObj(q) && str(q.id) && q.id !== "", `questions[${i}] needs a string id`);
    const w = q.id;
    need(!ids.has(w), `question id ${w} appears twice`); ids.add(w);
    need(Number.isFinite(q.round), `${w}.round must be a number`);
    need(str(q.title), `${w}.title must be a string`);
    need(STATUSES.includes(q.status), `${w}.status must be one of ${STATUSES.join("|")}`);
    need(isObj(q.rec), `${w}.rec must be an object ({"option","why"}, {"options","why"} or {"text","why"})`);
    texts(q.rec, ["option", "text", "why"], `${w}.rec`);
    check(q.rec, "options", strs, `${w}.rec.options must be an array of option letters`);
    check(q, "multi", bool, `${w}.multi must be true or false`);
    check(q, "body", str, `${w}.body must be a string`);
    check(q, "deps", strs, `${w}.deps must be an array of question ids`);
    check(q, "options", (v) => Array.isArray(v) && v.every((x) => isObj(x) && str(x.k) && (!("text" in x) || str(x.text))),
      `${w}.options must be an array of {"k","text"} with string k and text`);
    check(q, "level", (v) => LEVELS.includes(v), `${w}.level must be one of ${LEVELS.join("|")}`);
    check(q, "levelReason", str, `${w}.levelReason must be a string`);
    if ("level" in q) need(str(q.levelReason) && q.levelReason.trim() !== "", `${w}.levelReason is required with a level: a short line saying what drove it ("high stakes, close call")`);
    (q.options || []).forEach((o: any, i: number) => {
      if (!("ratings" in o)) return;
      const where = `${w}.options[${i}].ratings`;
      // Your call means the axes do not separate the options, so ratings there would be noise.
      need(q.level !== "yours", `${w} is a Your-call question (level "yours"), so its options carry no ratings: drop ${where}`);
      need(isObj(o.ratings), `${where} must be an object from axis key to ${RATINGS.join("|")}`);
      for (const [k, v] of Object.entries(o.ratings)) {
        need(axisKeys.includes(k), `${where}: ${k} is not an axis of this grill (axes: ${axisKeys.join(", ")})`);
        need(RATINGS.includes(v as string), `${where}.${k} must be one of ${RATINGS.join("|")}`);
      }
    });
    if ("answer" in q) {
      need(isObj(q.answer) && ANSWER_KINDS.includes(q.answer.kind), `${w}.answer.kind must be one of ${ANSWER_KINDS.join("|")}`);
      texts(q.answer, ["option", "text", "why"], `${w}.answer`);
      check(q.answer, "options", strs, `${w}.answer.options must be an array of option letters`);
    }
    if ("explore" in q) {
      const e = q.explore;
      need(isObj(e) && Array.isArray(e.rows), `${w}.explore must be {"at","rows":[…]}`);
      check(e, "at", str, `${w}.explore.at must be an ISO time string`);
      e.rows.forEach((r: any, i: number) => {
        const where = `${w}.explore.rows[${i}]`;
        need(isObj(r), `${where} must be {"option","pros":[…],"cons":[…]}`);
        check(r, "option", str, `${where}.option must be a string`);
        for (const k of ["pros", "cons"]) check(r, k, strs, `${where}.${k} must be an array of strings`);
      });
    }
    texts(q, ["source", "adr"], w);
    check(q, "previous", (v) => isObj(v) && str(v.session) && str(v.q), `${w}.previous must be {"session","q","answer"}`);
    for (const k of ["durable", "updated"]) check(q, k, bool, `${w}.${k} must be true or false`);
    if ("thread" in q) messages(q.thread, `${w}.thread`);
  });
  if ("visual" in s) {
    const v = s.visual;
    need(isObj(v), "visual must be an object");
    check(v, "kind", (x) => x === "prototype" || x === "diagram", 'visual.kind must be "prototype" or "diagram"');
    check(v, "version", count, "visual.version must be a whole number");
    need("kind" in v && "version" in v, "visual needs kind and version; the first Visualize draw creates it (version 0)");
    check(v, "stale", bool, "visual.stale must be true or false");
    texts(v, ["note", "at"], "visual");
    check(v, "drawing", (x) => isObj(x) && (!("since" in x) || str(x.since)), 'visual.drawing must be {"since":"ISO","seq":N}');
    check(v, "queued", strs, "visual.queued must be an array of strings");
    if ("thread" in v) messages(v.thread, "visual.thread");
  }
}

export function validateAxesChange(previous: Obj, next: Obj): void {
  const hasRatings = (s: Obj): boolean => Array.isArray(s.questions) && s.questions.some((q: any) => Array.isArray(q?.options)
    && q.options.some((o: any) => isObj(o?.ratings) && Object.keys(o.ratings).length > 0));
  if (!hasRatings(previous) || !hasRatings(next)) return;
  const axes = (s: Obj): string => JSON.stringify((s.axes ?? DEFAULT_AXES).map(({ key, name }: { key: string; name: string }) => [key, name]));
  if (axes(previous) !== axes(next)) bad("axes cannot change while ratings remain; choose axes before rating options");
}
