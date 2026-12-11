# pi-nu

A Nushell shell tool for pi. One line in, one value out.

## INSTALL

```bash
pi install npm:@victoria-rb/pi-nu
```

Needs Nushell 0.117 or newer on `PATH`.

Adds `nu`, removes nothing. To keep only nu:

```json
{ "defaultTools": ["read", "edit", "write", "nu"] }
```

From a checkout: `pi install .`

## USE

```text
nu  command=<line> [mode=<word>] [keep=<name>] [timeout=<seconds>]
```

```text
nu:7  run  ls | where size > 1mb
#   name      size       modified
 0  big.tar   2.1 MB     2026-11-29
```

| mode       | answer                                        |
| ---------- | --------------------------------------------- |
| `run`      | the value. Default.                           |
| `check`    | statements, parse errors, named writes, paths |
| `outline`  | one row per entry or definition               |
| `describe` | a name and its signature, or the whole scope  |

`keep` stores a line under a name instead of running it.

A line that cannot mean anything answers a value, not a stack:

```text
nu:11  run  pnpm test && pnpm lint
(problem bashism
  (hint "Nushell joins commands with `;`, not `&&`.")
  (line "pnpm test ; pnpm lint"))
```

A long answer keeps its head and its tail. The whole of it goes to a card, and
`recall <id>` reads it back.

## OPTIONS

| name      | meaning                                                |
| --------- | ------------------------------------------------------ |
| `command` | The line. A path for `outline`, a name for `describe`. |
| `mode`    | `run`, `check`, `outline`, `describe`.                 |
| `keep`    | Store the line as a jet under this name.               |
| `timeout` | Seconds before the call aborts. Default 120.           |
