# The line: one bottom bar, and a chat that needs no escape

Input from Victoria, 1 Dec, in the pi-nu REPL at `~/projects/blogs/vrbBlog`.
This note is the brief for a `/brainstorm` with the next lead. Nothing here is
built yet.

## What was asked

1. **No `esc chat`.** Chats happen _in_ the REPL, when the line is natural
   language. Escape stops being a mode switch.
2. **Enter sends a chat, a modifier and enter runs the line.** The run key has
   to change, because enter no longer means run.
3. **One bar, at the bottom.** Today two lines speak: `enter run · :send ·
   :clear · esc chat` above the input, and `nu <cwd> · esc returns to nu` plus
   the session numbers below. Only the bottom line stays.

_Decided with Victoria the same day:_ the parser decides (B below), enter does
its verdict, `cmd+return` appends the REPL's output to the chat draft without
sending, and `esc` recalls the prompt like Claude Code and VS Code do. `/repl`
toggles the bar; no key does, and a pi user rebinds one if they want it.
4. **No `:` verbs.** `:send`, `:clear`, `:q` go. What remains is Nushell:
`;`, the help system, `describe`, `inspect`. Shorthands replace the verbs,
"more literal, and easier to view and edit" — a file of `def`s, not a
private command namespace.
5. **`/repl` carries the same parse, and splits a message.** Bare `/repl`
toggles; `/repl` and what follows is nu if it parses, a chat if it does not;
the nu answer appends into the draft where the segment sits.
6. **Bug: the banner sticks.** After leaving the REPL, the footer keeps saying
`nu ~/projects/blogs/vrbBlog · esc returns to nu`. Screenshot:
`rex-clipboard-A68A0F95`. Not diagnosed; `bar.open` looks like the suspect,
since `closeBar` is the only writer that sets it false and `refreshFooter`
reads `barFooter()`.

## What bears on it

**vau already decided this question once.** The Xanadu browser design
(`vau-lang/docs/superpowers/specs/2026-11-24-xanadu-browser-design.md`) puts the
line and the question in one prompt: "A question goes to `› ask`, a function
like any other, whose steps can be read." Looking is buffers; a line opens what
it returns. The harness plan
(`2026-11-25-harness-looking-and-keeping.md`, Task 4) has the question line as
a later slice.

**livemd 0.1.4** is named in the terminal-harness summary as the shape to
follow: chunks in, styled rows out, no alt-screen, no redraw loop. That is the
rendering half, not the dispatch half.

**Cairn** designs are archived at `~/projects/tech/vau-cairn-archive/` (the
line and the board; `docs/design/README.md` in vau indexes them).

**Nushell already answers "is this nu?" itself.** `nu --ide-check 20 <file>`
(the `check` mode uses it) and `nu --ide-ast` parse without running. The
introspection surface the line should keep: `help`, `describe`, `inspect`,
`metadata`, `ast`, `explain`, `scope`, `view`, `debug`. Also `nu --mcp` (one
shell across lines), `--no-std-lib`, `--include-path`.

**The alias engine is now here.** `src/config.ts` sources the person's
`config.nu` before pi-nu's rules, so `~/.cache/ae/aliases.nu` and `gs`,
`gd` … already resolve in every call. The shorthand file (item 4) can be the
same mechanism: a `.nu` file that is sourced, viewable, and editable.

## Three ways to decide run or chat

- **A. The key decides.** Enter chats, mod+enter runs. No parser. Predictable,
  and wrong for the common "I typed `ls`" case: enter would ask the model about
  it.
- **B. Nushell decides.** Parse the line with `--ide-check`. A parse means the
  line is nu: show `run` on the bar. A parse failure means natural language:
  show `chat`. The key forces either way. The decision is the same one `check`
  already makes, so it is visible (`mode: "check"` answers it in one call) and
  costs no model turn.
- **C. The model decides.** A small classifier call per line. Costs a turn,
  hides the reason.

Recommended: **B, with A as the override.** It is literal, it is the nu the
rest of the tool already trusts, and the bar can say which reader holds the
line — the word `nu` or `chat` in one place, which is what item 3 leaves room
for.

**Chosen (Victoria, 1 Dec): B.** The parser decides; the keys override.

## `/repl` in a message

`/repl` is typed in a message, so the parse has a second door. It marks a
segment: what comes before it stays prose, what comes after it is the line, and
the parse decides the line's reader.

- **`/repl` and what follows parses as nu** — `/repl ls | where size > 1kb` —
  runs as nu, and its answer is appended where the segment sits. Nothing sends.
- **`/repl` and what follows is natural language** — `/repl why is this bag so
  big?` — is a chat turn.
- **Bare `/repl`** toggles the bar. Nothing follows, so nothing is classified.

So the mixed case is the normal case. "Here <-- work some output --> here" is a
message of three parts: prose, a nu segment that fetches, prose again. A line
ends at the next `/repl` or at the message's end, so one message can carry
several.

The append is the same act as `cmd+return` in the bar: an answer goes into the
draft and waits. One function does both. It appends as **NUON** — `to nuon` —
so what lands in the draft is data a later line can take back, not a picture of
data.

One parse, two doors: the bar's own line and a `/repl` segment ask the same
question and must answer it the same way.

## The keys

- **enter** does the parser's verdict: a line that parses as nu runs, a line
  that does not parse goes to the chat as typed. Chats happen in the REPL, so
  no key leaves it.
- **cmd+return** appends the answer to the line at hand to the chat draft, as
  NUON, and sends nothing. The typing decides what arrives: `open a.nu | get 1`
  appends that value, not the last thing on screen. The draft then carries the
  real answer as context, and a later enter decides when it goes.
- **esc** recalls the prompt the way Claude Code and VS Code do: it brings back
  the text just sent, and drops the edits made since, so the same line can be
  sent differently without retyping. This replaces `esc chat`, which is also
  what frees the bottom line.

"Parses but you meant a question" then needs no rule of its own: the verdict is
on the bar, and a line sent the wrong way comes back with one `esc`.

With escape no longer switching modes, the bar is left by `/repl`, which
toggles: no key does, and a pi user who wants one rebinds it.

## Left to the builder, one thread

- **When the verdict is computed.** A process per keystroke is 20 ms and shows
  in the typing. Two ways: a command and alias list cached once from
  `scope commands` answers the common first-word case instantly, and
  `--ide-check` confirms on submit; or the bar keeps one settled verdict, taken
  on a short idle.
- What the single bottom line shows when the bar is closed, and where the
  session numbers go.
- The shorthand file's name and home, and whether `help` lists it.
- How a chat line is drawn among nu answers in the same scroll.
- Whether the bar survives a turn, now that escape is not a mode.
