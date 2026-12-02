# Changelog

All notable changes to this fork are documented here, following
[Keep a Changelog](https://keepachangelog.com/). The fork starts from
[jasonku09/grill-with-ui](https://github.com/jasonku09/grill-with-ui) at `fc0de40`.

## Unreleased

### Changed

- The command line is now `node server.ts <command>` and needs Node 26 or newer. Node runs the
  TypeScript files directly; there is still no build step and no runtime dependency.
- `patch` refuses to change a finished session, apart from the visual and finish details that
  Finish itself records.
- `sessions` also lists private sessions and says where each one lives.

### Added

- Every session has a readable id, the date plus a short name from the topic
  (`2026-12-02-session-storage`), and every command takes that id as `--session`.
- Sessions are stored in the project under `docs/grills/<id>/`, so they are versioned and other
  agents can read them. `new --private` keeps a session outside the repo, under `GRILL_HOME`.
  Sessions created before this change stay readable and resumable where they are.
- Each session has a `log.md`: every question with its options, recommendation, answer, reason
  and discussion, readable without the tool. The server rewrites it after each patch.
- An answer can carry the reason it was given (`answer.why`).
- The server lists the project's sessions (`GET /sessions`) and serves any of them read-only.
- A question of a finished session is reopened in a new session that names the one it
  supersedes (`new --supersedes <id> --questions <q>`).
- A session can start from an existing document (`new --from <path>`).
- `new --mode docs` marks a session that also writes the glossary and ADRs.
- The page has an **Archive** view: the project's earlier sessions, read-only, with their
  questions, answers and discussions. **Reopen in a new session** on an answered question of
  a finished session asks the agent for a session that supersedes it.
- A recommendation given as free text is one box to click, like a recommended option.
