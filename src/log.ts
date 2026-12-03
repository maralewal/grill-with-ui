// log.md: the readable record of a session, rendered from state.json after every patch so it
// can be read without this tool.
import path from "node:path";
import type { Answer, Question, Rec, State } from "./types.ts";
import { writeText } from "./util.ts";

const label = (id: string): string => id.toUpperCase();
const keysOf = (x: Rec | Answer | undefined): string[] => (x?.options ?? (x?.option ? [x.option] : []));
const day = (iso: string | undefined): string => (iso ?? "").slice(0, 10);

function pick(q: Question, keys: string[]): string {
  const texts = keys.map((k) => q.options?.find((o) => o.k === k)?.text ?? "").filter(Boolean);
  return keys.join(" + ") + (texts.length ? ` — ${texts.join("; ")}` : "");
}
/** The answer in words: the chosen option(s) with their text, the user's own text, or the accepted recommendation. */
export function answerText(q: Question, a: Answer | undefined = q.answer): string {
  if (!a) return "";
  if (a.kind === "text") return a.text ?? "";
  const keys = keysOf(a).length ? keysOf(a) : a.kind === "accept" ? keysOf(q.rec) : [];
  return keys.length ? pick(q, keys) : (q.rec.text ?? "accepted the recommendation");
}
const recText = (q: Question): string => [keysOf(q.rec).join(" + ") || q.rec.text, q.rec.why].filter(Boolean).join(" — ");

function decision(q: Question): string {
  const head = `- **${label(q.id)} — ${q.title}**`;
  if (q.status !== "answered" || !q.answer) return `${head} _${q.status === "answered" ? "open" : q.status}_`;
  return `${head} ${answerText(q).replace(/\.$/, "")}.${q.answer.why ? ` _Why:_ ${q.answer.why}` : ""}`;
}

function record(q: Question): string[] {
  const out = [`### ${label(q.id)} — ${q.title}`, ""];
  out.push([`Round ${q.round}`, q.status, q.deps?.length ? `after ${q.deps.map(label).join(", ")}` : "root", q.source ? `from: ${q.source}` : ""].filter(Boolean).join(" · "), "");
  if (q.body) out.push(q.body, "");
  if (q.options?.length) {
    const rec = keysOf(q.rec), chosen = q.status === "answered" ? keysOf(q.answer?.kind === "accept" && !keysOf(q.answer).length ? q.rec : q.answer) : [];
    for (const o of q.options) out.push(`- ${o.k}: ${o.text ?? ""}${rec.includes(o.k) ? " (recommended)" : ""}${chosen.includes(o.k) ? " (chosen)" : ""}`);
    out.push("");
  }
  if (recText(q)) out.push(`**Recommendation:** ${recText(q)}`, "");
  if (q.status === "answered" && q.answer) {
    out.push(`**Answer:** ${answerText(q)}`, "");
    if (q.answer.why) out.push(`**Why:** ${q.answer.why}`, "");
  }
  if (q.previous) out.push(`**Previous answer** (session \`${q.previous.session}\`, ${label(q.previous.q)}): ${answerText(q, q.previous.answer) || "none"}`, "");
  if (q.adr) out.push(`**ADR:** ${q.adr}`, "");
  if (q.explore?.rows.length) {
    out.push("Pros and cons:", "");
    for (const r of q.explore.rows) out.push(`- ${r.option ?? ""}: pros: ${(r.pros ?? []).join("; ") || "none"}. Cons: ${(r.cons ?? []).join("; ") || "none"}.`);
    out.push("");
  }
  if (q.thread?.length) {
    out.push("Discussion:", "");
    for (const m of q.thread) out.push(`- **${m.who}**: ${m.text}`);
    out.push("");
  }
  return out;
}

export function renderLog(st: State, id: string): string {
  const qs = Array.isArray(st.questions) ? st.questions : [];
  const out = [`# ${st.topic || id}`, "", `- Session: \`${id}\``];
  if (st.created) out.push(`- Created: ${day(st.created)}`);
  if (st.mode) out.push(`- Mode: ${st.mode}`);
  out.push(`- Status: ${st.finished ? `finished${st.finished.at ? ` ${day(st.finished.at)}` : ""}` : "in progress"}`);
  if (st.intent) out.push(`- Intent: ${st.intent}`);
  if (st.source) out.push(`- Source document: \`${st.source.path}\``);
  if (st.supersedes) out.push(`- Supersedes: \`${st.supersedes.session}\` (${st.supersedes.questions.map(label).join(", ")})`);
  if (st.finished?.doc) out.push(`- Design doc: \`${st.finished.doc}\``);
  out.push("", "## Decisions", "", ...(qs.length ? qs.map(decision) : ["No questions yet."]), "");
  if (st.terms?.length) {
    out.push("## Terms", "");
    for (const t of st.terms) out.push(`**${t.term}**: ${t.def ?? ""}`, ...(t.avoid?.length ? [`_Avoid_: ${t.avoid.join(", ")}`] : []), "");
  }
  if (qs.length) out.push("## Questions", "", ...qs.flatMap(record));
  return out.join("\n").replace(/\n+$/, "\n");
}

export const writeLog = (session: string, st: State): void => { writeText(path.join(session, "log.md"), renderLog(st, st.id ?? path.basename(session))); };
