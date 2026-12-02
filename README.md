# grill-with-ui

A skill for coding agents that moves a "grilling" interview out of the chat and onto a local
browser page. The interview itself is Matt Pocock's
[`grilling`](https://github.com/mattpocock/skills) skill; this skill is the page it runs on
and the place its sessions are kept.

Each round of questions appears as cards, every card with the agent's recommendation as one
box to click. You answer in any order, in your own words if you prefer, discuss any single
question in its own thread, and press one button, **Send to Agent**, to ship everything you
staged as a single turn. Every session is saved in your project with a readable record of each
decision, and earlier sessions can be read again on the page.

This is a fork of [jasonku09/grill-with-ui](https://github.com/jasonku09/grill-with-ui) (MIT),
which built the page, the server and the way the agent is woken. The fork hands the
interview method to the Pocock skills and adds session ids, storage in the project, the
decision log, the archive and superseding. See [CHANGELOG.md](CHANGELOG.md).

It stays small on purpose: one entry script with a handful of modules and one HTML file, no
runtime dependency, no build step. Node runs the TypeScript files directly.

## Requirements

- **Node 26 or newer.**
- **The Pocock skills** `grilling` and, for docs mode, `domain-modeling`, installed for your
  agent from [mattpocock/skills](https://github.com/mattpocock/skills). Without them the skill
  says what is missing and stops.
- **A shell tool.** Claude Code is woken per Send by its persistent Monitor tool. Agents
  without one use [wait mode](wait-mode.md).
- **Optionally a subagent tool**, for Visualize; without one the agent draws inline.

## Install

The skill is a plain [Agent Skills](https://agentskills.io) folder. Put this folder where your
agent looks for skills, under the name `grill-with-ui`; a symlink keeps `git pull` as the
update path.

```sh
git clone https://github.com/maralewal/grill-with-ui ~/Projects/grill-with-ui
ln -s ~/Projects/grill-with-ui ~/.claude/skills/grill-with-ui   # Claude Code
ln -s ~/Projects/grill-with-ui ~/.agents/skills/grill-with-ui   # Codex, Gemini CLI, Cursor, Copilot
```

## Use

```
/grill-with-ui <topic>                 grill a plan, a decision or an idea
/grill-with-ui docs <topic>            the same, and write the glossary and ADRs as you go
/grill-with-ui <topic> from docs/spec.md   take the questions from an existing document
/grill-with-ui resume [id]             continue an unfinished session
/grill-with-ui reopen <id> <q>         reopen a decision of a finished session in a new one
```

The agent prints the page's address, `http://127.0.0.1:<port>/`; open it in your browser. It
does not start a browser itself. Under WSL the address works from the Windows browser.

On the page:

- **Answer** by clicking the recommendation (that is "yes"), another option when the question
  offers some, or by writing your own answer and pressing **Stage text**. Staged answers and
  typed drafts survive a reload.
- **Discuss** a question in the panel on the right; the agent replies there on the next send.
- **Defer** and **Reopen** a question from its card.
- **Send N to Agent** (⌘↩) ships everything staged as one turn. The agent records the answers,
  replies in the threads and adds the next round.
- **Explore deeper** asks at once for a pros and cons table of a question's options.
- **Visualize** asks for one picture of the design so far: a prototype when the topic is a
  user interface, a diagram otherwise. It is redrawn only when you ask (Regenerate, or feedback
  in its thread) and is marked out of date when later answers change what it shows. **Use
  subagent** keeps the drawing out of the interview's context; untick it for a faster inline
  draw.
- **Terms** lists the vocabulary settled so far.
- **Archive** lists the project's sessions. Picking one shows it read-only, with every
  question, answer and discussion.
- **Finish grill** confirms that you and the agent share an understanding. The session is
  locked; nothing else is written or built until you say what comes next.

If no agent is listening (it crashed, or the terminal was closed), the page says so and your
sends queue; `/grill-with-ui resume` replays them.

### Docs mode

`/grill-with-ui docs <topic>` also runs the Pocock `domain-modeling` skill. It writes
`GLOSSARY.md` and ADRs (`docs/adr/NNNN-slug.md`) in its own format, at the places that skill
uses for your repo (see its `docs/agents/domain.md` and `GLOSSARY-MAP.md` conventions). The
page mirrors the terms in its Terms panel, and an offer to record an ADR arrives as an
ordinary question card.

### Changing a decision later

A finished session is never rewritten. **Reopen in a new session** on an answered question
(in the Archive view of a running page), or `/grill-with-ui reopen <id> <q>` in the terminal,
starts a new session that names the one it supersedes and shows the old answer beside the
reopened question. The old session then shows where the question was reopened.

## Sessions

Every session has an id made of the date and a short name from the topic, such as
`2026-12-02-session-storage`, and lives in your project so it is versioned and other agents
can read it:

```
docs/grills/
  .gitignore       keeps the running server's files out of git
  2026-12-02-session-storage/
    log.md         the readable record: every question, options, recommendation, answer, reason, discussion
    state.json     the same as data; written only by the agent, through `patch`
    events.jsonl   one line per Send
    visual.html    the prototype or diagram, when there is one
```

`log.md` is rewritten by the server after every change, so it is always current, also for an
unfinished session. The skill runs no git command: committing the folder is up to you. An
in-repo session belongs to the checkout and branch it was created in.

For a confidential topic, say so: the agent passes `new --private` and the session is kept
outside the repo instead, under `~/.grill-with-ui/sessions/<project-key>/<id>/`. In docs mode
the glossary and ADRs are still written into the repo.

Sessions created by earlier versions (under `~/.grill-with-ui`, named by timestamp) stay where
they are, appear in the Archive, and can be resumed by their id. `GRILL_HOME` overrides
`~/.grill-with-ui`; `ui.json` there holds the theme.

## Server commands

```
node server.ts new      --topic T [--intent I] [--mode grill|docs] [--slug S] [--from P] [--private]
                        [--supersedes ID --questions q1,q2]       create a session, print its id and folder
node server.ts serve    --session ID [--port N] [--detach]         serve the page; print one line per Send
node server.ts sessions [--all]                                    list this project's sessions
node server.ts pending  --session ID                               print sends past agent.handled
node server.ts wait     --session ID [--after N] [--timeout S]     block until the next send (exit 3 on timeout)
node server.ts url      --session ID [--timeout S]                 print the running server's address
node server.ts patch    --session ID [--file P]                    apply a JSON patch (stdin or P) to state.json
```

`--session` takes a session id or a folder. `patch` merges by the rules in
[state-schema.md](state-schema.md), validates the result, writes it atomically and rewrites
`log.md`; a bad patch exits non-zero and leaves the files untouched.

`serve` listens on 127.0.0.1 only. Every route requires a Host header naming this server's
own loopback address (`127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`), which keeps a
web page that points its hostname at your machine (DNS rebinding) from reading the session.
POSTs with a foreign Origin are refused; bodies over 1 MB get a 413. `/visual` is sent with
`Content-Security-Policy: sandbox allow-scripts`, so a visual's scripts cannot read the
session or send to the agent. The archive routes (`/sessions`, `/sessions/<id>/state`) are
read-only and serve only ids the session listing knows.

The original project's opt-in flags are still in the code and unused by the skill: `--lan`
and `--host` (answer from a second machine, protected by a per-serve token) and `--open`
(start a browser).

## Development

```sh
pnpm install          # development only: the type checker
pnpm typecheck
pnpm test             # node --test, no extra packages
```

`server.ts` is the command line; `src/` holds its modules (`session`, `patch`, `validate`,
`log`, `serve`, `listen`). `page.html` is the page. `SKILL.md` is the prompt the agent
follows, with `visualize.md`, `wait-mode.md` and `state-schema.md` read only when needed, and
`visual-brief.md` for the subagent that draws. `test/*.e2e.mjs` drive the real page and need
Playwright with Chromium (`PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/page.e2e.mjs`).
`design/` and `docs/design.md` record how the original was designed.

## License

MIT. Copyright of the original work stays with its author; see [LICENSE](LICENSE).
