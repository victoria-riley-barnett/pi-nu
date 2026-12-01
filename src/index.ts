import { spawn } from "node:child_process";
import {
  type FSWatcher,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AgentToolResult,
  InputEventResult,
} from "@earendil-works/pi-coding-agent";
import {
  type BashOperations,
  CustomEditor,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  type ExtensionContext,
  formatSize,
  truncateTail,
} from "@earendil-works/pi-coding-agent";
import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions,
} from "@earendil-works/pi-tui";
import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  getSetting,
  type SettingDefinition,
} from "@juanibiapina/pi-extension-settings";
import { Type } from "@sinclair/typebox";

import { BLOCKS_ENV, BLOCKS_FILE, type Block, readBlocks } from "./blocks";
import { checkLine, formatCheck } from "./check";
import { type CommandCompletionItem, getCommandSuggestions } from "./command";
import {
  getHistoryQuery,
  getRecentFirstHistoryItems,
  HistoryPicker,
  parseHistoryCommands,
} from "./history";
import {
  expandJet,
  Journal,
  type JournalRow,
  jetNameProblem,
  jetNames,
  type ToolMode,
} from "./journal";
import { formatOutline, outlineOf } from "./outline";
import { formatProblem, nearLine, type Problem } from "./problem";
import {
  NuRepl,
  REPL_HINT,
  type ReplEntry,
  type ReplStatus,
  shortenHome,
} from "./repl";
import {
  describeName,
  formatDescription,
  formatScope,
  nearestNames,
  type ScopeEntry,
  scopeOf,
} from "./scope";
import { termOf, wrapStatements } from "./statements";

const NUSHELL_COMMAND = "nu";
const EXTENSION_NAME = "pi-nu";
const CANCEL_HINT = "Press Escape to cancel.";
const CWD_STATE_FILE = "nu-cwd";
/** Every answer lands here as one card, so a later call can read it again. */
const CARD_FOLDER = "cards";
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

class NuEditor extends CustomEditor {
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
 * as text or NUON. It also saves PWD, since `nu -c` starts a new shell.
 */
const AGENT_CONFIG = fileURLToPath(new URL("../nu/agent.nu", import.meta.url));
/** The REPL draws tables for a person, so it reads its own config. */
const REPL_CONFIG = fileURLToPath(new URL("../nu/repl.nu", import.meta.url));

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

/** The footer's left side: the REPL's directory, state and scroll position. */
export function replFooterLeft(status: ReplStatus) {
  const parts = [`nu ${shortenHome(status.cwd)}`];

  if (status.message) {
    parts.push(status.message);
  }

  if (status.hiddenAbove > 0 || status.hiddenBelow > 0) {
    const count = (value: number) => (value > 99 ? "99+" : String(value));

    parts.push(
      [
        status.hiddenAbove > 0 ? `↑${count(status.hiddenAbove)}` : "",
        status.hiddenBelow > 0 ? `↓${count(status.hiddenBelow)}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  return parts.join(" · ");
}

/** Keeps the end of a footer label, where the directory and scroll marker live. */
export function fitFooterLeft(text: string, room: number) {
  if (visibleWidth(text) <= room) {
    return text;
  }

  if (room < 2) {
    return "";
  }

  const tail = sliceByColumn(
    text,
    Math.max(0, visibleWidth(text) - room + 1),
    room - 1,
    true,
  );

  return `…${tail}`;
}

/** The footer's right side: the key that matters now. */
export function replFooterRight(status: ReplStatus) {
  if (status.busy) {
    return "^C cancel";
  }

  return status.hiddenAbove > 0 ? `↑↓ scroll · ${REPL_HINT}` : REPL_HINT;
}

/**
 * Bash habits nu reads as something else. Each names the fix and returns the
 * line to copy: a model repeats an example and argues with prose.
 */
export interface Repair {
  hints: Array<string>;
  line: string;
}

function repairBashism(command: string) {
  return command
    .replace(/\d*>&\d+/g, "out+err>")
    .replace(/(^|[\s|;])[12]>\s*/g, "$1err> ")
    .replace(/&&/g, ";")
    .replace(/\$\(/g, "(");
}

/** The repair for a line with bash habits, or null when there is nothing to fix. */
export function repairOf(command: string): Repair | null {
  const hints: Array<string> = [];

  if (/(^|[\s|;])\d+>/.test(command)) {
    hints.push(
      "`2>` names a file in Nushell. Send stderr with `err>` and both streams with `out+err>`.",
    );
  }

  if (/(^|[^&])&&/.test(command)) {
    hints.push("Nushell joins commands with `;`, not `&&`.");
  }

  if (/\$\(/.test(command)) {
    hints.push("Nushell interpolates with `(...)`, not `$(...)`.");
  }

  if (hints.length === 0) {
    return null;
  }

  return { hints, line: repairBashism(command) };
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

/**
 * One answer, kept whole as a card beside the session. A card is the handle:
 * the call names its id, and `recall <id>` gives the bytes back on request.
 */
async function saveCard(dir: string, name: string, text: string) {
  const folder = join(dir, CARD_FOLDER);
  const path = join(folder, `${name}.txt`);

  try {
    await mkdir(folder, { recursive: true });
    await writeFile(path, text);
    return `${CARD_FOLDER}/${name}.txt`;
  } catch {
    // A card that cannot be written never costs the call its answer.
    return null;
  }
}

/**
 * A long answer shows its tail. The card keeps the whole of it, and the
 * refusal names the card, never the tree the call works in.
 */
export async function truncateBashToolOutput(
  output: string,
  options: { cwd: string; dir: string; name: string },
) {
  const card = await saveCard(options.dir, options.name, output);
  const truncation = truncateTail(output, {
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
  });

  if (!truncation.truncated) {
    return {
      output: truncation.content,
      truncated: false,
      problem: null,
      path: card,
    };
  }

  const problem: Problem = {
    kind: "truncated",
    path: card ?? `${CARD_FOLDER}/${options.name}.txt`,
    lines: `${truncation.outputLines}/${truncation.totalLines}`,
    bytes: `${formatSize(truncation.outputBytes)}/${formatSize(truncation.totalBytes)}`,
  };

  return {
    output: truncation.content,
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

/**
 * Where the state files live. `pi --no-session` reports no usable session
 * directory, so fall back to a temporary one.
 */
function getStateDir(ctx: ExtensionContext) {
  const dir = ctx.sessionManager.getSessionDir();

  // `pi --no-session` reports an empty directory, and a join from it would
  // write to the filesystem root.
  return dir && dir !== "/" ? dir : tmpdir();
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
    cwd: call.cwd,
    text: target,
    term: termOf(target),
    exit: 0,
    bytes: 0,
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

async function describeCall(
  journal: Journal,
  call: { id: number; text: string; cwd: string },
): Promise<ToolReply> {
  const target = call.text.trim();
  const entries = await scopeOf(call.cwd, AGENT_CONFIG);
  const jets = jetNames(journal.jets());

  const answer = (body: Array<string>) => {
    record(journal, {
      id: call.id,
      at: Date.now(),
      by: "agent",
      mode: "describe",
      cwd: call.cwd,
      text: target || "scope",
      term: termOf(target || "scope"),
      exit: 0,
      bytes: 0,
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

  if (entries.some((entry) => entry.name === target)) {
    const described = await describeName(target, call.cwd, AGENT_CONFIG);

    if (described) {
      body.push(formatDescription(target, described));
    }
  }

  if (body.length > 0) {
    return answer(body);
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
  call: { id: number; text: string; cwd: string; dir: string },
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
    config: AGENT_CONFIG,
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
        kind: "parse",
        line: first.line,
        message: first.message,
      }),
    );
  }

  record(journal, {
    id: call.id,
    at: Date.now(),
    by: "agent",
    mode: "check",
    cwd: call.cwd,
    text: call.text,
    term: check.term,
    exit: first ? 1 : 0,
    bytes: 0,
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
  text: string;
  cwd: string;
  cwdStatePath: string;
  dir: string;
  signal?: AbortSignal;
  onUpdate?: (update: BashToolUpdate) => void;
  timeout?: number;
}): Promise<ToolReply> {
  const { journal, id, text, cwd, dir } = options;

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
      cwd,
      text,
      term: termOf(text),
      exit: 1,
      bytes: 0,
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
  const timeoutHandle = options.timeout
    ? setTimeout(() => timeoutController.abort(), options.timeout * 1000)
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
      { cards: join(dir, CARD_FOLDER), blocks: join(dir, BLOCKS_FILE) },
    );

    const kept = await truncateBashToolOutput(result.output, {
      cwd,
      dir,
      name: String(id),
    });

    const body: Array<string> = [];

    if (expanded) {
      body.push(`jet  ${command}`);
    }

    if (kept.output) {
      body.push(kept.output);
    }

    if (kept.problem) {
      body.push(formatProblem(kept.problem));
      body.push(`the whole answer: recall ${id}`);
    }

    if (result.cancelled) {
      body.push(
        formatProblem({ kind: "timeout", seconds: options.timeout ?? 0 }),
      );
    } else if (result.exitCode !== 0) {
      const unbound = unboundIn(
        result.output,
        await scopeOf(cwd, AGENT_CONFIG),
      );

      if (unbound) {
        body.push(formatProblem(unbound));

        const near = nearLine(unbound);
        if (near) {
          body.push(near);
        }
      } else {
        body.push(formatProblem({ kind: "exit", code: result.exitCode }));
      }
    }

    record(journal, {
      id,
      at: Date.now(),
      by: "agent",
      mode: "run",
      cwd,
      text: command,
      term: termOf(command),
      exit: result.exitCode,
      bytes: Buffer.byteLength(result.output),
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

        const result = await pi.exec(NUSHELL_COMMAND, getNuArgs(command), {
          cwd: ctx.cwd,
        });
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
    let footerLeft = `nu ${shortenHome(savedCwd)}`;
    let footerRight = REPL_HINT;
    const draft = (draftArg ?? ctx.ui.getEditorText()).trimEnd();
    const parts: Array<string> = [];
    const blocksPath = join(getStateDir(ctx), BLOCKS_FILE);
    let stopWatching: () => void = () => {};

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

    // The footer names the REPL while it holds the editor slot, and returns to
    // the session line when the panel closes. The keys keep to the right, as
    // they do in pi's own footer.
    ctx.ui.setFooter((_tui, theme) => ({
      invalidate: () => {},
      render: (width: number) => {
        const right = theme.fg("dim", footerRight);
        const rightWidth = visibleWidth(right);
        const room = width - rightWidth - 2;

        if (room < 8) {
          return [truncateToWidth(right, width, "")];
        }

        const left = fitFooterLeft(theme.fg("dim", footerLeft), room);
        const gap = width - visibleWidth(left) - rightWidth;

        return [`${left}${" ".repeat(Math.max(0, gap))}${right}`];
      },
    }));

    try {
      await ctx.ui.custom<null>((tui, theme, _keybindings, done) => {
        const rows = () => replRows(tui.terminal.rows);

        stopWatching = watchBlocks(blocksPath, () => tui.requestRender());

        return new NuRepl({
          cwd: savedCwd,
          history: history.slice(-200),
          rows,
          theme,
          tui,
          close: () => done(null),
          blocks: () => readBlocks(blocksPath),
          onStatus: (status) => {
            const left = replFooterLeft(status);
            const right = replFooterRight(status);

            if (left !== footerLeft || right !== footerRight) {
              footerLeft = left;
              footerRight = right;
              tui.requestRender();
            }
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
                config: REPL_CONFIG,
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
      ctx.ui.setFooter(undefined);
    }

    const text = draftWith(draft, parts);

    if (text) {
      ctx.ui.setEditorText(text);
    }
  };

  pi.registerShortcut("ctrl+alt+n", {
    description: "Open a Nushell REPL",
    handler: openNushellRepl,
  });

  pi.registerCommand("repl", {
    description: "Open a Nushell REPL",
    handler: async (args, ctx) => {
      await openNushellRepl(ctx, args.trim() || undefined);
    },
  });

  /**
   * A touch keyboard has no `ctrl+alt+n`, so a message can end with `/repl`.
   * The words before it stay the draft, and nothing is sent: the panel opens on
   * the message the human was already writing.
   */
  pi.on("input", async (event, ctx): Promise<InputEventResult | undefined> => {
    const text = event.text ?? "";
    const call = text.match(/(^|\s)\/repl\s*$/);

    if (
      !call ||
      call.index === undefined ||
      event.source !== "interactive" ||
      event.streamingBehavior ||
      event.images?.length
    ) {
      return;
    }

    await openNushellRepl(ctx, text.slice(0, call.index).trimEnd());

    return { action: "handled" };
  });

  pi.on("session_start", (_, ctx) => {
    ctx.ui.setEditorComponent(
      (tui, theme, keybindings) => new NuEditor(tui, theme, keybindings),
    );

    // Warm the scope so the first refusal already names its neighbours.
    void scopeOf(ctx.cwd, AGENT_CONFIG).catch(() => []);
  });

  pi.registerTool({
    name: "bash",
    label: "nushell",
    description:
      "Run one Nushell line. The answer names the line first, then its value. A call that cannot mean anything answers with `(problem kind …)`, not a stack of errors.",
    promptSnippet: "Run Nushell in the current working directory",
    promptGuidelines: [
      "One line of Nushell. Chain with `;`, not `&&`. Send stderr with `err>`, both streams with `out+err>`.",
      '`mode: "check"` says what a line means and runs nothing. Read it before a call that writes.',
      '`mode: "outline"` reads a path as rows. `mode: "describe"` answers one name, or the whole scope when it is empty.',
      "Prefer structured data: `lines`, `from json`, `to nuon`, `where`, `select` over awk, sed and cut.",
      'Keep a line you will repeat with `keep: "name"`, then call it by that name. The answer shows what it expanded to.',
    ],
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
            "Optional timeout in seconds before the command is aborted",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const stateDir = getStateDir(ctx);
      const journal = new Journal(stateDir);
      const cwdStatePath = join(stateDir, CWD_STATE_FILE);
      const cwd = readSavedCwd(cwdStatePath, ctx.cwd);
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
        return describeCall(journal, { id, text, cwd });
      }

      if (mode === "check") {
        return checkCall(journal, { id, text, cwd, dir: stateDir });
      }

      return runCall({
        journal,
        id,
        text,
        cwd,
        cwdStatePath,
        dir: stateDir,
        signal,
        onUpdate,
        timeout: params.timeout,
      });
    },
  });

  const nuOperations: BashOperations = {
    exec(command, cwd, options) {
      return new Promise((resolve, reject) => {
        const child = spawn(NUSHELL_COMMAND, getNuArgs(command), {
          cwd,
          detached: process.platform !== "win32",
          env: options.env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });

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
        cwd: event.cwd,
        text: event.command,
        term: termOf(event.command),
        // A person's own command is theirs to run; this side never sees its exit.
        exit: -1,
        bytes: 0,
      });
    } catch {
      // The journal must never stop a person's command.
    }

    return {
      operations: nuOperations,
    };
  });
}
