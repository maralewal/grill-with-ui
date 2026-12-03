#!/usr/bin/env node
// grill-with-ui: the page server and its command line. Plain Node, no dependencies, no build step:
// Node runs these TypeScript files directly.
//
//   new      --topic T [--intent I] [--doc P]         create a session folder, print {session,key,project,id,doc,intent}
//   serve    --session DIR [--port N] [--host ADDR | --lan] [--open | --open-command P] [--detach]
//                                                   serve the page; append each Send to events.jsonl AND print the same
//                                                   line to stdout (this process is the agent's Monitor command)
//   sessions [--all]                                list this project's sessions (newest first; --all adds finished ones)
//   pending  --session DIR                          print every Send past agent.handled (replay on resume)
//   wait     --session DIR [--after N] [--timeout S] block until a Send newer than seq N lands, print it, exit 0
//                                                   (exit 3 on timeout), for agents without a Monitor tool
//   url      --session DIR [--timeout S] [--all]    print the running server's url (from server.json)
//   patch    --session DIR [--file P]               apply a JSON patch (stdin, or the file P) to state.json
//
// Details per command: README.md (Server commands). Session files: README.md (Files).
import { cmdWait } from "./src/listen.ts";
import { cmdPatch } from "./src/patch.ts";
import { cmdServe, cmdUrl } from "./src/serve.ts";
import { cmdNew, cmdPending, cmdSessions } from "./src/session.ts";
import { type Args, die, errText, parseArgs } from "./src/util.ts";

const commands: Record<string, (o: Args) => void | Promise<void>> = {
  new: cmdNew, serve: cmdServe, sessions: cmdSessions, pending: cmdPending, wait: cmdWait, url: cmdUrl, patch: cmdPatch,
};
const o = parseArgs(process.argv.slice(2));
// own keys only: `toString` and friends are inherited, not subcommands
const command = Object.hasOwn(commands, o.positional[0] ?? "") ? commands[o.positional[0]!]! : null;
if (!command) die(`usage: server.ts ${Object.keys(commands).join("|")} [--session DIR] ...`);
// serve --detach is async; an unexpected failure still owes the caller one line, not a stack trace.
Promise.resolve(command(o)).catch((e) => die(errText(e), 1));
