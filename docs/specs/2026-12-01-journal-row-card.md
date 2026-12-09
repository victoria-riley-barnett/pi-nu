# The journal row is the card

_Design, 1 Dec 2026. pi-nu, `src/journal.ts`. Follows
[the line's metaloop](2026-12-01-line-metaloop.md), and takes the row as the
unit vau draws. Nothing here is built._

## Intent

pi-nu's journal row becomes vau's card. A card is an environment: a thing with
names and a parent. Today's row is the unix version of that. It keeps a folder
and a byte count. A card keeps a scope and an answer.

The row is the one thing that survived the measurement. `line-surface.md:96`
counts 5,507 pi-nu calls, all `run`, and zero `check`, `outline`, `describe` or
`recall`. The runtime went in and the person stayed out. So this slice does not
add a capability. It moves the answer out of the transcript and into a value a
person can point at, and it gives that value the one shape a second host can
read.

## The chain

A scope is a chain of vaults, outermost first. A vault is a dict of fexprs, not
a folder: `home` holds the names a person keeps everywhere, `project` holds the
names one piece of work keeps, `outline` holds the names one document keeps.

```text
home  →  project  →  outline
```

**A person instantiates a project to start a chat.** That is the whole reason
the project is in the middle: chat needs a scope before it needs a model.

A project pins three things, and the person forces all three at the moment of
instantiation:

| pin     | what it settles                                 |
| ------- | ----------------------------------------------- |
| names   | what `open` means here, and what else is bound  |
| grants  | what the agent may touch, and where it must ask |
| context | what the agent is told, once, not per turn      |

None of the three is retrieved. That is the difference from a tool that bundles
a runtime and hides it behind a schema. The context is bound, so the API is the
scope: what is not bound cannot be called. `Stacks` puts it as "scoping is the
safety and the speed at once".

The three shapes hold at this one frame, which is why it is the right frame:

| Shutt | vau                                                               | in the row                                    |
| ----- | ----------------------------------------------------------------- | --------------------------------------------- |
| Lisp  | the fexpr dict; a bare word is a string                           | `term`, the operands before evaluation        |
| MUD   | the project is the world you enter, and you edit it while it runs | `scope`; a jet added now changes the next row |
| Wiki  | the journal is durable, addressable text                          | `out`, and `again 7`                          |

## The row

Two fields carry the change. A third and a fourth follow from the chain.

| narrow (today)                    | card (this slice)                                   |
| --------------------------------- | --------------------------------------------------- |
| `cwd: string` (`journal.ts:17`)   | `scope: Array<string>` — the chain, outer first     |
| `bytes: number` (`journal.ts:21`) | `out: Link` — where the answer lives                |
| `exit: number` (`journal.ts:20`)  | `state: "ran" \| "waits"`, and `waits` names why    |
| —                                 | `digest: string` — the answer's first lines, capped |
| —                                 | `chat: string` — which chat a row belongs to        |

`bytes` is the tell. The row records the **size** of the answer and never the
answer. The answer lives in the transcript. That is the only reason the
transcript has a job, and it is why the chat reads badly: one surface holds
values, and the other holds pictures of values.

```nuon
{id: 7, at: 1764601200, by: person, mode: run, chat: c3,
 scope: [home pi-nu docs], cwd: /Users/v/projects/tech/pi-nu/docs,
 text: "ls | where size > 1kb", term: [[ls] [where [size > 1kb]]],
 state: ran, exit: 0, out: {session: 225efb, row: 7},
 digest: "journal.ts 3986b · spec.md 14.1k · README.md 8.7k · 3 rows"}
```

And one that waits, because `why` is bound in no frame:

```nuon
{id: 8, at: 1764601260, by: person, mode: run, chat: c3,
 scope: [home pi-nu docs], text: "why is this bag so big?",
 state: waits, waits: "why"}
```

### Why a link, and not the value

Drawn out at `~/tmp/row-out-question.html`, and **taken: a link.** One truth
beats two, and the graph owns the value and its lifetime. The cost of a link is
a dead end, so the slice buys one rule to cover it: **a link that no longer
resolves replays the row.** `again 7` needs no graph, and eviction stays safe.

`digest` exists because a text projection cannot resolve a link when the graph
is not alive. It is declared lossy and capped at 4 KB, written at run time and
refreshed on replay. It is not a second truth, because nothing reads it as one.

### Why a chat is a group, and not a file

`chat` is a string on the row. A chat is the rows that carry it. So a "chat" has
no storage, and reading one is a query over the project's journal. A session and
a chat are two groupings over one journal: a session is a run, a chat is a
conversation.

## The verdict, and the fourth rule

`Stacks` gives four rules: card, link, button, question. Three already hold.
`JournalRow.by` (`journal.ts:15`) already says `"person" | "agent"`, so a card
holds both authors. `Jet` already is the button: "the line, the way to run it,
and the guard that says where it still means the same thing". The fourth is
missing, and `exit: number` is why. A row that waits cannot report an exit code.

So a missing name **stops the run and waits**. It does not raise.

`bound(head, scope)` answers it, and two callers read it: the verdict, and the
row that waits. In pi-nu this reads the same cache the verdict already keeps —
`scope commands` (584 entries, 5.3 ms) and `scope aliases` (0.06 ms), read once
per session. **That cache is the API.** The verdict reads it on the left of the
door, and an agent reads it on the right. One list, no schema drift.

`check.ts` loses two of its twelve misses, and it loses no more. In nu a bare
word becomes an external call, so prose and code look alike. `bound()` answers
the part nu cannot:

| line                      | head bound? | verdict | was           |
| ------------------------- | ----------- | ------- | ------------- |
| `explain this bug please` | no          | `waits` | chat, wrong   |
| `docs` (a folder here)    | no          | `chat`  | chat, by luck |
| `ls \| where size > 1kb`  | yes         | `nu`    | nu            |
| `open`                    | yes         | `nu`    | nu            |

The rest of the metaloop's table stands. nu's ambiguity does not leave, because
nu is still the runtime that runs the line.

## A jet is a button

`Stacks`: define it once on a stack, use it on every card. So `Jet` gains
`scope`, and `expandJet` refuses a jet whose chain does not contain the calling
row's, and says so the way `jetNameProblem` does. A button that reads names it
does not have is the one way a jet turns into a surprise.

## No transcript file

The transcript dies as a **store** and survives as a **width**. `Stacks` already
has the ladder: os → project → workflow → step → card → block → form → state. A
flat list of turns is that ladder at its widest, and one card is the same rows at
the near end. So the shape stays and the detail arrives when a person asks. Users
read their chats the same, and better, because a past turn is a card they can
act on.

A plain transcript does four things for free. The reader must pay for each, or
"better" is only true at the far end of the ladder.

| a transcript gives                             | the reader must                                   |
| ---------------------------------------------- | ------------------------------------------------- |
| a linear read with no interaction              | draw the same rows as text when nothing is opened |
| a span to quote into an email or another model | a text projection, as a function over rows        |
| search across one thread                       | search the rows, which are typed                  |
| survival with no runtime                       | the file is `nuon`, readable with `open`          |

### The projection already exists

`tests/pi.nu` projects a pi export to `(event kind id time name text out src)`,
and `ide/lang/121-cards.vau:75` folds that list into cards. So the chat reader is
not new work. **pi-nu writes rows; a nu function projects rows to those events;
the app draws them.** The fold wants nothing new.

| row                        | event kind | fields                                  |
| -------------------------- | ---------- | --------------------------------------- |
| `by: person, mode: send`   | `you`      | `text` the words                        |
| `by: person, mode: run`    | `call`     | `name` the head, `text` the line        |
| its answer                 | `result`   | `id` the call's, `out` the digest       |
| `state: waits`             | `mark`     | `name` `waits`, `text` the unbound head |
| `by: agent` prose          | `say`      | `text`                                  |
| agent reasoning, when kept | `think`    | `text`                                  |
| a scope change mid-chat    | `mark`     | `name` `scope`, `text` the new frame    |

`waits` rides `mark` first. That costs the app nothing, and it is the right
place to find out whether it reads badly.

**Taken: the live chat reads the projection, not the rows.** The app draws a
`page.vau` document, the way `tests/pi.nu` projects an export to `session.vau`.
One renderer, one shape. An app that reads rows on its own is a second truth, and
this slice just removed that one.

### Reading is read-only

**A past chat does not change; it grows.** A replay writes a new row that names
the old one, so an old turn keeps its answer and gains a next. That is the other
reason to hold a link and not a value: two copies would let an old turn move.

## The bar draws the row

The answer sits above the prompt as a card body: the text, the scope, the state,
and the digest. This is the metaloop's "one line at the bottom", from the other
end, and it is what lets the stuck footer go — one writer, one row.

## In vau, this is not a slice

Two facts, so the design does not travel badly:

- **The verdict is a lookup.** A vault is a dict of fexprs, and a bare word is a
  string. So `why is this bag so big?` reads as `(why "is" "this" "bag" "so"
  "big?")`: a call to `why`. If `why` is unbound, the run waits. That is rule 4,
  and no classifier is needed. `check.ts` stays in pi-nu and does not port.
- **A library is a vault.** `lang/*.vau` is a file of `def`s, so it already is a
  dict of fexprs. Onboarding has two readers and one view: a path becomes a vault
  of unix data, and a file of `def`s becomes a vault of code. Home lists both.
  `line-surface.md:16` names the doors Nu and Garden.

## Non-goals

- **A graph in pi-nu.** `out` is a session and a row number. A graph may keep the
  same value later; nothing here assumes one.
- **A kernel change in vau**, and any `kernel/*.wat` edit. This is a record shape.
- **Vault onboarding.** A scope is named, not discovered. The chain is read from
  config (`src/config.ts`) and does not walk a folder upward.
- **`check.ts` deleted.** nu keeps its bare-word rule, so the heuristic stays. It
  gains one caller; it does not lose its table.
- **A new card kind in `121-cards.vau`.** Try `mark` first.

## Constraints found

- `Journal` takes a `dir` (`journal.ts:89`). If the project is the frame, it takes
  a project, and the journal belongs to the project. A row's chat, session and
  scope are then all relative to it.
- The parent's journal is the registry. `home`'s journal holds
  `(project pi-nu ~/projects/tech/pi-nu)`, and that row creates the project's
  journal. Same mechanism at every level, and no scan of the disk.
- A folder nobody onboarded gets a project named after it, so `pi-nu` in `~/x`
  works at the door. `..` walks up. The alternative — stop and wait — stops a
  person at the one moment they have no reason to trust the system yet.
- The row file is `nuon`, one record per line, and `open nu-journal.nuon | lines |
  each { from nuon }` already reads it.

## Closed decisions

| what                       | taken                                       |
| -------------------------- | ------------------------------------------- |
| `out` holds                | a link, plus a capped `digest`              |
| a dead link                | replays the row and writes a new one        |
| the chain on a row         | every row, so one row stands alone          |
| `waits` on the bottom line | the head alone; the frames live in the card |
| the chat                   | a group of rows, no transcript file         |
| the reader                 | the projection, not the rows                |
| an unonboarded folder      | a project named after it                    |

## The builder's list

- `JournalRow` and `Jet` gain `scope`; `out` replaces `bytes`; `state` and `waits`
  replace a bare `exit`; `chat` groups rows. A migration reads an old row as
  `scope: [home]`, `out: null`, `state: ran`. A test per row of the two samples
  above.
- `bound(head, scope)` beside the scope cache, with its own test, and the
  verdict's two changed rows.
- `Journal.replay(id)`: resolve `out`; if it is gone, run `text` in `scope` and
  write a new row that names the old one.
- `expandJet` gains the scope test, and a problem for a jet from another frame.
- `digest`: capped at 4 KB, written at run time, refreshed on replay. A test that
  a text projection of ten rows is one screen.
- The projection, `chat <n> | to events` and `chat <n> | to text`, and the lane's
  test for both against `tests/pi.nu`'s shape.
- The bar's answer row: text, scope, state, digest. The transcript stops receiving
  command output (`src/index.ts`), and the metaloop's output row reads this one.
- `help` lists a row's fields, so a person can read the chain.

## Open

1. What a send does to a waiting row above it: leave it waiting, or send the head
   and the frames so the agent can bind it. My call is to send it, because the
   wait is the person's to resolve and the agent is the cheapest rung that can.
2. How a project boundary is drawn when a person `cd`s out of it. A scope that
   follows the folder is one truth; a scope that stays until the person leaves is
   another.
