# Visualize

Reached from SKILL.md on a `visualize` or `visual-feedback` action, a draw completion notice, or
a Finish while `state.visual` exists. `$SKILL`, sends and patches are as defined there.

The header's **Visualize** button asks for one artifact for the whole grill, the **visual**:
a **prototype** when the topic is a user interface (a page, a panel, a flow the user clicks
through), a **diagram** otherwise (architecture, data flow, sequence, state). Decide from the
topic and the questions so far; say which in `visual.kind`; switch when feedback asks
("make this a diagram"). Questions are the source of truth and the visual is derived from
them, never the other way round. When the topic is an improvement or a feature in an
existing app, the prototype is drawn **in the context of that app**: the real page it lands
on, with the app's own chrome and styling, so it looks like what will actually ship. You
know where it lands from the grill; include that context in any subagent brief.

**By default you never write `visual.html` yourself; a subagent draws it.** The file runs to hundreds
of lines and is redrawn many times over a grill. Drawing it here would fill this session's
context with markup and slow every later send. You stay the interviewer: you pick the kind,
write the brief, and record the result with `patch`. The rules for the file itself live
in `$SKILL/visual-brief.md`; the subagent reads them, you do not repeat them. See
[Subagent or inline](#subagent-or-inline) for when you draw the file yourself.

Draw only for the first Visualize click, Regenerate, explicit visual feedback, or the
Finish reconcile. A requested redraw brings the visual up to date with **all** current
questions, including changes accumulated since its last version, not just the triggering
send. Ordinary interview turns only mark an affected visual stale.

For subagent draws, follow these steps. **The draw runs in the background and the interview
goes on**: the send that requested it is handled the moment the brief is out, so the user
keeps answering and sending while the subagent draws.

1. Stat `<session>/visual.html` (do not read it) and note its modification time; a first
   draw has none. Then launch ONE subagent with the Agent tool (it runs in the background
   and you get a completion notice later), general-purpose type, prompt filled in from this
   template (use the absolute path of `$SKILL`):

   > Draw the visual for a grill-with-ui design interview. Read `$SKILL/visual-brief.md`
   > first and follow it exactly. Session folder: `<session>`. Project root: `<project>`.
   > Kind: **prototype** | **diagram**.
   > Context: **change to an existing app**, landing in `<route, page, or component>`;
   > match that page's real look and surroundings. | **New UI**, nothing to match. |
   > **Diagram of existing code** in `<modules>`. | **Diagram of a new system**.
   > **First cut** from the questions in `state.json`.
   > — or —
   > **Redraw** of the existing `visual.html`. Change only what follows; keep everything
   > else stable:
   > - Q3 answered B: the discussion panel moves to the right third
   > - feedback: "make the sidebar collapsible"
   > Write `<session>/visual.html` and reply with ONE line saying what the visual now
   > shows (or what changed).

   One send with several triggers (feedback plus answers that change the visual) is one
   draw with all of them in the list.
2. Put the draw into the send's one patch. On a first draw:
   `"visual": { "kind": …, "version": 0, "thread": [], "stale": false, "drawing": { "seq": <seq> } }`.
   On a redraw: `"visual": { "stale": false, "drawing": { "seq": <seq> } }`;
   the merge keeps `version`, `at`, `note`, and `thread`, and the file stays as it is. The
   same patch finishes the send as usual (`agent.handled`, `"status": "waiting"`); print
   the terminal line with "visual drawing" in it and return to listening. The page reads
   `drawing`: on a first draw it stays on the questions with the header button reading
   Visualizing… and flips to the visual by itself when v1 lands; on a redraw it keeps the
   current version on screen with regenerating… in the strip. Send stays enabled
   throughout.
3. **While a draw is in flight**, handle sends normally. An answer, reopen, or changed
   recommendation that affects the visual sets `"stale": true` as usual (the in-flight
   draw did not see it). A new draw request (Visualize, Regenerate, or visual feedback)
   does not start a second subagent: reply in the thread now and append the request as
   one bullet, `"visual": { "queued": ["feedback: …"] }`. Never run two draws at once;
   both would write the same file.
4. **When the draw lands** (its completion notice wakes you): stat `<session>/visual.html`
   again (do not read it) and confirm it exists with a modification time later than the one
   you noted at launch. Then patch `"visual": { "version": <version + 1>, "note": …, "drawing": null }`
   (0 → 1 on a first draw; `note` is one line naming what changed, taken from the
   subagent's reply: "v3: discussion panel moved to the right per Q3"). Leave `stale` out
   of it. If `visual.queued` is non-empty, use those bullets as the next draw's change list
   and choose its mode under [Subagent or inline](#subagent-or-inline). For a background
   draw, repeat step 1 and in the same patch give
   `"drawing": { "seq": <last handled seq> }` instead of `null`, plus
   `"queued": null`. Print one line ("grill: visual v3 landed", or "… landed; drawing v4
   from 2 queued notes") and return to listening. Never bump without a new file and never let a
   new file land without a bump; the page reloads the iframe only on a bump.
5. If the subagent fails or the file did not change: on a first draw patch
   `"visual": null` and a `note` (the sentence above the question list) saying the draw
   failed and Visualize can be clicked again; on a redraw patch
   `"visual": { "drawing": null, "thread": [{ "who": "agent", "text": … }] }` saying so. Do
   not bump either way. Return to listening so the user can retry.

### Subagent or inline

The page has a **Use subagent** checkbox beside Visualize, checked by default. Every draw
request carries its value as `subagent`: the `visualize` and `visual-feedback` actions, and
the `finish` action when a visual exists. A missing `subagent` means `true` (an older page).

- `subagent: true` → the background subagent draw above. Background draws require a
  top-level session: a subagent's own background tasks are dropped when its turn ends.
  If you are yourself a subagent or have no subagent tool, use the inline procedure below.
- `subagent: false` → the user wants a faster draw. Draw it
  **inline, in this turn**: read `$SKILL/visual-brief.md` and write `<session>/visual.html`
  yourself, from the same kind, context, and change list you would have put in the brief.
  Before you start, patch the first draw's `visual` (kind, `"version": 0`, `thread: []`,
  `"stale": false`) or, on a redraw, `"stale": false`, together with
  `"drawing": { "seq": <seq> }`, so the page shows Visualizing… (or regenerating…) while
  `agent.status` stays `working`. When the file is written, the send's one patch
  carries `"version": <version + 1>`, the `note`, `"drawing": null`, and the usual
  `agent.handled` and `"status": "waiting"`. Send stays disabled while you draw; that is the
  trade the user chose.
- A subagent draw already in flight still wins: never two draws at once. Queue the request
  in `visual.queued` as usual; when the in-flight draw lands, draw the queued bullets the way
  the newest queued request asked (inline when its `subagent` was `false`). Recover that
  flag from the request in `events.jsonl` if needed; `visual.queued` holds only text bullets.
  For queued inline work, set `agent.status` to `working` and clear `queued` when marking
  `drawing`, then publish the completed version and return to `waiting`; leave `handled`
  unchanged because the queued sends were already acknowledged.

## Visual feedback

A `visual-feedback` action explicitly requests a redraw; answers and question discussions do
not. Append `{who:"user", text, at}` (the send's `at`) to `visual.thread`, reply there with
`{who:"agent", text}`, and request a redraw with the change (while a draw is in flight the note
goes to `visual.queued`).

A note that contradicts an **answered** question leaves that answer as it is: set the
question's `status: "reopened"`, append the quoted note to its `thread`, set its `rec` to what
the note implies, and set `updated: true`. The answer changes only when the user answers the
reopened question. The visual follows the note either way.

## At Finish

The visual stays in the session folder as `visual.html`; nothing is copied. Before the
session is locked it must agree with every answered question: when it is stale, or a draw is
in flight, request one reconciling draw (or let the in-flight one land) using the `finish`
action's `subagent` flag, and record its version when it lands. `patch` still accepts
`visual` on a finished session for exactly this.
