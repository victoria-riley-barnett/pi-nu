# The line's metaloop

_Design, 1 Dec 2026. pi-nu, the prompt. Drawn up with Victoria from a session in
`~/projects/blogs/vrbBlog`. Nothing here is built._

## Intent

A person plays with Nushell in the same folder an agent works in. They preview
an answer, and then send either the command or its answer to the agent. The
prompt is one line, and the reader of that line — nu or the agent — follows from
what the line says, not from which mode the prompt is in.

The loop has three moves, and the person can stop after any of them:

1. **Play.** Type a line; the parser's verdict shows on the bar. `enter` runs it
   and the answer appears above the prompt.
2. **Keep.** `ctrl+enter` appends the answer to the message draft as NUON, or
   the line itself as text. Nothing sends.
3. **Send.** `enter` on a draft sends it to the agent, with the kept answers
   inline.

`esc` steps back one move: it recalls the last sent text and drops the edits
made since, the way Claude Code and VS Code do. Recall is replay to a step,
which is what the journal already keeps.

## Goals

- Chats happen in the prompt. No escape to another mode, no `:` verbs.
- One parse, two doors: the prompt's own line, and a `/repl` segment inside a
  message.
- The answer that goes to the agent arrives as data (`to nuon`), not as a
  picture of data.
- One line at the bottom speaks. Everything else is output.

## Non-goals

- The window, the blog, and vau. This is pi-nu's prompt only.
- A classifier that costs a model turn. The verdict is local and instant.
- Sending the agent's own commands for it. The person sends text; the agent
  decides.

## The prompt's parts

Four things, in one place:

| part        | what it is                            | where it lives                                   |
| ----------- | ------------------------------------- | ------------------------------------------------ |
| the line    | the text the person types             | pi's editor, a `CustomEditor` (`src/bar.ts:136`) |
| the verdict | `nu` or `chat` for the current text   | the one bottom line                              |
| the output  | what nu returned, in the scroll above | pi's transcript                                  |
| the steps   | what was run, kept, sent              | `nu-journal.nuon` (`src/journal.ts`)             |

## The verdict

`nu --ide-check` does **not** answer "is this nu?". Measured on 0.117:

| line                      | `--ide-check`           | why                                    |
| ------------------------- | ----------------------- | -------------------------------------- |
| `why is this bag so big?` | clean                   | a bare word parses as an external call |
| `src`                     | clean                   | same                                   |
| `open`                    | clean                   | syntax only, no arity check            |
| `let x = 1`               | `hint`, no `diagnostic` | hints are not errors                   |

So the verdict has two parts, and neither is a parse alone:

1. **The first word is known.** `scope commands` (584 entries, 5.3 ms) and
   `scope aliases` (0.06 ms) are read once per session and cached. A first word
   in that set, or resolving through `which` (an external on PATH), or starting
   with `$`, `let`, `mut`, or naming a path that exists, says **nu**.
2. **The line parses.** `--ide-check` with `type == "diagnostic"` only, run on
   submit, catches an unclosed delimiter. A diagnostic says **chat**: a broken
   nu line is not worth running.

Measured score of the rule alone: 10 of 12. It loses on a line that opens with
a real nu command but reads as prose (`explain this bug please`), and on a bare
folder name. Both are the person's to correct with one key; neither is worth a
model turn.

The verdict is shown, not hidden: the bottom line says `nu` or `chat` before
`enter` is pressed. Cost of a settled verdict: under 10 ms warm, one `which`
call on a cache miss.

## The segments

A message can mix prose and lines. `/repl` marks a segment:

```text
why does this folder list so much?  /repl ls | where size > 1kb  and can we cache it?
\___________________________/        \______________________/    \___________________/
        prose                             a nu segment                prose
```

- What follows `/repl` up to the next `/repl` or the end is the segment's text.
- The verdict reads only that text.
- **nu**: it runs; its answer is appended where the segment sits, as NUON, and
  nothing sends.
- **chat**: the segment is a question; the message keeps it as prose.
- Bare `/repl` toggles the prompt.

One message can carry several segments, and the same verdict function serves
both doors. This is the mixed case, and it is the normal case: `/repl` exists to
work an answer in the middle of what you are writing.

## The placeholders

`[]` in the draft is a slot. `/repl []` means "put the answer in that slot".

- `ctrl+enter` on a nu segment runs it, shows the answer above the prompt, and
  replaces the first empty `[]` in the draft with the answer as `to nuon`.
  Nothing sends. Showing it as well is deliberate: a typo or a wrong verdict is
  visible before the data goes in.
- `enter` only shows the answer above the prompt and leaves the draft alone.
- `enter` on the resulting draft sends it, slot and all.
- With no `[]` in the draft, the answer is appended at the end.

**Constraint found in the API:** pi's editor exposes `getText`, `setText`,
`insertTextAtCursor` and `pasteToEditor` (which lands at the cursor), and
`getCursor`, but **no way to set a selection or move the cursor**
(`pi-tui/editor-component.d.ts:11-40`). So the fill is a whole-text rewrite
through `setEditorText`, which leaves the cursor at the end of the buffer. The
person keeps typing from there; a later `esc` recall brings the step back.
Restoring the cursor to just after the slot needs an API pi does not have, and
is not in this slice.

## The keys

| key          | what it does                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `enter`      | the verdict: a `nu` line runs and shows; a `chat` line sends                                           |
| `ctrl+enter` | runs a `nu` line, shows the answer, and puts it in the draft's first empty `[]` as NUON; sends nothing |
| `esc`        | rolls back a dirty buffer; a second `esc` recalls the last sent text                                   |
| `/repl`      | toggles the prompt. No key does; a pi user rebinds one if they want it                                 |

**`cmd+enter` cannot be relied on.** pi's TUI turns on the kitty keyboard
protocol (`pi-tui/terminal.js:12`, flags 7) and decodes CSI-u modifiers
(`keys.js:454`), where super is bit 8 and super+enter arrives as `\x1b[13;9u`.
But macOS never delivers cmd to a terminal by default, so the binding only works
when the terminal maps it (Ghostty, kitty, WezTerm and iTerm2 all can).

**Chosen: `ctrl+enter`.** It arrives everywhere, as `\x1b[13;5u` under the kitty
protocol. The key id is one constant, so a person whose terminal maps cmd may
change it.

Keys reach a `CustomEditor` subclass as raw bytes: `handleInput(data: string)`
and `matchesKey(data, "ctrl+enter")` (`pi-tui/keys.js`). pi-nu's editor already
extends `CustomEditor` and calls `super.handleInput` for what it does not take,
so the new bindings belong next to the existing ones in `src/bar.ts`.

## One line at the bottom

Today three lines speak: the bar's own hint row above the editor (`enter run ·
:send · :clear · esc chat`), the footer's left (`nu <cwd> · esc returns to nu`)
and the footer's right (the rex chip and `enter run · :send · :q`). One stays.

- **The bar widget keeps its output rows and loses its mode.** No hint row, and
  no `nu` or `chat` label anywhere but the footer. The verdict is one fact and
  it is said once.
- The footer's left segment carries it: the cwd, the verdict for the line at
  hand, then the cost. The footer's right stops repeating keys.
- The keys are named in the footer only when nothing else can fit, and in
  `help`.

## The stuck banner

The footer was still saying `nu ~/projects/tech/pi-nu · esc returns to nu` after
the prompt came back (`rex-clipboard-590CFBB6`). Two writers set the footer —
`refreshFooter` (`src/index.ts:1251`) and the factory at `src/index.ts:1491` —
and `barFooter()` derives its text from `bar.open` and `bar.mode`, which
`closeBar` sets but nothing re-renders if the render is not requested. Under the
new design there is one writer, one row, and `esc` no longer switches modes, so
the state that gets stuck goes away with the mode.

## What the person can do, end to end

- Play: `ls | where size > 1kb`, `enter`, read the list. Nothing sends.
- Send the answer: `ctrl+enter`; the list lands in the draft as NUON; type
  "why so big?"; `enter`.
- Send the command instead: type `rg -n nu-tool-output src`, `enter` to preview,
  `esc` to recall it, `ctrl+enter` to keep it as text, `enter` to send it.
- Work an answer into a sentence: write "look at `/repl []` and tell me what
  breaks", put the cursor in the slot, `ctrl+enter`, `enter` sends.
- Chain: prose, a nu segment, a question, a nu segment — each answer lands where
  its segment sits.

## The builder's list

- Cache `scope commands` and `scope aliases` per session, and the rule that
  reads them. A test per row of the verdict table above.
- One verdict function, called from the prompt and from the `/repl` splitter.
- The `/repl` splitter: segments, and the slot rule.
- The append: `to nuon`, and what an appended answer looks like around prose so
  it can still be edited.
- `ctrl+enter` and the double-`esc` recall, as `matchesKey` branches in
  `src/bar.ts`, and the step list they replay (`src/journal.ts`).
- The one bottom line: drop the bar's hint row, fold the verdict into the
  footer, one writer.
- Delete `:send`, `:clear`, `:q`, and their tests; keep `;`, `help`, `describe`,
  `inspect`, `metadata`, `ast`, `explain`, `scope`, `view`, `debug` reachable.
- The shorthand file: a `.nu` file of `def`s sourced like the person's config
  (`src/config.ts`), named so `help` lists it.

## Open

1. Whether `esc` recall needs two presses or one plus a modifier, given the
   editor's own undo.
2. What the bottom line shows when the prompt is closed and no line is pending.
