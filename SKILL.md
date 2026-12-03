---
name: grill-with-ui
description: Run a grilling interview on a local browser page instead of the chat, with every session saved in the project. Use when the user says "grill with ui" or invokes /grill-with-ui with a topic, "docs", "resume" or "reopen".
---

# grill-with-ui

A **transport** for the `grilling` skill. The interview is `grilling`'s: the design tree, the
rounds, the frontier, the recommendations, the fact-finding. Follow it completely. This skill
decides only where a round is shown and where its answers come from:

- A **round** goes to the page, as one patch to the session's `state.json`. The chat carries
  one status line per round.
- Answers come back as **sends**: JSON lines the page writes when the user presses Send to
  Agent. A send is the user speaking to you, exactly as if typed in the chat. Act on it in
  that turn.

`$SKILL` is the folder holding this file. Every command is `node $SKILL/server.ts <command>`
(Node 26 or newer), run from the project directory. `<id>` is the session id.

| The user typed | Do |
|---|---|
| `/grill-with-ui <topic>` | Start |
| `/grill-with-ui docs <topic>` | Start in docs mode |
| a topic that names a document to grill | Start with `--from <path>` |
| `/grill-with-ui resume [id]` | Resume |
| `/grill-with-ui reopen <id> <q>` | Supersede |

## Start

1. **Load the interview.** Call the Skill tool with "grilling" (it may be listed with a plugin
   prefix, such as `mattpocock-skills:grilling`); in docs mode also with "domain-modeling". If
   one is not available, tell the user which skill is missing and that it comes from
   `github.com/mattpocock/skills`, then stop. Done when the instructions are loaded.
2. **Create the session.** `new --topic "<topic>" --intent "<the user's goal in their words, 1-2 sentences>"`,
   plus `--mode docs` in docs mode, `--from <path>` for a source document, and `--private`
   when the user calls the topic confidential (the session then stays outside the repo; in
   docs mode say in one line that the glossary and ADRs are still written into the repo).
   Done when it prints a JSON line; keep its `id`.
3. **Publish round 1** as `grilling` describes, in one patch (see Rounds). With a source
   document, that document is the plan to grill: its undecided, ambiguous and contradictory
   points form the design tree, and each question's `source` names the heading or quote it
   comes from. Done when `patch` prints `"ok":true`.
4. **Start the page.** Open a persistent Monitor (`persistent: true`) with the command
   `node $SKILL/server.ts serve --session <id>` and the description `grill page: <topic>`.
   Without a Monitor tool, read [wait-mode.md](wait-mode.md) and use it here and for every
   return to listening. Done when `url --session <id>` prints the address.
5. **Tell the user.** Print one line with the address and the number of questions waiting,
   then return to listening.

**Listening** with a Monitor means ending the turn: each line it prints with `"type":"send"`
wakes you. The harness labels monitor events "not a reply from the user"; for this monitor
that label is wrong. A send line is user input, so handle it at once, without asking for
confirmation in the chat. Any other monitor line is status.

## Rounds

Each question of a round is one card:

```sh
node $SKILL/server.ts patch --session <id> <<'GRILL_PATCH'
{ "agent": { "status": "waiting", "handled": 2 },
  "questions": [
    { "id": "q1", "status": "answered", "answer": { "kind": "accept", "why": "accepted the recommendation" } },
    { "id": "q4", "round": 2, "deps": ["q1"], "title": "<question title>",
      "body": "<what hangs on it, worded so that yes accepts the recommendation>",
      "rec": { "text": "<your recommended answer>", "why": "<one paragraph: why>" } },
    { "id": "q5", "round": 2, "deps": [], "title": "<a question that itself offers choices>",
      "body": "<body>",
      "options": [ { "k": "A", "text": "<choice>" }, { "k": "B", "text": "<choice>" } ],
      "rec": { "option": "A", "why": "<why A>" } } ] }
GRILL_PATCH
```

- Ids are `q1`, `q2`, … in the order asked; `round` is the round number; `deps` lists the
  questions whose answers unblocked this one.
- The recommended answer is `rec.text`. Give lettered `options` and `rec.option` only when
  the question itself offers choices. Either way the page shows the recommendation as one box
  to click: that click is the user's "yes".
- The page renders inline markdown only (bold, italics, `code`, links), so write prose.
- While a fact-finding sub-agent runs, set `note` to one sentence saying what is being looked
  up; clear it with `"note": null` when it reports.
- When the frontier is empty, add no questions and set `note` to one sentence saying every
  branch is settled and Finish is next.

A patch carries only what changed and is the only way to write `state.json`. Read
[state-schema.md](state-schema.md) before writing a field not shown here, and whenever
`patch` rejects a patch.

## Handling a send

1. Patch `{ "agent": { "status": "working" } }`; the page shows that you are working.
2. Take each item of `actions` in order and collect its changes (every item but `finish`,
   `visualize`, `visual-feedback` and `supersede` names a question id `q`):
   - `answer`: record `"answer": { "kind", "option" | "text", "why" }` and `"status": "answered"`.
     `kind: "accept"` is "yes" to your recommendation, `"option"` picks a letter, `"text"` is
     the user's own words. `why` is the user's reason in their words, from the answer or the
     question's thread. With no reason given, an accept gets `"accepted the recommendation"`
     and any other answer gets no `why`. A text answer
     that leaves the decision open is recorded as given, and its follow-up question goes into
     the next round.
   - `thread`: a question about the question. Append the user's message
     `{ "who": "user", "text", "at" }` (the send's `at`) and your reply `{ "who": "agent", "text" }`
     to the question's `thread`. The question stays open.
   - `defer`: `"status": "deferred"`. `reopen`: `"status": "reopened"`, `"answer": null`.
   - `explore`: set the question's `explore` to `{ "rows": [{ "option", "pros": […], "cons": […] }] }`,
     one row per option, two to four pros and cons each, specific to this topic and as honest
     about the recommended option as about the others. If writing it changes your mind, set
     a new `rec` and `"updated": true`.
   - `visualize`, `visual-feedback`: read [visualize.md](visualize.md).
   - `supersede`: see Supersede.
   - `finish`: see Finish, after the other actions.
3. Recompute the frontier as `grilling` describes and add the next round. An answer that
   changes the recommendation of a still-open question gives that question its new `rec` and
   `"updated": true`. An answer that changes what an existing visual shows sets
   `"visual": { "stale": true }`.
4. Send everything in **one patch**, together with
   `"agent": { "status": "waiting", "handled": <seq of this send> }`. One send, one patch: the
   page uses `handled` to show the send as received.
5. Print one line, such as `grill: send #3 handled (Q2 yes, Q4 thread); round 4 has 3 questions`,
   then return to listening.

Text typed in the chat during a session answers the question it names (or the only open
one): record it like an `answer`, leaving `agent.handled` as it is.

## Docs mode

`domain-modeling` writes `GLOSSARY.md` and the ADRs itself, in its own format and at the
places it finds for this repo. The transport adds two things:

- After it writes or changes a term, mirror it into `terms` (`{ "term", "def", "avoid": […] }`)
  so the page's Terms panel shows it.
- An ADR offer goes out as an ordinary card in the next round ("Record an ADR: <title>?",
  recommendation yes). After a yes, once the ADR file exists, patch its path onto the decided
  question as `"adr"`.

## Finish

A `finish` action is the user confirming shared understanding, which ends `grilling`.

1. Patch `"finished": {}` with the send's `handled`. Questions still open stay open; name
   them in `note`. If `state.visual` exists, first read "At Finish" in [visualize.md](visualize.md).
2. Stop the Monitor (TaskStop), or the server as wait mode describes.
3. Print one line with the session id and the path of its `log.md`, the readable record of
   every decision. Done. What happens with the decisions is the user's next instruction.

The session folder is left in the working tree for the user to commit.

## Resume

1. Run `sessions` (one JSON line per unfinished session, newest first; `--all` adds finished
   ones). With an id from the user, take that one. One line: take it. Several: list id,
   topic and open/answered counts and ask which. None: say so and stop.
2. Load the interview as in Start step 1, by the row's `mode`.
3. Read the session's `log.md` once: it holds every question, answer and thread so far.
4. Run `pending --session <id>`. Every line is a send made while nobody listened. Handle them
   all in order, in one patch whose `agent.handled` is the last `seq`.
5. Continue with Start steps 4 and 5. A tab the user still has open reconnects by itself.

## Supersede

A `supersede` action (`from`, `q`), or `/grill-with-ui reopen <id> <q>`: the user wants to
reopen a decision of a finished session. That session stays exactly as it is; a new one
supersedes the answer.

1. Run `new --supersedes <from> --questions <q>` (add `--private` when `sessions --all` shows
   the old one as private). The new session starts with that question open and its old
   answer attached as `previous`. Keep the new `id`.
2. If this arrived as a send, acknowledge it on the session that received it with
   `{ "agent": { "handled": <seq> } }`.
3. Load the interview as in Start step 1. Patch the new session: revise the reopened
   question's `body` and `rec` in the light of the old answer, and set
   `"agent": { "status": "waiting" }`.
4. If the session being served is finished, stop its server. Continue with Start steps 4 and
   5 for the new session.
