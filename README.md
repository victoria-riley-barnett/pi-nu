# pi-nu

## INSTALL

```bash
pi install npm:@victoria-rb/pi-nu
```

From a checkout: `pi install .`, or `pi -e ./src/index.ts` for one run.

Needs Nushell 0.117 or newer on `PATH`. The package adds `nu` and removes
nothing. To keep only nu, set your tools:

```json
{ "defaultTools": ["read", "edit", "write", "nu"] }
```

## SYNOPSIS

```text
nu  command=<line> [mode=<word>] [keep=<name>] [timeout=<seconds>]

nu:<id>  <mode>  <line>
<value>
```

## MODES

| word       | `command` is     | answer                                        |
| ---------- | ---------------- | --------------------------------------------- |
| `run`      | a line (default) | the value, plus a card                        |
| `check`    | a line           | statements, parse errors, named writes, paths |
| `outline`  | a path           | one row per entry or definition               |
| `describe` | a name, or empty | the entry, or the whole scope                 |

`keep` stores the line and runs nothing. It wins over `mode`. The next call by
that name prints `jet  <line>` before the value.

`recall` is a command in the generated config, not a mode.

## OPTIONS

| name      | type                                  | meaning                                                |
| --------- | ------------------------------------- | ------------------------------------------------------ |
| `command` | string                                | The line. A path for `outline`, a name for `describe`. |
| `mode`    | `run`, `check`, `outline`, `describe` | What to do with `command`. Default `run`.              |
| `keep`    | string                                | Store `command` as a jet under this name.              |
| `timeout` | seconds                               | Abort the line after this many seconds. Default 120.   |

## ANSWERS

```text
nu:7  run  ls | where size > 1mb
#   name      size       modified
 0  big.tar   2.1 MB     2026-11-29
```

A table prints one row a line, aligned, with no borders. A list of values keeps
its own shape: text, or NUON.

A long answer keeps its head and its tail, with a seam:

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

`recall <id>` reads a card as lines, so `recall 13 | first 3` stays small.
`recall 13 --raw` returns the whole text. A missing card answers
`(problem missing (path "cards/99.txt"))`.

## PROBLEMS

A line that cannot mean anything answers a value, not an error stack:

```text
nu:11  run  pnpm test && pnpm lint
(problem bashism
  (hint "Nushell joins commands with `;`, not `&&`.")
  (line "pnpm test ; pnpm lint"))
```

| kind        | fields                   | when                                               |
| ----------- | ------------------------ | -------------------------------------------------- |
| `bashism`   | `hint`, `line`           | A bash habit. `run` answers the repair, runs none. |
| `nu`        | `thing`, `wanted`, `at`  | nu refused the line. `check` answers `thing`.      |
| `unbound`   | `name`, `near`           | The scope holds no such name.                      |
| `missing`   | `path`                   | `outline` cannot read the path.                    |
| `usage`     | `say`                    | A call needs an argument and got none.             |
| `timeout`   | `seconds`                | `timeout` fired, or a person cancelled.            |
| `truncated` | `path`, `lines`, `bytes` | The answer is longer than the budget.              |
| `exit`      | `code`                   | The line ran and exited non-zero.                  |

`wanted` holds the next line to write. When nu named a usage, it holds that
command's signature:

```text
nu:12  run  [[a]; [1]] | str upcase
(problem nu
  (thing "input type: record<a: int>")
  (wanted "string"))
```

A call that succeeds can still carry a notice, as a deprecated command does.
The answer adds the same `nu` problem under the value.

nu 0.117 dropped some names. A line that writes one answers a `nu` problem with
the replacement:

| removed                     | replacement     |
| --------------------------- | --------------- |
| `str slice`, `str truncate` | `str substring` |
| `foreach`                   | `for`           |
| `sort <column>`             | `sort-by`       |

## DISCOVERY

`describe <name>` answers a name in the scope's own words: signature, one
example, and the page to read next.

```text
nu:21  describe  sort-by
(name "sort-by")
(command sort-by filters)
  (say "Sort by the given cell path or closure.")
  (sig list<any> -> list<any> | sort-by ...comparator [-r|--reverse] [-i|--ignore-case])
  (case "ls | sort-by modified")
  (see "help sort-by")
```

`describe` runs nothing. A program answers where it sits, and the line that
asks it:

```text
nu:22  describe  git
(name "git")
(external git (at "/usr/bin/git") (ask "git --help"))
```

A word the scope does not hold answers the names that mention it:

```text
nu:23  describe  closure
(describe "closure")
(here do command "Run a closure, providing it with the pipeline input.")
(here each command "Run a closure on each row of the input list.")
```

`unbound` adds one line, `scope: a, b, c`, with the nearest names.

## ENVIRONMENT

| name                | reader          | meaning                                     |
| ------------------- | --------------- | ------------------------------------------- |
| `PI_NU_USER_CONFIG` | `src/config.ts` | The person's nu config. Empty turns it off. |
| `PI_NU_CWD_STATE`   | `nu/agent.nu`   | The file the shell saves `PWD` to.          |
| `PI_NU_CARDS`       | `nu/agent.nu`   | The folder `recall` reads.                  |
| `PI_NU_NAME`        | `src/scope.ts`  | The name `describe` asks the scope about.   |

## FILES

The session's state dir holds these. `pi --no-session` uses the temp dir.

| path                        | holds                                                                    |
| --------------------------- | ------------------------------------------------------------------------ |
| `nu-journal.nuon`           | One row per call: the line, the cwd, the exit, the answer's first lines. |
| `nu-jets.nuon`              | One row per kept line. The last row for a name wins.                     |
| `cards/<id>.txt`            | The whole answer of call `<id>`.                                         |
| `nu-cwd`                    | The directory the last `cd` left.                                        |
| `configs/agent-<digest>.nu` | The person's config, then pi-nu's rules.                                 |

Read the journal in nu:

```nu
open --raw nu-journal.nuon | lines | each { from nuon } | last 5
```

## EXIT STATUS

Exit 0 answers a value. Any other code answers `(problem exit (code N))`, and pi
marks the call an error. A timeout answers `(problem timeout (seconds N))`. A
cancel answers `(problem timeout (seconds 0))`.

## SEE ALSO

`nu(1)`, `recall`
