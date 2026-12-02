# state.json and patches

Reached from SKILL.md before writing a field it does not show, and whenever `patch` rejects a
patch. `state.json` is the session's machine form; `log.md` is rendered from it.

## Patch rules

A patch is shaped like `state.json` (fields below) and carries only what changed:

- `null` deletes a key, at any level: `"answer": null`, `"drawing": null`, `"visual": null`.
- `agent` and `visual` merge one level: keys you give replace those keys; the rest stay.
- `questions` is keyed by `id`. A known id merges one level: each field you give replaces
  that field whole (`rec`, `answer`, `options`, `deps`, `explore`). An unknown id is a new
  question, appended; it needs `round`, `title`, and `rec` (give `body` too);
  `status: "open"`, `deps: []`, `options: []`, `thread: []` and `updated: false` are filled in. An unknown id without `title` is
  an error, not a new question (ids are case-sensitive: `q7`, never `Q7`).
- `thread` (on a question and on `visual`) and `visual.queued` append: list only the new
  messages or bullets.
- `terms` is keyed by `term`: a known term is replaced whole, a new one appended.
- Every other key (`note`, `intent`, `finished`, …) is replaced whole.

**The server stamps every time you leave out**: `agent.since`
whenever you give `agent.status`, `at` on each appended message, `explore.at`, `visual.at`
when `version` changes, `visual.drawing.since`, and `finished.at`. A time you give always
wins; give one only when copying it from a send line (a user's thread message takes the
send's `at`).

A finished session is frozen: `patch` accepts only `finished`, `visual` and `agent` there.

## Fields

`level`, `levelReason`, option `ratings`, `axes`, `multi` and `durable` are fields of sessions
made before the interview moved to the `grilling` skill. The page still shows them; leave them
out of new questions.

```jsonc
{
  "id": "2026-12-02-session-storage", "mode": "grill|docs", "created": "ISO",
  "topic": "…", "intent": "why this grill exists, 1-2 sentences",
  "project": "/abs/path",                                       // private sessions only
  "source": { "path": "docs/spec.md", "sha256": "…" },          // set by new --from
  "supersedes": { "session": "<old id>", "questions": ["q3"] }, // set by new --supersedes
  "agent": { "status": "waiting|working", "since": "ISO", "handled": 3 },
  "note": "optional short sentence shown above the question list",
  "finished": { "at": "ISO" },                                  // after Finish
  "visual": {                                                   // only after a visualize action
    "kind": "prototype|diagram", "version": 3, "at": "ISO",
    "note": "v3: discussion panel moved to the right per Q3",
    "stale": false,                                             // true after decisions the visual does not show yet
    "drawing": { "since": "ISO", "seq": 12 },                   // while a draw runs; version is 0 before the first lands
    "queued": ["feedback: make the sidebar collapsible"],       // draw requests that arrived during a draw
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO" }]
  },
  "terms": [{ "term": "…", "def": "…", "avoid": ["…"] }],
  "questions": [{
    "id": "q7", "round": 4, "deps": ["q2"], "title": "…", "body": "…",
    "source": "§ Storage",                                      // where in the source document it comes from
    "options": [{ "k": "A", "text": "…" }],                     // only when the question itself offers choices
    "rec": { "text": "…", "why": "…" },                         // with options: { "option": "A", "why": "…" }
    "status": "open|answered|deferred|reopened", "updated": false,
    "answer": { "kind": "accept|option|text", "option": "A", "text": "…", "why": "the user's reason" },
    "previous": { "session": "<old id>", "q": "q3", "answer": { … } },  // in a superseding session
    "adr": "docs/adr/0007-….md",                                // docs mode, once the ADR is written
    "explore": { "at": "ISO", "rows": [{ "option": "A", "pros": ["…"], "cons": ["…"] }] },
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO" }]
  }]
}
```

## Send lines

One line per Send, in `events.jsonl` and on `serve`'s stdout. `session` is the session id (the
folder path for a private session).

```jsonc
{ "type": "send", "seq": 12, "at": "ISO", "session": "2026-12-02-session-storage", "actions": [
  { "q": "q15", "type": "answer", "kind": "accept|option|text", "option": "A", "text": "…" },
  { "q": "q8",  "type": "thread", "text": "…" },
  { "q": "q17", "type": "defer" }, { "q": "q3", "type": "reopen" }, { "q": "q9", "type": "explore" },
  { "type": "visualize", "subagent": true }, { "type": "visual-feedback", "text": "…", "subagent": true },
  { "type": "supersede", "from": "<session id>", "q": "q3" },
  { "type": "finish", "subagent": true } ] }   // subagent: the page's Use subagent checkbox; absent means true
```
