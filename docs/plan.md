# Plan: grill-with-ui as the page for Matt Pocock's grilling skills

Created: 2026-12-02
Status: APPROVED
Approved: yes
Iterations: 2
Type: Feature

Baseline: `maralewal/grill-with-ui` `main` at `fc0de40`, identical to `jasonku09/grill-with-ui`
`main`. Unit tests before any change: 60 tests, 56 pass, 4 skipped, 0 fail (Node 24).
Compared against `mattpocock/skills` at `fe3b143` (2026-11-30).

## 1. Direction (decided 2026-12-02)

The interview method belongs to the Pocock skills; grill-with-ui is only the **transport**:
it puts each round on the page instead of the chat, brings the answers back, and keeps the
session.

- The skill calls `grilling`, and in docs mode also `domain-modeling`, instead of restating
  them. It requires those skills to be installed; without them it names what is missing and
  stops.
- Glossary and ADRs are written by `domain-modeling` itself, in its format and at its
  locations. grill-with-ui adds no format and no copy of one.
- Kept from grill-with-ui: the page and its look, staging and one Send, answering in any
  order, free text, the per-question thread, defer and reopen, **Explore deeper**,
  **Visualize**, both wake mechanisms.
- No longer authored by the skill: importance levels, rating chips, axes, multi-select. The
  page and the validator still accept and render them, because old sessions contain them
  and must stay readable.

## 2. How the Pocock skills work today (what the transport must carry)

- `grill-me` calls `grilling`; `grill-with-docs` calls `grilling` and `domain-modeling`.
- `grilling`: a design tree worked in rounds; each round is the whole frontier, numbered,
  each question with a recommended answer and worded so "yes" accepts it. Facts come from
  a fresh-context sub-agent that does not block the rest of the frontier. Done when the
  frontier is empty and the user confirms. It writes no document.
- `domain-modeling`: `GLOSSARY.md` updated inline (`**Term**:`, definition, `_Avoid_:`);
  ADRs as `docs/adr/NNNN-slug.md` with a title and one to three sentences, offered only
  when hard to reverse, surprising, and a real trade-off; a changed decision gets a new ADR
  and the old one is deleted. Locations follow `docs/agents/domain.md` (written by
  `setup-matt-pocock-skills`) and `GLOSSARY-MAP.md` for multi-context repos.

Where grill-with-ui deviates today: it caps a round at three questions, looks facts up
inline, keeps terms and durable decisions only in `state.json` and its own design doc,
reads no repo configuration, and has one mixed variant. Delegating the method removes all
of these at once.

## 3. Implementation

Guard rails: one entry script (`server.ts`, modules in `src/`) plus `page.html`, no runtime
dependency, no build, Node 26+.
(`markdown.mjs` already exists upstream as a test seam for the page's inlined renderer.)

### Step 0: prove the redirect

Before anything else, one real run with a minimal SKILL.md change: does an agent that
loaded `grilling` reliably publish its rounds to the page and stay quiet in the chat? This
is the main risk of the direction. If it does not hold, I stop and report instead of
building on it.

### A. Transport over the Pocock skills

- `/grill-with-ui <topic>` runs `grilling`; `/grill-with-ui docs <topic>` runs `grilling`
  and `domain-modeling`. The mode is stored as `mode: "grill" | "docs"` (`new --mode`).
- A round becomes one patch: one card per question with title, body and the recommended
  answer. Options appear only when the question itself offers choices.
- Page change: a question whose recommendation is free text (`rec.text`) gets an **Accept
  recommendation** control beside the free-text box, so "yes" is one click in both shapes.
- A running fact-finding sub-agent is announced through the existing `note`.
- Docs mode: after `domain-modeling` writes a term, the skill mirrors it into `terms` for
  the Terms panel. An ADR offer goes out as an ordinary question card in the next round;
  once written, the ADR's path is patched onto the decided question as `adr`.
- The skill prints the URL and never passes `--open` (WSL: `http://127.0.0.1:<port>/`
  reaches the Windows browser through WSL2's localhost forwarding).

### B. Session ids and storage

- Id: `YYYY-MM-DD-<slug>`, slug from the topic (lowercase ASCII kebab, 40 characters at
  most) or from `new --slug`; a taken id gets `-2`, `-3`.
- Default location: `<project>/docs/grills/<id>/`. `new --private` keeps today's location,
  `$GRILL_HOME/sessions/<project-key>/<id>/`.

  ```
  docs/grills/
    .gitignore          server.json, listener.json, serve.log, *.tmp (written by `new` if absent)
    2026-12-02-session-storage/
      state.json        machine form, written only through `patch`
      events.jsonl      one line per Send
      log.md            readable record, rendered by the server
      visual.html
  ```

- `events.jsonl` is versioned on purpose: a clone without it would restart `seq` below
  `agent.handled` and lose sends.
- In-repo sessions store `project` and the send line's `session` relative to the project
  root, so no home directory path lands in git. Private and old sessions keep absolute paths.
- `--session` accepts a folder or an id. An id resolves to `docs/grills/<id>` first, then
  `$GRILL_HOME/sessions/<key>/<id>`. Old timestamp ids resolve the same way, so sessions
  under `~/.grill-with-ui` stay readable and resumable. `GRILL_HOME` and `ui.json` are
  unchanged.
- Consequence: in-repo sessions belong to the checkout and branch they were created in,
  not to all worktrees as before.

### C. Decisions are kept

- `state.json` stays the single machine form. It already holds question, options,
  recommendation, answer and thread. Added: `answer.why`, one sentence in the user's words
  taken from their text or thread, or `"accepted the recommendation"`; never invented.
- `log.md` is rendered by `server.mjs` from `state.json` after every successful `patch`:
  id, topic, intent, mode, source document, status, supersedes line, terms, then each
  question with body, options (recommended and chosen marked), recommendation, answer and
  why, status, pros and cons, ADR path, thread.

### D. Loading sessions again

- `sessions` lists both locations (`where: "repo" | "private"`); `--all` adds finished ones.
  `/grill-with-ui resume [id]` continues any unfinished session.
- Archive: two read-only routes, `GET /sessions` and `GET /sessions/<id>/state` (the id is
  checked against the listing). The page gets one **Archive** header button with a panel in
  the style of Terms. Picking a session renders it with the existing locked rendering under
  an "Archive · <id> · read-only" banner with a way back.
- Supersede: an answered question in a finished session shows **Reopen in a new session**.
  It sends `{ "type": "supersede", "from": "<id>", "q": "q3" }`; the terminal form is
  `/grill-with-ui reopen <id> <q>`. The agent runs `new --supersedes <id> --questions q3`,
  which creates a session carrying `supersedes: { "session", "questions" }` and the question
  copied in as open, its old answer shown as `previous`.
- Old sessions are never written: `patch` on a finished session accepts only `finished`,
  `visual` and `agent`. "Superseded by <new id>" is derived on read.

### E. Starting from a document

`new --from <path>` records `source: { "path", "sha256" }`; the header shows the path. The
skill hands the document to `grilling` as the plan to grill. A question may carry
`source: "<heading or quote>"`, shown in the card's crumb line. No assumption about the
document's structure.

### SKILL.md, README, CHANGELOG, licence

- SKILL.md by `writing-for-agents`: it shrinks to the transport steps (start, resume,
  handle a send, finish), each with a checkable completion criterion. Branch-only material
  sits behind pointers: `visualize.md`, `wait-mode.md`, `state-schema.md`. The interview
  method section is deleted in favour of the call to `grilling`. The main file should land
  well under 200 lines, so the orchestrator layout from the global rule is not needed.
- README: fork notice naming `jasonku09/grill-with-ui`, the dependency on
  `mattpocock/skills`, new Files and commands sections.
- `CHANGELOG.md` is new (Keep a Changelog, `Unreleased`). `LICENSE` keeps the original
  copyright line.

### Size

Roughly +200 lines in `server.mjs`, +100 in `page.html`; SKILL.md loses most of its 538.

## 4. Tests and delivery

- `node:test` in `test/server.test.mjs`, test first: create a session (id, location,
  `.gitignore`, `--private`), store answers (`answer.why`, `log.md`), resume by id, archive
  routes, supersede (new session links back, patch on the finished one is refused), read a
  timestamp session from `GRILL_HOME`.
- One real run in the browser from start to Finish, resumed once in between.
- Branch `feat/pocock-transport`, small one-line conventional commits, one pull request
  against `main` of the fork. No pull request upstream.
- Node runs on the host: the tool has no dependencies and is agent tooling, so I treat it
  as covered by the Docker rule's exception.

## 5. Decisions on the open questions (2026-12-02: all as recommended)

Also decided: `server.mjs` is split into TypeScript modules run directly by Node (no build),
Node 26 is the minimum, and `typescript` is a pinned development-only dependency for the
type check. The fork may diverge from the original.

1. **Design doc at Finish.** Recommended now: drop it. `grilling` writes none, `log.md`
   carries every decision, and the visual already lives in the session folder, so Finish
   only confirms shared understanding and locks the session. Alternative: keep writing
   `docs/<slug>-design.md` as today.
2. **Default mode.** Recommended: `/grill-with-ui <topic>` is plain and `docs` is the
   opt-in word, mirroring `grill-me` and `grill-with-docs`.
3. **`--lan`, `--host`, `--open`.** The rule says 127.0.0.1 only and no browser start, but
   upstream has these as opt-in flags with tests. Recommended: leave the code, never use
   them from the skill, so the fork stays mergeable. Alternative: delete them from the fork.
4. **Private session in docs mode.** Glossary and ADRs land in the repo by nature.
   Recommended: allowed, with one terminal line at the start saying so.
5. **Source document.** Recommended: read-only. Alternative: Finish offers to write the
   decisions back into it.
