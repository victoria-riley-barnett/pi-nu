# pi-nu

## INSTALL

Install the package into pi:

```bash
pi install npm:pi-nu
```

Install this checkout instead:

```bash
pi install /Users/v/projects/tech/pi-nu
```

Load one run, and keep the settings as they are:

```bash
pi -e /Users/v/projects/tech/pi-nu/src/index.ts
```

Then `/reload` a running session. A `!` line runs the same nu operations as
the model's `nu` call.

The package needs Nushell 0.117 or newer on `PATH`. Check it with
`nu --version`.

The package withdraws pi's `bash` and `powershell` tools. The session declares
one shell, so `nu` answers every shell call. Remove the package to get them
back.

## NAME

pi-nu - Pi's shell tool, backed by Nushell

## SYNOPSIS

```text
nu  command=<line> [mode=<word>] [keep=<name>] [timeout=<seconds>]

nu:<id>  <mode>  <line>
<value>
```

## DESCRIPTION

`nu` is one tool in pi. It runs one Nushell line in the saved working
directory. Each answer names the call first, then prints the value. A call that
cannot mean anything answers with a `(problem <kind> ...)` value, not an
error stack.

`recall` and `block` are commands in the generated config. They are not modes.

## MODES

| word       | `command` is     | answer                                        |
| ---------- | ---------------- | --------------------------------------------- |
| `run`      | a line (default) | the value, plus a card                        |
| `check`    | a line           | statements, parse errors, named writes, paths |
| `outline`  | a path           | one row per entry or definition               |
| `describe` | a name, or empty | the entry, or the whole scope                 |

`keep` stores the line and runs nothing. It takes precedence over `mode`. The
next call by that name prints `jet  <line>` before the value.

## DISCOVERY

`describe <name>` answers a name from every shape the scope holds, in the
scope's own words. A command answers its signature, one example, and the page to
read next:

```text
nu:21  describe  sort-by
(name "sort-by")
(command sort-by filters)
  (say "Sort by the given cell path or closure.")
  (sig list<any> -> list<any> | sort-by ...comparator [-r|--reverse] [-i|--ignore-case])
  (case "ls | sort-by modified")
  (see "help sort-by")
```

`describe` runs nothing. A program answers where it sits, and the line that asks
the program itself. The caller runs that line with the same budget, timeout and
card as any other line.

```text
nu:22  describe  git
(name "git")
(external git (at "/usr/bin/git") (ask "git --help"))
```

A word the scope does not hold as a name answers the names whose own description
mentions it, so a reader who does not know the name still finds the thing.

```text
nu:23  describe  closure
(describe "closure")
(here do command "Run a closure, providing it with the pipeline input.")
(here each command "Run a closure on each row of the input list.")
```

## OPTIONS

| name      | type                                  | meaning                                                                                       |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `command` | string                                | The line to run. A path for `outline`, a name for `describe`. An empty value answers `usage`. |
| `mode`    | `run`, `check`, `outline`, `describe` | What to do with `command`. Default `run`.                                                     |
| `keep`    | string                                | Store `command` as a jet under this name.                                                     |
| `timeout` | seconds                               | Abort the line after this many seconds. Default 120.                                          |

## ANSWERS

```text
nu:7  run  ls | where size > 1mb
name      size   modified
big.tar   2.1mb  2026-11-29
```

The first line holds the journal id, the mode and `command`, cut at 60
characters. The journal keeps the whole line.

The answer keeps its head and its tail, with a seam where the rest went. The
whole of it lands in a card:

```text
nu:13  run  pnpm test
… 860 lines hidden, recall 13 …
(problem truncated
  (path "cards/13.txt")
  (lines "40/900")
  (bytes "8.0kb/120kb")
)
the whole answer: recall 13
```

`recall <id>` reads the card as lines, so `recall 13 | first 3` narrows it
before the bytes come back. `recall 13 --raw` returns the whole text. A missing
card answers `(problem missing (path "cards/99.txt"))`. A card over 2 MB keeps
both ends.

## PROBLEMS

```text
nu:11  run  pnpm test && pnpm lint
(problem bashism
  (hint "Nushell joins commands with `;`, not `&&`.")
  (line "pnpm test ; pnpm lint"))
```

| kind        | fields                   | when                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bashism`   | `hint`, `line`           | The line holds a bash habit. `run` answers the repair and runs nothing.                                                                                                                                                                                                                                                                                                                                                 |
| `nu`        | `thing`, `wanted`, `at`  | nu refused the line. `thing` is what nu said, `wanted` is the line to write next, `at` is the site. `check` answers `thing` alone. `kind` names the source: `nu` is the interpreter, `exit` is a program that ran and failed, `bashism` is a bash habit refused before the run. The raw output stays in the card. When nu named a usage, `wanted` holds that command's signature, so the refusal carries the next line. |
| `unbound`   | `name`, `near`           | A name is not in the scope. `run` and `describe` answer it.                                                                                                                                                                                                                                                                                                                                                             |
| `missing`   | `path`                   | `outline` cannot read the path.                                                                                                                                                                                                                                                                                                                                                                                         |
| `usage`     | `say`                    | A call needs an argument it got empty.                                                                                                                                                                                                                                                                                                                                                                                  |
| `timeout`   | `seconds`                | `timeout` fired, or a person cancelled the call.                                                                                                                                                                                                                                                                                                                                                                        |
| `truncated` | `path`, `lines`, `bytes` | The answer is longer than the output budget.                                                                                                                                                                                                                                                                                                                                                                            |
| `exit`      | `code`                   | The line ran and exited non-zero.                                                                                                                                                                                                                                                                                                                                                                                       |

```text
nu:12  run  [[a]; [1]] | str upcase
(problem nu
  (thing "input type: record<a: int>")
  (wanted "string"))
```

A call that succeeds can carry a notice: when nu names a replacement, as it does
for a deprecated command, the answer adds the same `nu` problem under the value.
The warning's own line is dropped, so one fact is said once.

nu 0.117 does not hold some names an older line uses. A line that writes one
answers a `nu` problem with the replacement, so the next line costs one edit.

| removed                     | replacement     |
| --------------------------- | --------------- |
| `str slice`, `str truncate` | `str substring` |
| `foreach`                   | `for`           |
| `sort <column>`             | `sort-by`       |

The old names are not aliases. Write the replacement.

nu prints two shapes for a diagnostic, and both read the same way. With
`error_style` short, which `nu/agent.nu` sets, it is one line that carries no
span. With the default style it is a block of caret labels, and `at` names the
site.

`unbound` adds one line, `scope: a, b, c`, with the nearest names.

## REPL

`ctrl+alt+n`, or a message that ends in `/repl`, makes the prompt a Nushell
REPL. `enter` runs the line where it stands, and the answer appears above it.

| verb     | effect                                                                  |
| -------- | ----------------------------------------------------------------------- |
| `:send`  | Puts what the REPL printed under the draft. The next line is a message. |
| `:clear` | Drops the REPL's lines.                                                 |
| `:q`     | Gives the prompt back to pi and closes the bar.                         |
| `:panel` | Opens the panel. `ctrl+alt+o` does the same.                            |

`esc` gives the prompt back to pi and keeps the output on screen. `ctrl+alt+n`
makes it a REPL again. `ctrl+h` shows the recent history.

In the panel, `enter` runs a line. `:send` sends, `:q` closes, `ctrl+s` sends,
`ctrl+l` clears the transcript, and `esc` closes.

## ENVIRONMENT

| name                | reader                      | meaning                                     |
| ------------------- | --------------------------- | ------------------------------------------- |
| `PI_NU_USER_CONFIG` | `src/config.ts`             | The person's nu config. Empty turns it off. |
| `PI_NU_CWD_STATE`   | `nu/agent.nu`, `nu/repl.nu` | The file the shell saves `PWD` to.          |
| `PI_NU_CARDS`       | `nu/agent.nu`               | The folder `recall` reads.                  |
| `PI_NU_BLOCKS`      | `nu/agent.nu`, `nu/repl.nu` | The file `block` appends to.                |
| `PI_NU_REPL_BUDGET` | `nu/repl.nu`                | The panel's row budget. Default 13.         |
| `PI_NU_NAME`        | `src/scope.ts`              | The name `describe` asks the scope about.   |

## SETTINGS

The settings page holds four bounds. A row's value is a positive number.

| name                  | default     | meaning                                            |
| --------------------- | ----------- | -------------------------------------------------- |
| `maxOutputLines`      | pi's limit  | The lines an answer may hold before the card does. |
| `maxOutputBytes`      | pi's limit  | The bytes an answer may hold before the card does. |
| `keepSubagentReports` | `50`        | The newest child reports kept in the agent state.  |
| `keepRateLines`       | `2000`      | The newest lines kept in the rate ledger.          |

A session start prunes three stores in pi's `state` folder: a `.agent` file
whose process is gone, a child report past the bound, and a rate line past the
bound. A child runs no prune. The folder's own extension keeps the settings if
it is installed.

## FILES

The files sit in the session's state dir. `pi --no-session` uses the temp dir.

| path                         | holds                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `nu-journal.nuon`            | One row per call: the text, the term, the cwd, the scope, the exit, the answer's first lines. |
| `nu-jets.nuon`               | One row per kept line. The last row for a name wins.                                          |
| `cards/<id>.txt`             | The whole answer of call `<id>`.                                                              |
| `nu-cwd`                     | The directory the last `cd` left.                                                             |
| `nu-blocks.nuon`             | One row per block. The last row for an id wins.                                               |
| `configs/<kind>-<digest>.nu` | A generated config: the user's config first, then pi-nu's rules.                              |

The nuon files hold one JSON record per line. Read one in nu:

```nu
open --raw nu-journal.nuon | lines | each { from nuon } | last 5
```

## EXIT STATUS

The `nu` process exit code 0 answers with a value. Any other code answers with
`(problem exit (code N))`, and pi marks the call an error. A timeout answers
`(problem timeout (seconds N))` with the limit that fired; a person's cancel
answers `(problem timeout (seconds 0))`.

## SEE ALSO

`nu(1)`, `recall`, `block`
