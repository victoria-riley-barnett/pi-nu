# The journal and the jet

Two files, one record per line. Both are valid nuon and valid JSON, so the
extension writes JSON and nu reads either form.

## A row

```nuon
{id: 7, at: 1796068000000, by: "agent", mode: "run", cwd: "/Users/v/x",
 text: "ls | where size > 1mb", term: [["ls", "where size > 1mb"]],
 exit: 0, bytes: 812, save: "cards/7.txt", jet: "big-files"}
```

| field   | means                                                                             |
| ------- | --------------------------------------------------------------------------------- |
| `id`    | the row, and the `nu:<id>` in every answer                                        |
| `by`    | `agent` for a tool call, `person` for a `!` line, which this side never sees exit |
| `mode`  | `run`, `check`, `outline`, `describe`                                             |
| `text`  | the exact bytes that ran, after a jet expanded                                    |
| `term`  | the same bytes split into statements and pipeline stages                          |
| `exit`  | the process exit, or `-1` when the journal did not watch it                       |
| `bytes` | the answer's size before truncation                                               |
| `save`  | where the whole answer went, when it was long                                     |
| `jet`   | the kept name this call came from, when it came from one                          |

`term` is the second recording. `text` is literal; `term` is what the line
means. Finding is by the term. Replaying is by the text.

## A jet

```nuon
{name: "big-files", at: 1796068000000, by: "agent", cwd: "/Users/v/x",
 text: "ls | where size > 1mb", term: [["ls", "where size > 1mb"]]}
```

The last row for a name is the one in force. Earlier rows stay, so a name has a
history and can lose its status. A call expands a jet only when the first word
is the whole name, so `ls` never becomes a jet by accident.

## What is not here yet

A jet has no guard, no residual with holes, and no fallback. Those arrive when a
pass compares terms across rows and proposes which parts of a call are settled.
This release keeps the shape that pass needs and proposes nothing.
