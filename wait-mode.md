# Wait mode

Reached from SKILL.md when the harness has no persistent Monitor tool (Codex, Gemini CLI, Cursor,
Copilot and others). It replaces Start step 4 and every "return to listening".

A running page server does **not** wake a finished agent turn. In wait mode the turn stays
active: after starting the page, after every send, and after every draw completion you return
to the `wait` loop below. The turn ends only when the session is finished, the user pauses or
stops the interview in the chat, or a tool failure prevents continuing. When you must stop,
say that the listener is inactive and that sends queue until resume.

## Start the page

Run `node $SKILL/server.ts serve --session <id> --detach`. It starts the server in the
background with its output in the session's `serve.log`, prints the ready line with the URL
once the server listens, and exits; a server already running for the session is reported with
`"already": true`. Start `serve` only this way: as a harness background task or with a shell
`&` it can hold your turn so `wait` never runs. If the harness kills detached children, keep
`serve` in a harness-managed shell session that lets you go on calling tools. Done when
`node $SKILL/server.ts url --session <id>` prints the URL.

A live page shows that the server runs, not that an agent listens: the page warns the user
when no `wait` has run for about thirty seconds, so keep the gap between waits short.

## The loop

1. On entry and on resume, run `node $SKILL/server.ts pending --session <id>` and handle every
   printed send in order, with one patch at the end whose `agent.handled` is the last `seq`.
2. Run `node $SKILL/server.ts wait --session <id> --after <agent.handled>`, with the `handled`
   from your last patch. It prints a send and exits 0 the moment one lands. `--timeout`
   (default 480 seconds) bounds how long the process idles before exiting 3. If the shell tool
   yields a running process, keep that single wait alive and poll it in steps of 60 seconds or
   less; one waiter per session. Pass a short `--timeout` only when the harness cannot keep a
   yielded process between calls.
3. Exit 0: handle the send, then loop with the new `handled`. Exit 3: wait again; the user is
   still reading. Any other failure: inspect and recover, or report the inactive listener.
4. When a draw completes, record its version and return to this loop.

At Finish, once the session is locked and any last draw has landed, stop the server using the
`pid` in the session's `server.json`.
