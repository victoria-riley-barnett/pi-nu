# Changelog

## [2.0.0] - 2026-12-11

The `nu` tool: one Nushell line, answered as a value.

### Added

- `run`, `check`, `outline` and `describe` modes, plus `keep` for a line you
  call by name later.
- A journal and a card for every call. `recall <id>` reads a card as lines.
- A `(problem <kind> ...)` value for a line that cannot mean anything. The
  value carries the repair when nu names one.
- A saved working directory, so a `cd` reaches the next call.
- One repair per bash habit, with the line to copy.
- A tool row drawn the way pi draws its own shell: the call as the title, the
  answer under it, and the id alone for `recall`.

### Changed

- The package withdraws pi's `bash` and `powershell` tools. A session declares
  one shell, so a `!` line and a `nu` call share one space.
- A `!` line reads the same cards and the same saved directory as a call.

### Packaging

- The package declares the `pi-package` keyword, its `files`, and the host
  packages as peers with a `*` range.
- No runtime dependency: the tool uses pi's own output bounds.
- The default dev dependency is pi 1.9.1.
