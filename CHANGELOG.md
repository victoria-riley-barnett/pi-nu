# Changelog

## [2.0.0] - 2026-12-11

The shell is Nushell. The tool answers as a value, and the package ships through
pi.

### Added

- The `nu` tool: `run`, `check`, `outline` and `describe` modes.
- A journal and a card for every call. `recall <id>` reads a card as lines.
- `keep` stores a line as a jet. The next call by that name prints the line.
- A Nushell REPL in pi, from `ctrl+alt+n`, the `/repl` command, or a message
  that ends in `/repl`.
- A saved working directory, a prompt bar, and a footer block.
- A `(problem <kind> ...)` value for a line that cannot mean anything. The
  value carries the repair when nu names one.
- A settings page for the retention of the journal, the cards, and the blocks.

### Changed

- The package withdraws pi's `bash` and `powershell` tools. A session declares
  one shell.
- A `!` line runs the same nu operations as a `nu` call.

### Packaging

- The package declares the `pi-package` keyword, its `files`, and the host
  packages as peers with a `*` range.
- The default dev dependency is pi 1.9.1.
