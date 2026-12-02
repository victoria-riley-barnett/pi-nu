# pi-nu

Pi's shell tool, backed by Nushell.

One tool, four words. Every call names itself first, then answers. A call that
cannot mean anything answers with a value, not a stack of errors.

## Install

```sh
pi install /Users/v/projects/tech/pi-nu
```

## What a call looks like

```text
nu:7  run  ls | where size > 1mb
name      size   modified
big.tar   2.1mb  2026-11-29
```

The line comes first, so the transcript keeps the markup beside the page. The
id is the row in the journal and the name of the card, and `recall` takes it. A
long line is cut in the answer; the journal keeps the whole of it.

## The four words

| `mode`     | what it does                                          | what it leaves           |
| ---------- | ----------------------------------------------------- | ------------------------ |
| `run`      | runs the line (the default)                           | the value, a journal row |
| `check`    | says what the line means                              | nothing; no effect       |
| `outline`  | reads a path as rows                                  | a journal row            |
| `describe` | asks the scope about one name, or lists it when empty | a journal row            |

`check` is the preview: statements, the term, what nu makes of the syntax, and
the paths the line names. Read it before a call that writes.

```text
nu:8  check  rm notes.txt
1 statement
1  rm notes.txt
no parse errors
writes named: rm notes.txt (not run)
```

`outline` answers a path the way a folder wants to be read: one row per entry
or per definition, with the size, the date and the line number that a person
needs to recognize it.

```text
nu:9  outline  src
24 entries
    2  file     index.ts         24.2kb 2026-11-30
    3  file     journal.ts       6.1kb 2026-11-30
```

`describe` answers from the scope the line would run in, not from a list the
extension remembered. With no name, it lists the scope.

```text
nu:10  describe  open
(name "open")
(command open filesystem)
  (say "Load a file into a cell, converting to table if possible.")
```

## A wrong call is a value

```text
nu:11  run  pnpm test && pnpm lint
(problem bashism
  (hint "Nushell joins commands with `;`, not `&&`.")
  (line "pnpm test ; pnpm lint"))
```

The kinds are `bashism`, `parse`, `unbound`, `missing`, `usage`, `timeout`,
`truncated` and `exit`. A name the scope does not hold answers with `(near …)`,
the three names it was probably reaching for, and is not an error: it is a hole
to fill.

## Keep a line

`keep` stores the line under a name instead of running it. The next call by that
name shows what it expanded to, so the shorthand never hides.

```text
nu:12  keep  ls | length
(jet count-files (line "ls | length"))

nu:13  run  count-files
jet  ls | length
12
```

## Ask for an old answer

Every answer is kept as a card, `cards/<id>.txt`, and its id is the one on the
call's first line. The answer shows its tail and names its card, so the bytes
cost nothing until a later call asks for them.

```text
nu:13  run  pnpm test
…
(problem truncated
  (path "cards/13.txt")
  (lines "40/900")
  (bytes "8.0kb/120kb")
)
the whole answer: recall 13
```

`recall` is a command in the config, not a mode. It answers with the card's
lines, so a verb narrows the card before the bytes come back:

```text
nu:14  run  recall 13 | first 3
RUN  v2.1.8 /Users/v/projects/tech/pi-nu
 ✓ src/bar.spec.ts (16 tests) 41ms
 ✓ src/index.spec.ts (44 tests) 63ms
```

`where`, `skip`, `last` and `length` work the same way. A card that holds one
JSON value parses, so `recall 13 | get name` reads a field. `recall 13 --raw`
returns the text whole.

A card that is not there answers with a value: `(problem missing (path
"cards/99.txt"))`. A card over 2 MB keeps its head and its tail, and one line
says how many bytes went.

## The prompt

The prompt is the REPL. `ctrl+alt+n`, or a message ending in `/repl`, hands the
box to Nushell: enter runs the line where it stands, the answer appears above it,
and the border says which reader has the prompt.

```text
─ nu ~/projects/tech/pi-nu ──────────────────────────────────────
│ ls | where size > 1mb
```

`esc` hands the same box back to the agent and keeps the output on screen, so
the next line is a message. `ctrl+alt+n` again returns it to nu. The verbs stay
in the line, where a keyboard can reach them:

| verb     | what it does                                   |
| -------- | ---------------------------------------------- |
| `:send`  | puts what the REPL printed under the message   |
| `:clear` | drops the bar's lines                          |
| `:q`     | gives the prompt back to pi, and hides the bar |
| `:panel` | opens the big table view, `ctrl+alt+o`         |

## The REPL panel

`ctrl+alt+o`, or `:panel`, opens a panel over the editor for a page of output.
It holds the editor slot, so pi's input waits under it.

In the panel, a line that starts with `:` is a verb, not Nushell:

| verb    | what it does                                                  |
| ------- | ------------------------------------------------------------- |
| `:send` | puts the blocks, the last command, and its answer under draft |
| `:q`    | closes the panel                                              |

A block goes first, as `### title` and its body. `^S` sends and `esc` closes
where a keyboard has them. The footer names the verbs:
`enter run · :send · :q`.

## The footer

pi draws two rows under the input. This extension draws both, in pi's shape:
where you are, then what the turn has cost.

```text
~/projects/tech/pi-nu · main · drifting-river            rex drifting-river
↑144k ↓58k · cache 99.7% · $0.170 · ctx 13%/1M █░░░░ · auto   deepseek-flash • high
```

A dim label, a bright value, and no letter that stands for a word. The cache
rate and the context turn yellow, then red, as they go bad. The rex chip is the
session this block belongs to, and it is absent outside rex.

A narrow pane drops the words before it drops a number:

```text
↑246k ↓70k · cache 99.6% · $0.028 · ctx 15%/1M █░░░░ · auto   deepseek-flash • high
↑246k ↓70k · 99.6% · $0.028 · 15%/1M █░░░░                     deepseek-flash • high
99.6% · $0.028 · 15%/1M █░░░░                                  deepseek-flash • high
15%/1M █░░░░                                                   deepseek-flash • high
```

A bare green `99.6%` still reads as the cache, because it prints a tenth where
the context prints none. Past the numbers, the tokens go first: they are a
curiosity, the cost is the meter. The context stays to the end, since it is what
ends a turn.

While the REPL holds the editor slot, the same two rows say what the panel
holds — its directory, its block count, its keys — so opening it never moves
the floor.

## Rich blocks

A block is one rich row above the transcript. The agent writes it with the
`block` verb in the nu config. The panel reads the same file while it stays
open, so the work appears as it lands.

| kind    | body holds                                |
| ------- | ----------------------------------------- |
| `note`  | text, wrapped to the panel width          |
| `table` | one nuon record per line, one column set  |
| `diff`  | unified diff lines; `+` and `-` are toned |

```text
nu:15  run  open a.nu | diff b.nu | block "diff" --kind diff
```

The panel shows the title, a rule, and the diff rows above the prompt. A block
wider than the panel is cut to the width, and a tall one names the rows it
keeps.

## What it leaves on disk

| file              | holds                                                                         |
| ----------------- | ----------------------------------------------------------------------------- |
| `nu-journal.nuon` | one row per call: the exact bytes, the term, the cwd, the exit, the bytes out |
| `nu-jets.nuon`    | one row per kept line; the last row for a name is the one in force            |
| `cards/<id>.txt`  | the whole answer of call `<id>`; `recall <id>` gives it back                  |
| `nu-cwd`          | where `cd` left the shell, for the agent and the panel alike                  |
| `nu-blocks.nuon`  | one row per rich block; the last row for an id is the row in force            |

Every file is nuon and JSON at once. Read one from nu with `--raw`, so `open`
does not try to parse the whole multi-line file as one value:

```nu
open --raw nu-journal.nuon | lines | each { from nuon } | last 5
```

The journal keeps the bytes and the term on purpose. A later pass can compare
terms across rows and propose which parts of a call are settled and which stay
open. This release keeps the shape and proposes nothing.

## Why it answers this way

- **The markup sits beside the page.** A person learns a wiki by seeing the
  markup next to what it makes. A model learns a shell the same way, so the call
  and its value stay in one block.
- **A page is given arguments.** A call is not a string alone. The journal
  records the directory and the scope it ran in, so a row means one thing.
- **Effects wait.** `check` shows the residual; `run` releases it.
- **The environment, not a catalogue.** The tool declares five rules and asks
  the live scope for everything else.
- **Semi-automation.** `keep` is a person's act or a proposal. Nothing is
  promoted to a name by repetition alone.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm lint
```

## Origin

Forked from `@code-fixer-23/pi-bash-tooljack-nu` 1.2.7, MIT. See `LICENSE`.
