import { spawn } from "node:child_process";
import {
  type FSWatcher,
  mkdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type {
  AgentToolResult,
  InputEventResult,
} from "@earendil-works/pi-coding-agent";
import {
  type BashOperations,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  type ExtensionContext,
  formatSize,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions,
} from "@earendil-works/pi-tui";
import {
  getSetting,
  type SettingDefinition,
} from "@juanibiapina/pi-extension-settings";
import { Type } from "@sinclair/typebox";

import {
  BAR_KEYS,
  type BarLine,
  barComponent,
  NuPrompt,
  type PromptMode,
  verbOf,
} from "./bar";
import { BLOCKS_ENV, BLOCKS_FILE, type Block, readBlocks } from "./blocks";
import { checkLine, formatCheck } from "./check";
import { type CommandCompletionItem, getCommandSuggestions } from "./command";
import { AGENT_CONFIG, configFor, digest } from "./config";
import { capCard, keepBothEnds } from "./cut";
import {
  type FooterFacts,
  footerRows,
  measure,
  type ReplFacts,
  type UsageTotals,
} from "./footer";
import {
  getHistoryQuery,
  getRecentFirstHistoryItems,
  HistoryPicker,
  parseHistoryCommands,
} from "./history";
import {
  digestOf,
  expandJet,
  Journal,
  type JournalRow,
  jetNameProblem,
  jetNames,
  type ToolMode,
} from "./journal";
import {
  diagnosticOf,
  diagnosticsOf,
  type NuDiagnostic,
} from "./nu-diagnostic";
import { formatOutline, outlineOf } from "./outline";
import { formatProblem, nearLine, type Problem } from "./problem";
import { NuRepl, REPL_HINT, type ReplEntry, type ReplStatus } from "./repl";
import { DEFAULT_RETENTION, pruneState, RETENTION_SETTINGS } from "./retention";
import { rexSessionLabel } from "./rex";
import {
  describedAnything,
  describeName,
  formatDescription,
  formatScope,
  formatSearch,
  nearestNames,
  type ScopeEntry,
  scopeOf,
  searchName,
  usageLine,
} from "./scope";
import { termOf, wrapStatements } from "./statements";

const NUSHELL_COMMAND = "nu";
const EXTENSION_NAME = "pi-nu";
const CANCEL_HINT = "Press Escape to cancel.";
const CWD_STATE_FILE = "nu-cwd";
/** Every answer lands here as one card, so a later call can read it again. */
const CARD_FOLDER = "cards";

/** A card over this size keeps its head and its tail instead of all of it. */
export { CARD_MAX_BYTES, capCard } from "./cut";

/** How much of the call's first line the answer repeats. */
const HEAD_ROOM = 60;
/** More lines than this go to the agent as a file, not as editor text. */
const MAX_PASTE_LINES = 40;
const ENV_VARIABLE_NAMES = Object.keys(process.env).sort();

const extensionSettings = [
  {
    id: "maxOutputLines",
    label: "Maximum Output Lines",
    description:
      "Maximum Nushell output lines before writing the full output to a file",
    defaultValue: String(DEFAULT_MAX_LINES),
  },
  {
    id: "maxOutputBytes",
    label: "Maximum Output Bytes",
    description:
      "Maximum Nushell output bytes before writing the full output to a file",
    defaultValue: String(DEFAULT_MAX_BYTES),
  },
  ...RETENTION_SETTINGS,
] satisfies SettingDefinition[];

type BashToolUpdate = AgentToolResult<undefined>;

function getEnvSuggestions(prefix: string): AutocompleteItem[] {
  const normalizedPrefix = prefix.toLowerCase();

  return ENV_VARIABLE_NAMES.filter((name) =>
    prefix ? name.toLowerCase().startsWith(normalizedPrefix) : true,
  ).map((name) => ({
    value: name,
    label: name,
    description: "Environment variable",
  }));
}

class NuAutocompleteProvider implements AutocompleteProvider {
  constructor(private readonly baseProvider: AutocompleteProvider) {}

  async getSuggestions(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    options: { signal: AbortSignal; force?: boolean },
  ): Promise<AutocompleteSuggestions | null> {
    const currentLine = lines[cursorLine] ?? "";
    const textBeforeCursor = currentLine.slice(0, cursorCol);
    const commandPrefix = textBeforeCursor.match(/#([A-Za-z0-9_:-]*)$/);
    if (commandPrefix) {
      return getCommandSuggestions(commandPrefix[1] ?? "");
    }

    const envPrefix = textBeforeCursor.match(/\$env\.$/);
    if (envPrefix) {
      const propPrefix = envPrefix[1] ?? "";
      const items = getEnvSuggestions(propPrefix);
      if (items.length > 0) {
        return {
          items,
          prefix: propPrefix,
        };
      }
    }

    const variablePrefix = textBeforeCursor.match(/\$[A-Za-z0-9_]*$/);
    if (variablePrefix && "$env".startsWith(variablePrefix[0])) {
      return {
        items: [
          {
            value: "$env",
            label: "$env",
            description: "Nushell environment record",
          },
        ],
        prefix: variablePrefix[0],
      };
    }

    return this.baseProvider.getSuggestions(
      lines,
      cursorLine,
      cursorCol,
      options,
    );
  }

  applyCompletion(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    item: AutocompleteItem,
    prefix: string,
  ) {
    const line = lines[cursorLine] ?? "";
    const textBeforeCursor = line.slice(0, cursorCol);
    const commandPrefix = textBeforeCursor.match(/#([A-Za-z0-9_:-]*)$/);
    const completionItem = item as CommandCompletionItem;

    if (!commandPrefix) {
      return this.baseProvider.applyCompletion(
        lines,
        cursorLine,
        cursorCol,
        item,
        prefix,
      );
    }

    const beforeCommandTrigger = line.slice(
      0,
      cursorCol - commandPrefix[0].length,
    );
    const afterCursor = line.slice(cursorCol);
    const newLines = [...lines];

    if (completionItem.requiresClosure) {
      newLines[cursorLine] =
        `${beforeCommandTrigger}${item.value} {|$in| $in }${afterCursor}`;
      return {
        lines: newLines,
        cursorLine,
        cursorCol: beforeCommandTrigger.length + item.value.length + 12,
      };
    }

    newLines[cursorLine] = `${beforeCommandTrigger}${item.value}${afterCursor}`;
    return {
      lines: newLines,
      cursorLine,
      cursorCol: beforeCommandTrigger.length + item.value.length,
    };
  }
}

/**
 * pi's editor with nu's autocomplete on it, and the bar's deps threaded in. The
 * mode lives in the bar, so the editor never owns what a line means.
 */
class NuEditor extends NuPrompt {
  override setAutocompleteProvider(provider: AutocompleteProvider) {
    super.setAutocompleteProvider(new NuAutocompleteProvider(provider));
  }
}

function killNushellProcessTree(pid?: number) {
  if (!pid) {
    return;
  }

  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/t", "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }

  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // process tree already exited
    }
  }
}

/**
 * The shipped config sets the render rule for agent calls: one value, rendered
 * as text or NUON. It also saves PWD, since `nu -c` starts a new shell. The
 * file a call reads is `configFor`, which puts the person's own config first.
 */

/** The one shell this session declares: nu, never pi's builtin bash. */
/**
 * A line that outlives this answers `(problem timeout …)` instead of holding
 * the turn. A search over the whole disk is the common case, and a person can
 * still ask for longer on the call.
 */
export const DEFAULT_TIMEOUT_SECONDS = 120;

const NU_TOOL = "nu";

/**
 * pi's builtin shells keep their names. A session that runs nu declares one
 * shell, so the model reads the language it can use: a person's `!` already
 * runs the same nu operations, so both sides share one space.
 */
export function withdrawBuiltinShells(pi: ExtensionAPI) {
  const active = pi
    .getActiveTools()
    .filter((name) => name !== "bash" && name !== "powershell");

  pi.setActiveTools([...new Set([...active, NU_TOOL])]);
}

/**
 * Sizes the REPL in proportion to the terminal, near a quarter of the screen.
 * It holds the editor slot, so it grows upward from pi's input line.
 */
export function replRows(terminalRows: number) {
  if (!Number.isFinite(terminalRows) || terminalRows < 1) {
    return 12;
  }

  return Math.max(
    8,
    Math.min(Math.round(terminalRows * 0.25), terminalRows - 6),
  );
}

/** The keys the REPL answers to now, for the right side of the footer. */
function replKeys(status: ReplStatus | null) {
  if (status?.busy) {
    return "^C cancel";
  }

  return status && status.hiddenAbove > 0
    ? `↑↓ scroll · ${REPL_HINT}`
    : REPL_HINT;
}

/**
 * Bash habits nu reads as something else. Each names the fix and returns the
 * line to copy: a model repeats an example and argues with prose.
 */
export interface Repair {
  hints: Array<string>;
  line: string;
}

/**
 * One bash habit, kept together with its fix: a hint alone leaves the model
 * arguing, and a fix alone leaves it without the reason to try again.
 *
 * Nu reads a quoted span as data, so a habit inside one is not a habit and a
 * fix must not rewrite one: `2>&1` in `^bash -c '...'` is bash's, not ours.
 */
interface Habit {
  hint: string;
  holds: (command: string) => boolean;
  fix: (command: string) => string;
}

/** A double-quoted string, a single-quoted string, or a raw string. */
function quotedSpan() {
  return /r#*'[\s\S]*?'#*|'(?:[^']|'')*'|"(?:[^"\\]|\\.)*"/g;
}

/** The line's code, with every quoted span blanked, so a scan reads no quote. */
function unquoted(command: string) {
  return command.replace(quotedSpan(), (span) => " ".repeat(span.length));
}

/** `change` over the line's code, and never over a quoted span. */
function rewrite(command: string, change: (code: string) => string) {
  let out = "";
  let from = 0;

  for (const span of command.matchAll(quotedSpan())) {
    const at = span.index ?? 0;

    out += change(command.slice(from, at)) + span[0];
    from = at + span[0].length;
  }

  return out + change(command.slice(from));
}

const HABITS: ReadonlyArray<Habit> = [
  {
    hint: "`2>` names a file in Nushell. Send stderr with `err>` and both streams with `out+err>`.",
    holds: (command) => /(^|[\s|;])\d+>/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code
          .replace(/\d*>&\d+/g, "out+err>")
          .replace(/(^|[\s|;])[12]>\s*/g, "$1err> "),
      ),
  },
  {
    hint: "Nushell joins commands with `;`, not `&&`.",
    holds: (command) => /(^|[^&])&&/.test(unquoted(command)),
    fix: (command) => rewrite(command, (code) => code.replace(/&&/g, ";")),
  },
  {
    hint: "Nushell interpolates with `(...)`, not `$(...)`.",
    holds: (command) => /\$\(/.test(unquoted(command)),
    fix: (command) => rewrite(command, (code) => code.replace(/\$\(/g, "(")),
  },
  {
    hint: "Nushell keeps the exit code in `$env.LAST_EXIT_CODE`, not `$?`.",
    holds: (command) => /(?<![_\w])\$\?/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code.replace(/(?<![_\w])\$\?/g, "$env.LAST_EXIT_CODE"),
      ),
  },
  {
    hint: "Nushell has no `echo`. Use `print`.",
    holds: (command) => /(^|[;|]\s*)echo\b/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) => code.replace(/(^|[;|]\s*)echo\b/g, "$1print")),
  },
  {
    hint: "Nushell's `mkdir` makes each parent already, so it takes no `-p`.",
    holds: (command) =>
      /(^|[\s;|])mkdir\s+(-p|--parents)\b/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code.replace(/(^|[\s;|])mkdir\s+(-p|--parents)\b/g, "$1mkdir"),
      ),
  },
  {
    hint: 'Nushell sets an environment variable with `$env.NAME = "value"`, not `export`.',
    holds: (command) =>
      /(^|[\s;|])export\s+[A-Za-z_]\w*=/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code
          .replace(
            /(^|[\s;|])export\s+([A-Za-z_]\w*)\s*=\s*(\S+)/g,
            (_match, lead: string, name: string, value: string) =>
              `${lead}$env.${name} = "${value}"`,
          )
          // A quoted value is not in `code`, so the value keeps its own quotes.
          .replace(
            /(^|[\s;|])export\s+([A-Za-z_]\w*)\s*=\s*/g,
            (_match, lead: string, name: string) => `${lead}$env.${name} = `,
          ),
      ),
  },
  {
    hint: "Nushell reads part of a string with `str substring A..B`, not `str slice A..B`.",
    holds: (command) => /\bstr\s+slice\b/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code.replace(/\bstr\s+slice\b/g, "str substring"),
      ),
  },
  {
    hint: "Nushell cuts a string to its first N characters with `str substring 0..N`, not `str truncate N`.",
    holds: (command) => /\bstr\s+truncate\b/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) =>
        code.replace(/\bstr\s+truncate\s+([^\s;|)]+)/g, "str substring 0..$1"),
      ),
  },
  {
    hint: "Nushell loops with `for x in $list { ... }`, not `foreach`.",
    holds: (command) => /(^|[\s;|])foreach\b/.test(unquoted(command)),
    fix: (command) =>
      rewrite(command, (code) => code.replace(/(^|[\s;|])foreach\b/g, "$1for")),
  },
  {
    hint: "`sort` orders a whole list. Name a column with `sort-by COLUMN`.",
    // One bare word is a column: a flag, a pipe and the end of the line are not.
    // Two words stay nu's own usage error, which names the signature to write.
    holds: (command) =>
      /(^|[\s;|])sort\s+[^\s|;-]+(?=[ \t]*(?:$|\n|[|;]))/.test(
        unquoted(command),
      ),
    fix: (command) =>
      rewrite(command, (code) =>
        code.replace(
          /(^|[\s;|])sort\s+(?=[^\s|;-]+[ \t]*(?:$|\n|[|;]))/g,
          "$1sort-by ",
        ),
      ),
  },
];

/** The repair for a line with bash habits, or null when there is nothing to fix. */
export function repairOf(command: string): Repair | null {
  const held = HABITS.filter((habit) => habit.holds(command));

  if (held.length === 0) {
    return null;
  }

  return {
    hints: held.map((habit) => habit.hint),
    line: held.reduce((line, habit) => habit.fix(line), command),
  };
}

/** The hints alone, for a caller that only has room for the words. */
export function bashismHints(command: string) {
  return repairOf(command)?.hints ?? [];
}

/**
 * A line that always ends a script, even when it printed nothing, as `cd` does.
 * A failed save must not turn a good command into an error.
 */
const SAVE_CWD =
  "try { $env.PWD | save --force $env.PI_NU_CWD_STATE } catch { null }";

/** The agent config built last, for a call that runs without a state dir. */
let agentConfigPath: string | undefined;

function getNuArgs(
  command: string,
  config = AGENT_CONFIG,
  render = "__show",
  saveCwd = false,
) {
  const script = wrapStatements(command, render, saveCwd) ?? command;

  return [
    "--config",
    config,
    "-c",
    saveCwd ? `${script}\n${SAVE_CWD}` : script,
  ];
}

function formatToolOutput(stdout: string, stderr: string, exitCode: number) {
  const output = [stdout, stderr].filter(Boolean).join("\n").trim();
  if (output) {
    return output;
  }

  return `(command exited with code ${exitCode})`;
}

/**
 * The answer with nu's one-line warnings removed: each of those answers as a
 * problem value below, so the same words would otherwise appear twice.
 */
function keepValues(output: string) {
  return output
    .split("\n")
    .filter((line) => !/^Warning: .+[.!]\s*:/.test(line))
    .join("\n")
    .trim();
}

/** True when the path names a file, as `send` needs for an attachment. */
function isFile(path: string) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function getPositiveSetting(
  settingId: string,
  defaultValue: number,
  cwd: string,
) {
  const value = Number.parseInt(
    getSetting(EXTENSION_NAME, settingId, String(defaultValue), { cwd }) ??
      String(defaultValue),
    10,
  );

  return Number.isFinite(value) && value > 0 ? value : defaultValue;
}

let prunedState = false;

/**
 * The agent state directory is shared by every session in the process, so one
 * start prunes it: dead `.agent` names, reports past the bound, and the older
 * lines of the rate ledger. A child leaves the work to its parent.
 */
function pruneOnce(cwd: string) {
  if (prunedState || Number(process.env.PI_SUBAGENT_DEPTH ?? 0) > 0) {
    return;
  }

  prunedState = true;

  try {
    pruneState(join(getAgentDir(), "state"), {
      reports: getPositiveSetting(
        "keepSubagentReports",
        DEFAULT_RETENTION.reports,
        cwd,
      ),
      rateLines: getPositiveSetting(
        "keepRateLines",
        DEFAULT_RETENTION.rateLines,
        cwd,
      ),
    });
  } catch {
    // A state directory that cannot be pruned costs disk, not the session.
  }
}

/**
 * One answer, kept whole as a card beside the session. A card is the handle:
 * the call names its id, and `recall <id>` gives the bytes back on request.
 */
async function saveCard(dir: string, name: string, text: string) {
  const folder = join(dir, CARD_FOLDER);
  const path = join(folder, `${name}.txt`);

  try {
    await mkdir(folder, { recursive: true });
    await writeFile(path, capCard(text));
    return `${CARD_FOLDER}/${name}.txt`;
  } catch {
    // A card that cannot be written never costs the call its answer.
    return null;
  }
}

/**
 * A long answer keeps its first lines and its last, with a mark where the rest
 * went. The card keeps the whole of it, and the refusal names the card, never
 * the tree the call works in.
 */
export async function truncateBashToolOutput(
  output: string,
  options: { cwd: string; dir: string; name: string },
) {
  const card = await saveCard(options.dir, options.name, output);
  const cut = keepBothEnds(output, {
    maxBytes: getPositiveSetting(
      "maxOutputBytes",
      DEFAULT_MAX_BYTES,
      options.cwd,
    ),
    maxLines: getPositiveSetting(
      "maxOutputLines",
      DEFAULT_MAX_LINES,
      options.cwd,
    ),
    id: options.name,
  });

  if (!cut.truncated) {
    return {
      output: cut.content,
      truncated: false,
      problem: null,
      path: card,
    };
  }

  const problem: Problem = {
    kind: "truncated",
    path: card ?? `${CARD_FOLDER}/${options.name}.txt`,
    lines: `${cut.outputLines}/${cut.totalLines}`,
    bytes: `${formatSize(cut.outputBytes)}/${formatSize(cut.totalBytes)}`,
  };

  return {
    output: cut.content,
    truncated: true,
    problem,
    path: card,
  };
}

/** Every `nu -c` call is a fresh shell, so remember where `cd` left us. */
function readSavedCwd(statePath: string, fallback: string) {
  try {
    const saved = readFileSync(statePath, "utf-8").trim();
    if (saved && statSync(saved).isDirectory()) {
      return saved;
    }
  } catch {
    // No directory from an earlier call yet.
  }

  return fallback;
}

/** One temporary state dir per starting folder, so the mkdir runs once. */
const temporary = new Map<string, string>();

/**
 * Where the state files live. `pi --no-session` reports no usable session
 * directory, so fall back to a temporary one named after the folder the run
 * started in. A saved `cd` belongs to that folder: a shared temporary dir would
 * hand one run's directory to the next one, whatever folder it started in.
 */
export function getStateDir(ctx: ExtensionContext) {
  const dir = ctx.sessionManager.getSessionDir();

  // `pi --no-session` reports an empty directory, and a join from it would
  // write to the filesystem root.
  if (dir && dir !== "/") {
    return dir;
  }

  const known = temporary.get(ctx.cwd);

  if (known) {
    return known;
  }

  const path = join(tmpdir(), `pi-nu-${digest(ctx.cwd)}`);
  mkdirSync(path, { recursive: true });
  temporary.set(ctx.cwd, path);

  return path;
}

/**
 * The session a card link names: the id pi carries for this session, the one
 * whose state dir holds `cards/`. So the link and the file agree. A manager that
 * carries no id is named by the state dir it reports.
 */
function sessionId(ctx: ExtensionContext) {
  const manager: { getSessionId?: () => string } = ctx.sessionManager;

  return manager.getSessionId?.() || basename(getStateDir(ctx));
}

const BLOCKS_WATCH_MS = 100;

/**
 * Watches the blocks file and its directory, so a create counts after the file
 * was absent. A watch that fails costs nothing: the next render reads the file.
 */
function watchBlocks(path: string, onChange: () => void): () => void {
  const watchers: Array<FSWatcher> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const request = () => {
    if (timer) {
      clearTimeout(timer);
    }

    timer = setTimeout(() => {
      timer = undefined;
      onChange();
    }, BLOCKS_WATCH_MS);
  };

  const add = (target: string) => {
    try {
      const watcher = watch(target, request);

      watcher.on("error", () => watcher.close());
      watchers.push(watcher);
    } catch {
      // No watch is a slow panel, never a broken one.
    }
  };

  add(path);
  add(dirname(path));

  return () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }

    for (const watcher of watchers.splice(0)) {
      try {
        watcher.close();
      } catch {
        // Already closed.
      }
    }
  };
}

/**
 * Nu renders one value per `-c` call, and the shipped config saves PWD in its
 * `display_output` hook. So the caller's command stays the whole script.
 */
/**
 * The REPL is a submode of the editor, so a send never replaces what the human
 * was already typing: the draft stays first, then each send lands under it.
 */
export function draftWith(draft: string, parts: readonly string[]) {
  return [draft.trimEnd(), ...parts].filter(Boolean).join("\n\n");
}

async function getRecentHistoryCommands(cwd: string) {
  const historyResult = await executeNushellCommand(getHistoryQuery(), cwd);

  if (historyResult.exitCode !== 0) {
    throw new Error(historyResult.output || "Failed to read Nushell history");
  }

  return parseHistoryCommands(historyResult.output);
}

async function selectHistoryCommand(ctx: ExtensionContext) {
  const commands = await getRecentHistoryCommands(ctx.cwd);
  if (commands.length === 0) {
    ctx.ui.notify("No Nushell history commands found", "info");
    return null;
  }

  return ctx.ui.custom<string | null>(
    (tui, theme, _keybindings, done) =>
      new HistoryPicker(
        {
          items: getRecentFirstHistoryItems(commands),
          itemLimit: 15,
        },
        theme,
        tui,
        done,
      ),
    {
      overlay: true,
      overlayOptions: {
        anchor: "center",
        width: "70%",
      },
    },
  );
}

async function executeNushellCommand(
  command: string,
  cwd: string,
  signal?: AbortSignal,
  onUpdate?: (update: BashToolUpdate) => void,
  cwdStatePath?: string,
  nuOptions: {
    config?: string;
    render?: string;
    budget?: number;
    cards?: string;
    blocks?: string;
  } = {},
) {
  return new Promise<{
    output: string;
    exitCode: number;
    cancelled: boolean;
  }>((resolve, reject) => {
    // The config decides whether a table fits the panel, so it needs the height.
    const env = { ...process.env };

    if (cwdStatePath) {
      env.PI_NU_CWD_STATE = cwdStatePath;
    }

    if (nuOptions.cards) {
      env.PI_NU_CARDS = nuOptions.cards;
    }

    if (nuOptions.budget) {
      env.PI_NU_REPL_BUDGET = String(nuOptions.budget);
    }

    if (nuOptions.blocks) {
      env[BLOCKS_ENV] = nuOptions.blocks;
    }

    const child = spawn(
      NUSHELL_COMMAND,
      getNuArgs(
        command,
        nuOptions.config,
        nuOptions.render,
        cwdStatePath !== undefined,
      ),
      {
        cwd,
        detached: process.platform !== "win32",
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const emitOutputUpdate = () => {
      if (!onUpdate) {
        return;
      }

      const output = [stdoutChunks, stderrChunks]
        .map((chunks) => Buffer.concat(chunks).toString("utf-8"))
        .filter(Boolean)
        .join("\n")
        .trim();

      onUpdate({
        content: output ? [{ type: "text", text: output }] : [],
        details: undefined,
      });
    };

    const abortHandler = () => {
      killNushellProcessTree(child.pid);
    };

    signal?.addEventListener("abort", abortHandler, { once: true });

    if (onUpdate) {
      onUpdate({
        content: [{ type: "text", text: CANCEL_HINT }],
        details: undefined,
      });
    }

    child.stdout?.on("data", (data) => {
      stdoutChunks.push(Buffer.from(data));
      emitOutputUpdate();
    });

    child.stderr?.on("data", (data) => {
      stderrChunks.push(Buffer.from(data));
      emitOutputUpdate();
    });

    child.on("error", (error) => {
      signal?.removeEventListener("abort", abortHandler);
      reject(error);
    });

    child.on("close", (code) => {
      signal?.removeEventListener("abort", abortHandler);

      const exitCode = code ?? 1;
      const stdout = Buffer.concat(stdoutChunks).toString("utf-8");
      const stderr = Buffer.concat(stderrChunks).toString("utf-8");
      const output = [stdout, stderr].filter(Boolean).join("\n").trim();
      emitOutputUpdate();

      resolve({
        output,
        exitCode,
        cancelled: Boolean(signal?.aborted),
      });
    });
  });
}

interface ToolReply {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
  isError: boolean;
}

/**
 * The call as the answer names it: the first line, cut, so a long program does
 * not come back in the answer it produced. The journal keeps the whole of it.
 */
export function headOf(text: string) {
  const [first = "", ...rest] = text.split("\n");
  const cut =
    first.length > HEAD_ROOM ? `${first.slice(0, HEAD_ROOM)}…` : first;

  return rest.length > 0 ? `${cut} …` : cut;
}

/** The answer: the call named first, then what it answered. */
function reply(options: {
  id: number;
  mode: ToolMode;
  text: string;
  body: Array<string>;
  isError: boolean;
  details?: Record<string, unknown>;
}): ToolReply {
  const head = `nu:${options.id}  ${options.mode}  ${headOf(options.text)}`;

  return {
    content: [
      {
        type: "text",
        text: [head, ...options.body.filter(Boolean)].join("\n"),
      },
    ],
    details: {
      id: options.id,
      mode: options.mode,
      command: options.text,
      backend: "nu",
      ...options.details,
    },
    isError: options.isError,
  };
}

/**
 * The chain a row runs in, outermost first. A project names its own frames in
 * the next cut; until then every row runs in one frame.
 */
function rowScope() {
  return ["home"];
}

/** The journal never costs a call its answer. */
function record(journal: Journal, row: JournalRow) {
  try {
    journal.append(row);
  } catch {
    // A full disk is a reason to lose the row, never the answer.
  }
}

const NOT_FOUND = /Command `([^`]+)` not found/i;

/** A name nu did not know, with the neighbours that could have meant it. */
function unboundIn(output: string, entries: readonly ScopeEntry[]) {
  const name = output.match(NOT_FOUND)?.[1];

  if (!name) {
    return null;
  }

  const problem: Problem = {
    kind: "unbound",
    name,
    near: nearestNames(
      name,
      entries.map((entry) => entry.name),
    ),
  };

  return problem;
}

function keepCall(
  journal: Journal,
  call: { id: number; name: string; text: string; cwd: string },
): ToolReply {
  const problem = jetNameProblem(call.name);

  if (problem) {
    return reply({
      id: call.id,
      mode: "keep",
      text: call.name,
      body: [formatProblem({ kind: "usage", message: problem })],
      isError: true,
    });
  }

  if (!call.text) {
    return reply({
      id: call.id,
      mode: "keep",
      text: call.name,
      body: [
        formatProblem({
          kind: "usage",
          message: "A jet needs a line to keep.",
        }),
      ],
      isError: true,
    });
  }

  const jet = {
    name: call.name,
    at: Date.now(),
    by: "agent" as const,
    scope: rowScope(),
    cwd: call.cwd,
    text: call.text,
    term: termOf(call.text),
  };

  try {
    journal.keep(jet);
  } catch {
    return reply({
      id: call.id,
      mode: "keep",
      text: call.text,
      body: [
        formatProblem({
          kind: "usage",
          message: `The jet file would not take ${call.name}.`,
        }),
      ],
      isError: true,
    });
  }

  return reply({
    id: call.id,
    mode: "keep",
    text: call.text,
    body: [`(jet ${call.name} (line ${JSON.stringify(call.text)}))`],
    isError: false,
    details: { jet },
  });
}

function outlineCall(
  journal: Journal,
  call: { id: number; text: string; cwd: string },
): ToolReply {
  const target = call.text || ".";
  const path = resolve(call.cwd, target);

  record(journal, {
    id: call.id,
    at: Date.now(),
    by: "agent",
    mode: "outline",
    scope: rowScope(),
    chat: journal.chat,
    cwd: call.cwd,
    text: target,
    term: termOf(target),
    state: "ran",
    exit: 0,
    // No card file backs this row, so there is nothing to link.
    out: null,
  });

  try {
    const outline = outlineOf(path);

    return reply({
      id: call.id,
      mode: "outline",
      text: target,
      body: [formatOutline(outline)],
      isError: false,
      details: { path, rows: outline.rows.length, total: outline.total },
    });
  } catch {
    return reply({
      id: call.id,
      mode: "outline",
      text: target,
      body: [formatProblem({ kind: "missing", path: target })],
      isError: true,
    });
  }
}

/**
 * nu's refusal as a problem value. When nu named a usage, the signature answers
 * instead: it is the line to write next, and the command itself gives it.
 */
async function nuProblem(
  diagnostic: NuDiagnostic,
  cwd: string,
  config: string,
): Promise<Problem> {
  const wanted = diagnostic.wanted ?? undefined;
  const named =
    wanted?.startsWith("Usage: ") === true
      ? wanted.slice("Usage: ".length).trim()
      : "";
  const signature = named === "" ? null : await usageLine(named, cwd, config);

  return {
    kind: "nu",
    thing: diagnostic.thing,
    wanted: signature ?? wanted,
    at: diagnostic.at ?? undefined,
  };
}

/**
 * A failure with no parseable error, so only the code is left to read. When the
 * line printed nothing either, the problem names how to read that code: as a
 * value from `complete`, or not at all with `ignore`.
 */
export function exitProblem(code: number, output: string): Problem {
  return {
    kind: "exit",
    code,
    wanted:
      output.trim() === ""
        ? "`^cmd | complete` gives the exit code as a value; `ignore` drops it."
        : undefined,
  };
}

async function describeCall(
  journal: Journal,
  call: { id: number; text: string; cwd: string; config: string },
): Promise<ToolReply> {
  const target = call.text.trim();
  const entries = await scopeOf(call.cwd, call.config);
  const jets = jetNames(journal.jets());

  const answer = (body: Array<string>) => {
    record(journal, {
      id: call.id,
      at: Date.now(),
      by: "agent",
      mode: "describe",
      scope: rowScope(),
      chat: journal.chat,
      cwd: call.cwd,
      text: target || "scope",
      term: termOf(target || "scope"),
      state: "ran",
      exit: 0,
      // No card file backs this row, so there is nothing to link.
      out: null,
    });

    return reply({
      id: call.id,
      mode: "describe",
      text: target || "scope",
      body,
      isError: false,
      details: { names: entries.length, jets },
    });
  };

  if (!target) {
    return answer([formatScope(entries, jets)]);
  }

  const body: Array<string> = [];
  const jet = journal.jet(target);

  if (jet) {
    body.push(`(jet ${target} (line ${JSON.stringify(jet.text)}))`);
  }

  // One question, asked of every shape that can hold the name: a command with
  // its signatures, an alias, a variable, or a program on `PATH`.
  const described = await describeName(target, call.cwd, call.config);

  if (described !== null && describedAnything(described)) {
    body.push(formatDescription(target, described));
  }

  if (body.length > 0) {
    return answer(body);
  }

  // The word is not a name. Answer what mentions it, so a reader who does not
  // know the name of a thing can still reach the thing.
  const found = await searchName(target, call.cwd, call.config);

  if (found !== null) {
    return answer([formatSearch(target, found)]);
  }

  const problem: Problem = {
    kind: "unbound",
    name: target,
    near: nearestNames(target, [
      ...entries.map((entry) => entry.name),
      ...jets,
    ]),
  };

  return answer([formatProblem(problem), nearLine(problem)]);
}

async function checkCall(
  journal: Journal,
  call: { id: number; text: string; cwd: string; dir: string; config: string },
): Promise<ToolReply> {
  if (!call.text) {
    return reply({
      id: call.id,
      mode: "check",
      text: "…",
      body: [
        formatProblem({ kind: "usage", message: "A check needs a line." }),
      ],
      isError: true,
    });
  }

  const check = await checkLine(call.text, {
    cwd: call.cwd,
    config: call.config,
    dir: call.dir,
    name: String(call.id),
  });

  const body = [formatCheck(check)];
  const first = check.diagnostics.find(
    (entry) => entry.severity.toLowerCase() === "error",
  );

  if (first) {
    body.push(
      formatProblem({
        kind: "nu",
        thing: first.message,
        at: String(first.line),
      }),
    );
  }

  record(journal, {
    id: call.id,
    at: Date.now(),
    by: "agent",
    mode: "check",
    scope: rowScope(),
    chat: journal.chat,
    cwd: call.cwd,
    text: call.text,
    term: check.term,
    state: "ran",
    exit: first ? 1 : 0,
    // No card file backs this row, so there is nothing to link.
    out: null,
  });

  return reply({
    id: call.id,
    mode: "check",
    text: call.text,
    body,
    isError: Boolean(first),
    details: {
      statements: check.term.length,
      writes: check.writes,
      paths: check.paths,
    },
  });
}

async function runCall(options: {
  journal: Journal;
  id: number;
  config: string;
  text: string;
  cwd: string;
  cwdStatePath: string;
  dir: string;
  /** The session a card link names: the one whose state dir holds `cards/`. */
  session: string;
  signal?: AbortSignal;
  onUpdate?: (update: BashToolUpdate) => void;
  timeout?: number;
}): Promise<ToolReply> {
  const { journal, id, text, cwd, dir, config, session } = options;

  if (!text) {
    return reply({
      id,
      mode: "run",
      text: "…",
      body: [formatProblem({ kind: "usage", message: "A call needs a line." })],
      isError: true,
    });
  }

  const repair = repairOf(text);

  if (repair) {
    record(journal, {
      id,
      at: Date.now(),
      by: "agent",
      mode: "run",
      scope: rowScope(),
      chat: journal.chat,
      cwd,
      text,
      term: termOf(text),
      state: "ran",
      exit: 1,
      // No card file backs this row, so there is nothing to link.
      out: null,
    });

    return reply({
      id,
      mode: "run",
      text,
      body: [
        formatProblem({
          kind: "bashism",
          hint: repair.hints.join(" "),
          line: repair.line,
        }),
      ],
      isError: true,
      details: { refusal: "bashism" },
    });
  }

  const expanded = expandJet(text, journal.jets());
  const command = expanded?.text ?? text;

  // AbortSignal.timeout lives on Node's internal clock, invisible to fake
  // timers and uncancelable; a manual setTimeout keeps the abort in our hands
  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutHandle = options.timeout
    ? setTimeout(() => {
        timedOut = true;
        timeoutController.abort();
      }, options.timeout * 1000)
    : undefined;

  try {
    const combinedSignal = AbortSignal.any(
      options.signal
        ? [options.signal, timeoutController.signal]
        : [timeoutController.signal],
    );

    const result = await executeNushellCommand(
      command,
      cwd,
      combinedSignal,
      options.onUpdate,
      options.cwdStatePath,
      {
        cards: join(dir, CARD_FOLDER),
        blocks: join(dir, BLOCKS_FILE),
        config,
      },
    );

    const kept = await truncateBashToolOutput(result.output, {
      cwd,
      dir,
      name: String(id),
    });

    // nu refused the line: the answer says what nu refused, with its own
    // fields, while the card above still holds the raw output.
    const diagnostic =
      result.cancelled || result.exitCode === 0
        ? null
        : diagnosticOf(result.output);

    const body: Array<string> = [];

    if (expanded) {
      body.push(`jet  ${command}`);
    }

    // A warning that names a replacement teaches in motion: the call ran, and
    // nu said what to write next time. The problem replaces the warning's own
    // line, so one fact is not said twice.
    const notices =
      diagnostic || result.cancelled || result.exitCode !== 0
        ? []
        : diagnosticsOf(result.output)
            .filter((notice) => notice.wanted !== null)
            .slice(0, 2);

    const answer = notices.length === 0 ? kept.output : keepValues(kept.output);

    if (answer && !diagnostic) {
      body.push(answer);
    }

    for (const notice of notices) {
      body.push(formatProblem(await nuProblem(notice, cwd, config)));
    }

    // The refusal replaces the wall of text, so the card keeps the rest and one
    // line says where. Without it the model loses the other lines nu printed.
    if (diagnostic && kept.output) {
      body.push(`the whole answer: recall ${id}`);
    }

    if (kept.problem && !diagnostic) {
      body.push(formatProblem(kept.problem));
      body.push(`the whole answer: recall ${id}`);
    }

    if (result.cancelled) {
      // `0` seconds names a person's cancel; a real clock is the only other case.
      body.push(
        formatProblem({
          kind: "timeout",
          seconds: timedOut ? (options.timeout ?? 0) : 0,
        }),
      );
    } else if (diagnostic) {
      body.push(formatProblem(await nuProblem(diagnostic, cwd, config)));
    } else if (result.exitCode !== 0) {
      const unbound = unboundIn(result.output, await scopeOf(cwd, config));

      if (unbound) {
        body.push(formatProblem(unbound));

        const near = nearLine(unbound);
        if (near) {
          body.push(near);
        }
      } else {
        body.push(formatProblem(exitProblem(result.exitCode, kept.output)));
      }
    }

    record(journal, {
      id,
      at: Date.now(),
      by: "agent",
      mode: "run",
      scope: rowScope(),
      chat: journal.chat,
      cwd,
      text: command,
      term: termOf(command),
      state: "ran",
      exit: result.exitCode,
      digest: digestOf(result.output),
      // `saveCard` wrote `<dir>/cards/<id>.txt` above, so this row can link it.
      out: kept.path ? { session, row: id } : null,
      jet: expanded?.jet.name,
      save: kept.path ?? undefined,
    });

    return reply({
      id,
      mode: "run",
      text,
      body,
      isError: result.exitCode !== 0 || result.cancelled,
      details: {
        cwd,
        exitCode: result.exitCode,
        killed: result.cancelled,
        truncated: kept.truncated,
        output: body.join("\n"),
        jet: expanded?.jet.name,
      },
    });
  } finally {
    clearTimeout(timeoutHandle);
  }
}

/**
 * The footer in `footer.ts` replaces pi's own, so it has to outlive one panel:
 * the REPL hands it its state and takes it back on close, and the rex chip
 * arrives from a call that outlives the first frame.
 */
let footerTui: { requestRender(force?: boolean): void } | undefined;
let footerRepl: ReplFacts | null = null;
let footerRex: string | null = null;

/** What the REPL put in the footer, or null while the panel is closed. */
export function footerReplFacts() {
  return footerRepl;
}

/**
 * The REPL that takes the prompt: what it has printed, and which reader the
 * next line goes to. `chat` is closed in the sense that matters — the line
 * belongs to the agent — while the output stays on screen above it.
 */
interface Bar {
  open: boolean;
  mode: PromptMode;
  lines: BarLine[];
  cwd: string;
  busy: boolean;
  rows: number;
}

const bar: Bar = {
  open: false,
  mode: "chat",
  lines: [],
  cwd: "",
  busy: false,
  rows: 6,
};

/** The panel, when the big table view is open. The bar is quiet under it. */
let panelFacts: ReplFacts | null = null;
/** Repaints the bar, set once pi builds the widget. */
let barRender: () => void = () => {};
/** The session the bar draws on, set on the first open. */
let barSession: ExtensionContext | undefined;

/** The bar's last lines, as the footer says them. */
function barFooter(): ReplFacts | null {
  // In chat mode the prompt is pi's again, so the footer says the session's own
  // numbers and not the bar's directory and keys.
  if (!bar.open || bar.mode === "chat") {
    return null;
  }

  return {
    cwd: bar.cwd,
    blocks: bar.lines.filter((line) => line.kind === "command").length,
    message: bar.busy ? "running" : "nu holds the prompt",
    keys: BAR_KEYS,
  };
}

/** One place that decides what the footer says about the REPL. */
function refreshFooter() {
  footerRepl = panelFacts ?? barFooter();
  footerTui?.requestRender();
}

/**
 * Adds a line the bar shows, and keeps the buffer from growing without end. A
 * row is one card, so its text stays whole; an answer keeps one line per line.
 */
function barLine(
  kind: BarLine["kind"],
  text: string,
  card: Omit<BarLine, "kind" | "text"> = {},
) {
  for (const line of kind === "row" ? [text] : text.split("\n")) {
    bar.lines.push({ kind, text: line, ...card });
  }

  if (bar.lines.length > 400) {
    bar.lines = bar.lines.slice(-400);
  }

  barRender();
}

/** Hands the prompt to nu, or back to the agent. The bar stays either way. */
function barMode(mode: PromptMode) {
  bar.mode = mode;
  refreshFooter();
  barRender();
}

/**
 * Runs one typed line in the shell pi-nu already uses for its tool, and puts the
 * answer in the bar. A verb is not Nushell: `:send` hands the answer to the
 * message, `:clear` drops it, `:q` gives the prompt back to pi.
 */
async function runBarLine(line: string) {
  const ctx = barSession;

  if (!ctx || bar.busy) {
    return;
  }

  const verb = verbOf(line);

  if (verb) {
    await barVerb(verb, ctx);
    return;
  }

  const stateDir = getStateDir(ctx);
  const cwdStatePath = join(stateDir, CWD_STATE_FILE);

  bar.busy = true;
  barLine("command", line);
  refreshFooter();

  try {
    const result = await executeNushellCommand(
      line,
      readSavedCwd(cwdStatePath, ctx.cwd),
      undefined,
      undefined,
      cwdStatePath,
      {
        config: configFor("repl", stateDir),
        render: "__repl_show",
        budget: bar.rows * 6,
        blocks: join(stateDir, BLOCKS_FILE),
      },
    );

    bar.cwd = readSavedCwd(cwdStatePath, ctx.cwd);

    if (result.output.trim()) {
      // The run is one row: the bar draws its text, its chain, its exit and the
      // answer's first lines. `runCall` still returns the whole answer, so the
      // transcript keeps receiving it.
      barLine("row", line, {
        scope: rowScope(),
        state: "ran",
        digest: digestOf(result.output),
        exit: result.exitCode,
      });
    } else if (result.exitCode) {
      barLine("note", `exit ${result.exitCode}`);
    }
  } catch (error) {
    barLine("note", error instanceof Error ? error.message : String(error));
  } finally {
    bar.busy = false;
    refreshFooter();
  }
}

/** The verbs, which is where attach lives: the answer becomes the message. */
async function barVerb(verb: string, ctx: ExtensionContext) {
  if (verb === "clear") {
    bar.lines = [];
    barRender();
    return;
  }

  if (verb === "panel") {
    await openNushellPanel?.(ctx);
    return;
  }

  if (verb === "send" || verb === "attach") {
    // A row's own text is the call. Its answer is the digest, and a row that
    // waits has no answer to hand over.
    const answer = bar.lines
      .flatMap((line) => {
        if (line.kind === "command") {
          return [];
        }

        if (line.kind === "row") {
          return line.digest ? [line.digest] : [];
        }

        return [line.text];
      })
      .join("\n")
      .trim();

    if (answer) {
      const draft = ctx.ui.getEditorText().trimEnd();

      ctx.ui.setEditorText(draft ? `${draft}\n\n${answer}` : answer);
    }

    barMode("chat");
    return;
  }

  if (verb === "q") {
    closeBar(ctx);
    return;
  }

  if (verb === "chat") {
    barMode("chat");
    return;
  }

  if (verb === "nu") {
    barMode("nu");
    return;
  }

  barLine("note", `no verb :${verb} — try :send, :clear, :q`);
}

/** The panel, wired in by the extension so a verb can reach it. */
let openNushellPanel: ((ctx: ExtensionContext) => Promise<void>) | undefined;

/**
 * Puts the REPL in the prompt: the bar above it, and nu as the reader of the
 * next line. Called while nu already holds the prompt, it gives the prompt back,
 * which is what `/repl` as a toggle means.
 */
function openBar(ctx: ExtensionContext) {
  if (bar.open && bar.mode === "nu") {
    closeBar(ctx);
    return;
  }

  barSession = ctx;
  bar.cwd = readSavedCwd(join(getStateDir(ctx), CWD_STATE_FILE), ctx.cwd);

  if (!bar.open) {
    bar.open = true;
    ctx.ui.setWidget(
      "pi-nu-repl",
      (tui, theme) => {
        barRender = () => tui.requestRender();
        bar.rows = Math.max(
          3,
          Math.min(10, Math.round(tui.terminal.rows * 0.2)),
        );

        return barComponent(bar, {
          accent: (text) => theme.fg("accent", text),
          dim: (text) => theme.fg("dim", text),
          border: (text) => theme.fg("border", text),
        });
      },
      { placement: "aboveEditor" },
    );
  }

  barMode("nu");
}

/** Puts the prompt back the way pi found it. The output stays in the scroll. */
function closeBar(ctx: ExtensionContext) {
  bar.open = false;
  ctx.ui.setWidget("pi-nu-repl", undefined);
  barMode("chat");
}

/** A new session starts with pi's own prompt, and an empty bar. */
export function resetBar() {
  bar.open = false;
  bar.mode = "chat";
  bar.lines = [];
  bar.busy = false;
  barSession = undefined;
  panelFacts = null;
  refreshFooter();
}

/**
 * Draws pi's footer from the session: where you are, then what the turn costs.
 *
 * The sums walk every entry, and the footer renders on every frame, so they are
 * cached on the entry count, the leaf and the model: entries are append-only, so
 * those three answer whether the numbers moved.
 */
function installFooter(pi: ExtensionAPI, ctx: ExtensionContext) {
  let cached:
    | {
        key: string;
        usage: UsageTotals;
        cacheHit: number | null;
        context: FooterFacts["context"];
      }
    | undefined;

  const factsOf = (branch: string | null): FooterFacts => {
    const entries = ctx.sessionManager.getEntries();
    const model = ctx.model?.id ?? null;
    const key = `${entries.length}:${ctx.sessionManager.getLeafId()}:${model}`;

    if (cached?.key !== key) {
      const { usage, cacheHit } = measure(entries);
      const measured = ctx.getContextUsage();

      cached = {
        key,
        usage,
        cacheHit,
        context: measured
          ? {
              percent: measured.percent,
              contextWindow: measured.contextWindow,
              tokens: measured.tokens,
            }
          : null,
      };
    }

    return {
      cwd: ctx.sessionManager.getCwd(),
      home: process.env.HOME,
      branch,
      session: ctx.sessionManager.getSessionName() ?? null,
      usage: cached.usage,
      cacheHit: cached.cacheHit,
      context: cached.context,
      model,
      thinking: ctx.thinkingLevel ?? null,
      auto: pi.getSettings()?.compaction?.enabled ?? false,
      rex: footerRex,
      // Read the mode here too, so a frame drawn before the next refresh still
      // says the session's numbers once chat holds the prompt.
      repl: bar.mode === "chat" ? panelFacts : footerRepl,
    };
  };

  ctx.ui.setFooter((tui, theme, data) => {
    footerTui = tui;

    return {
      invalidate: () => {},
      render: (width: number) =>
        footerRows(factsOf(data.getGitBranch()), width, (color, text) =>
          theme.fg(color, text),
        ),
    };
  });

  // The label is not on the first frame, so the chip lands late and repaints.
  void rexSessionLabel().then((label) => {
    if (label && label !== footerRex) {
      footerRex = label;
      footerTui?.requestRender();
    }
  });
}

export default function nuBashExtension(pi: ExtensionAPI) {
  pi.events.emit("pi-extension-settings:register", {
    name: EXTENSION_NAME,
    settings: extensionSettings,
  });

  pi.registerShortcut("ctrl+h", {
    description: "Show recent Nushell history",
    handler: async (ctx) => {
      try {
        const command = await selectHistoryCommand(ctx);
        if (!command) {
          return;
        }

        const result = await pi.exec(
          NUSHELL_COMMAND,
          getNuArgs(command, configFor("agent", getStateDir(ctx))),
          {
            cwd: ctx.cwd,
          },
        );
        const message = formatToolOutput(
          result.stdout,
          result.stderr,
          result.code,
        );

        ctx.ui.notify(
          `Executed: ${command}\n${message}`,
          result.code === 0 ? "info" : "error",
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to execute Nushell history command";
        ctx.ui.notify(message, "error");
      }
    },
  });

  const openNushellRepl = async (ctx: ExtensionContext, draftArg?: string) => {
    // One directory: `cd` in the panel moves the agent, and the other way round.
    const cwdStatePath = join(getStateDir(ctx), CWD_STATE_FILE);
    const savedCwd = readSavedCwd(cwdStatePath, ctx.cwd);
    const history = await getRecentHistoryCommands(savedCwd).catch(() => []);
    const blocksPath = join(getStateDir(ctx), BLOCKS_FILE);
    const replConfig = configFor("repl", getStateDir(ctx));
    // The rail counts blocks, and a count on every frame would read the file on
    // every frame: the watcher is the only writer.
    let blockCount = readBlocks(blocksPath).length;
    let lastStatus: ReplStatus | null = null;
    let stopWatching: () => void = () => {};
    const draft = (draftArg ?? ctx.ui.getEditorText()).trimEnd();
    const parts: Array<string> = [];

    /**
     * Puts the answer under the message the human was typing. A path becomes an
     * attachment, and a long answer becomes a file, so the agent reads it instead
     * of a wall of text. The text waits until the panel closes: pi restores the
     * editor text it saved when the panel opened, and that would erase an earlier
     * write.
     */
    /** A body that names one file becomes an attachment, as the output does. */
    const filePart = (body: string) => {
      const value = body.trim();
      const path = resolve(readSavedCwd(cwdStatePath, ctx.cwd), value);

      if (value && !value.includes("\n") && isFile(path)) {
        return `@${path}`;
      }

      return undefined;
    };

    /**
     * A block goes in front of the command, named as a heading. A block with no
     * title starts at its body.
     */
    const blockPart = (block: Block) => {
      const body = block.body.trimEnd();
      const title = block.title.trim();

      return filePart(body) ?? (title ? `### ${title}\n${body}` : body);
    };

    /**
     * Puts the answer under the message the human was typing. A path becomes an
     * attachment, and a long answer becomes a file, so the agent reads it instead
     * of a wall of text. The text waits until the panel closes: pi restores the
     * editor text it saved when the panel opened, and that would erase an earlier
     * write.
     */
    const attach = (entry: ReplEntry) => {
      const head = entry.blocks.map((block) => blockPart(block));
      const answer = entry.command
        ? `$ ${entry.command}\n${entry.output}`.trimEnd()
        : "";
      const tail = answer ? (filePart(entry.output) ?? answer) : "";
      const text = [...head, tail].filter(Boolean).join("\n\n");

      if (text.split("\n").length > MAX_PASTE_LINES) {
        const file = join(tmpdir(), `nu-repl-${Date.now()}.txt`);
        writeFileSync(file, `${text}\n`);
        parts.push(`@${file}`);
        return;
      }

      if (text) {
        parts.push(text);
      }
    };

    /**
     * The footer says what the REPL holds while it takes the editor slot, and
     * returns to the session's own numbers when the panel closes. Same two rows
     * either way, so opening the panel never moves the floor.
     */
    const shareRepl = (status: ReplStatus | null) => {
      lastStatus = status;
      panelFacts = {
        cwd: status?.cwd ?? savedCwd,
        blocks: blockCount,
        message: status?.message,
        keys: replKeys(status),
      };
      refreshFooter();
    };

    shareRepl(null);

    try {
      await ctx.ui.custom<null>((tui, theme, _keybindings, done) => {
        const rows = () => replRows(tui.terminal.rows);

        stopWatching = watchBlocks(blocksPath, () => {
          blockCount = readBlocks(blocksPath).length;
          shareRepl(lastStatus);
          tui.requestRender();
        });

        return new NuRepl({
          cwd: savedCwd,
          history: history.slice(-200),
          rows,
          theme,
          tui,
          close: () => done(null),
          blocks: () => readBlocks(blocksPath),
          onStatus: (status) => {
            shareRepl(status);
          },
          send: attach,
          run: async (command, signal) => {
            const result = await executeNushellCommand(
              command,
              readSavedCwd(cwdStatePath, ctx.cwd),
              signal,
              undefined,
              cwdStatePath,
              {
                config: replConfig,
                render: "__repl_show",
                budget: Math.max(1, rows() - 3),
                blocks: blocksPath,
              },
            );

            return {
              output: result.output,
              exitCode: result.exitCode,
              cancelled: result.cancelled,
              cwd: readSavedCwd(cwdStatePath, ctx.cwd),
            };
          },
        });
      });
    } finally {
      stopWatching();
      panelFacts = null;
      refreshFooter();
    }

    const text = draftWith(draft, parts);

    if (text) {
      ctx.ui.setEditorText(text);
    }
  };

  pi.registerShortcut("ctrl+alt+n", {
    description: "Take the prompt as a Nushell REPL",
    handler: openBar,
  });

  pi.registerCommand("repl", {
    description: "Take the prompt as a Nushell REPL",
    handler: async (_args, ctx) => {
      openBar(ctx);
    },
  });

  /** The big table view stays one verb away, for a page of output. */
  pi.registerShortcut("ctrl+alt+o", {
    description: "Open the Nushell panel",
    handler: openNushellRepl,
  });

  /**
   * A touch keyboard has no `ctrl+alt+n`, so a message can end with `/repl`.
   * The words before it stay the draft, and nothing is sent: the prompt becomes
   * nu, on the message the human was already writing.
   */
  pi.on("input", async (event, ctx): Promise<InputEventResult | undefined> => {
    const text = event.text ?? "";

    if (
      event.source !== "interactive" ||
      event.streamingBehavior ||
      event.images?.length
    ) {
      return;
    }

    const call = text.match(/(^|\s)\/repl\s*$/);

    if (call && call.index !== undefined) {
      const draft = text.slice(0, call.index).trimEnd();

      openBar(ctx);

      if (draft) {
        ctx.ui.setEditorText(draft);
      }

      return { action: "handled" };
    }

    // The prompt should have kept this line, but a route that skips the editor
    // (`/repl` in a paste, RPC input) still belongs to nu while nu holds it.
    if (bar.open && bar.mode === "nu" && text.trim()) {
      void runBarLine(text.trim());
      return { action: "handled" };
    }

    return;
  });

  pi.on("session_start", (_, ctx) => {
    resetBar();

    pruneOnce(ctx.cwd);

    withdrawBuiltinShells(pi);

    ctx.ui.setEditorComponent(
      (tui, theme, keybindings) =>
        new NuEditor(tui, theme, keybindings, {
          host: {
            mode: () => bar.mode,
            cwd: () => bar.cwd || ctx.cwd,
            onLine: (line) => void runBarLine(line),
            onEscape: () => {
              if (bar.open && bar.mode === "nu") {
                barMode("chat");
              }
            },
          },
          border: () => (text) => theme.borderColor(text),
        }),
    );

    installFooter(pi, ctx);

    // Warm the scope so the first refusal already names its neighbours.
    void Promise.resolve()
      .then(() => scopeOf(ctx.cwd, configFor("agent", getStateDir(ctx))))
      .catch(() => []);
  });

  pi.registerTool({
    name: NU_TOOL,
    label: "nushell",
    description:
      "Run one Nushell line. The answer names the line first, then its value. A call that cannot mean anything answers with `(problem kind …)`, not a stack of errors.",
    promptSnippet: "Run Nushell in the current working directory",
    promptGuidelines: [],
    parameters: Type.Object({
      command: Type.String({
        description:
          "The Nushell line. For `outline`, a path. For `describe`, a name, or empty for the whole scope.",
      }),
      mode: Type.Optional(
        Type.Union(
          [
            Type.Literal("run"),
            Type.Literal("check"),
            Type.Literal("outline"),
            Type.Literal("describe"),
          ],
          {
            description:
              "`run` executes (the default). `check` parses and reports. `outline` reads a path as rows. `describe` asks the scope about one name.",
          },
        ),
      ),
      keep: Type.Optional(
        Type.String({
          description:
            "Store this line as a jet under this name instead of running it.",
        }),
      ),
      timeout: Type.Optional(
        Type.Number({
          description:
            "Seconds before the call is aborted. Defaults to 120. A longer run needs this set.",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const stateDir = getStateDir(ctx);
      const journal = new Journal(stateDir);
      const cwdStatePath = join(stateDir, CWD_STATE_FILE);
      const cwd = readSavedCwd(cwdStatePath, ctx.cwd);
      const config = configFor("agent", stateDir);
      agentConfigPath = config;
      const mode: ToolMode = params.mode ?? "run";
      const text = (params.command ?? "").trim();
      const id = journal.nextId();

      if (params.keep) {
        return keepCall(journal, { id, name: params.keep, text, cwd });
      }

      if (mode === "outline") {
        return outlineCall(journal, { id, text, cwd });
      }

      if (mode === "describe") {
        return describeCall(journal, { id, text, cwd, config });
      }

      if (mode === "check") {
        return checkCall(journal, { id, text, cwd, dir: stateDir, config });
      }

      return runCall({
        journal,
        id,
        config,
        text,
        cwd,
        cwdStatePath,
        dir: stateDir,
        session: sessionId(ctx),
        signal,
        onUpdate,
        timeout: params.timeout ?? DEFAULT_TIMEOUT_SECONDS,
      });
    },
  });

  const nuOperations: BashOperations = {
    exec(command, cwd, options) {
      return new Promise((resolve, reject) => {
        const child = spawn(
          NUSHELL_COMMAND,
          getNuArgs(command, agentConfigPath ?? AGENT_CONFIG),
          {
            cwd,
            detached: process.platform !== "win32",
            env: options.env,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
          },
        );

        let timedOut = false;
        const timeoutHandle = options.timeout
          ? setTimeout(() => {
              timedOut = true;
              killNushellProcessTree(child.pid);
            }, options.timeout * 1000)
          : undefined;

        const abortHandler = () => {
          killNushellProcessTree(child.pid);
        };

        options.signal?.addEventListener("abort", abortHandler, { once: true });

        child.stdout?.on("data", options.onData);
        child.stderr?.on("data", options.onData);

        child.on("error", (error) => {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
          options.signal?.removeEventListener("abort", abortHandler);
          reject(error);
        });

        child.on("close", (code) => {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
          options.signal?.removeEventListener("abort", abortHandler);

          if (options.signal?.aborted) {
            reject(new Error("aborted"));
            return;
          }

          if (timedOut) {
            reject(new Error(`timeout:${options.timeout}`));
            return;
          }

          resolve({ exitCode: code ?? 1 });
        });
      });
    },
  };

  pi.on("user_bash", async (event, ctx) => {
    try {
      const journal = new Journal(getStateDir(ctx));

      journal.append({
        id: journal.nextId(),
        at: Date.now(),
        by: "person",
        mode: "run",
        scope: rowScope(),
        chat: journal.chat,
        cwd: event.cwd,
        text: event.command,
        term: termOf(event.command),
        state: "ran",
        // A person's own command is theirs to run; this side never sees its exit.
        exit: -1,
        // No card file backs this row, so there is nothing to link.
        out: null,
      });
    } catch {
      // The journal must never stop a person's command.
    }

    return {
      operations: nuOperations,
    };
  });
}
