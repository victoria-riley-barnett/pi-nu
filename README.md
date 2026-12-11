# pi-nu

```text
nu:11  run  pnpm test && pnpm lint
(problem bashism
  (hint "Nushell joins commands with `;`, not `&&`.")
  (line "pnpm test ; pnpm lint"))
```
<img width="1558" height="395" alt="image" src="https://github.com/user-attachments/assets/c1b423d1-161b-4c36-b3d3-839ac4ff9bb1" />

Agent generated Bash is extremely annoying to read and reason about, however, LLMs do reasonably well at adjusting their actions when they learn by osmosis in a session. 

Pi-nu supports this process, correcting 'bashism' moments as thinly as possible so your agent writes human-readable Nu.

## Install

```bash
pi install npm:@victoria-rb/pi-nu
```

Needs Nushell 0.117 or newer on `PATH`.

Adds `nu` and leaves bash in place. To keep only the Nu tool:

```json
{ "defaultTools": ["read", "edit", "write", "nu"] }
```

## USE

```text
nu  command=<line> [mode=<word>] [keep=<name>] [timeout=<seconds>]
```

```text
nu:7  run  ls | where size > 1mb
#   name      size       modified
 0  big.tar   2.1 MB     2026-11-29
```
