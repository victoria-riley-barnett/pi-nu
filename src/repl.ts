import { homedir } from "node:os";

import {
  type Component,
  CURSOR_MARKER,
  decodeKittyPrintable,
  matchesKey,
  replaceControlCharacters,
  stripTerminalSequences,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

import { renderBlocks } from "./block-render";
import type { Block } from "./blocks";

export const REPL_PROMPT = "❯ ";
export const REPL_HINT = "enter run · :send · :q";

/** A row that continues a command or an output line that wrapped. */
const CONTINUATION = "  ";
const OUTPUT_INDENT = "  ";
const MIN_ROWS = 3;
const DEFAULT_ROWS = 12;
const MAX_INPUT_ROWS = 5;
/** A REPL session stays bounded, so a flood of output cannot fill memory. */
const MAX_TRANSCRIPT_LINES = 2000;
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

export interface ReplResult {
  output: string;
  exitCode: number;
  /** Where the command left the shell, when the backend reports it. */
  cwd?: string;
  cancelled?: boolean;
}

/** What the footer shows while the REPL holds the editor. */
export interface ReplStatus {
  cwd: string;
  hiddenAbove: number;
  hiddenBelow: number;
  busy: boolean;
  message: string;
}

/** One command, its output, and the blocks above it, ready for the agent. */
export interface ReplEntry {
  command: string;
  output: string;
  /** The blocks the panel draws, in draw order, when the entry leaves. */
  blocks: readonly Block[];
}

/** The colours the REPL asks for. A plain object keeps the unit tests free of pi. */
export interface ReplTheme {
  fg?: (color: "accent" | "dim" | "error", text: string) => string;
}

export interface NuReplOptions {
  cwd: string;
  run: (command: string, signal: AbortSignal) => Promise<ReplResult>;
  tui: Pick<TUI, "requestRender">;
  close: () => void;
  /** Hands the last command to the agent. The REPL closes after the call. */
  send?: (entry: ReplEntry) => void;
  /** Reports what the footer should say, so the panel needs no hint row. */
  onStatus?: (status: ReplStatus) => void;
  /** The panel height in rows, or a function that follows a terminal resize. */
  rows?: number | (() => number);
  history?: readonly string[];
  theme?: ReplTheme;
  /** The blocks to draw above the transcript. Read on each render. */
  blocks?: () => readonly Block[];
}

/**
 * Splits a long line into pieces that fit the viewport, counted in terminal
 * columns. Wide characters and escape sequences keep their true width.
 */
export function wrapLine(text: string, width: number): Array<string> {
  if (width < 1) {
    return [text];
  }

  if (visibleWidth(text) <= width) {
    return [text];
  }

  return wrapTextWithAnsi(text, width);
}

/** Turns process output into display lines: no escapes, no bare carriage returns. */
export function toDisplayLines(output: string): Array<string> {
  return stripTerminalSequences(output)
    .split(/\r\n|\r|\n/)
    .map((line) =>
      replaceControlCharacters(line).replaceAll("\t", "  ").trimEnd(),
    );
}

/** Shortens the home directory so the header stays readable. */
export function shortenHome(path: string) {
  const home = homedir();

  if (home.length > 1 && path.startsWith(home)) {
    return `~${path.slice(home.length)}`;
  }

  return path;
}

/**
 * A Nushell REPL drawn inside pi. Each line runs as its own `nu -c` call, so a
 * call cannot hang the view: the process ends and the output lands in the
 * transcript. The panel keeps a bounded height: older output stays available
 * through the scroll keys, and the transcript behind it stays in view.
 */
export class NuRepl implements Component {
  private readonly lines: Array<string> = [];
  private readonly history: Array<string>;
  private readonly options: NuReplOptions;
  private input = "";
  private cwd: string;
  private historyIndex = 0;
  private draft = "";
  private busy = false;
  private message = "";
  private paste: string | undefined;
  private disposed = false;
  private scroll = 0;
  private bodyRows = 1;
  private maxScroll = 0;
  private columns = 80;
  private dropped = 0;
  private last?: Pick<ReplEntry, "command" | "output">;
  private running?: AbortController;
  private blocks: Array<string> = [];

  constructor(options: NuReplOptions) {
    this.options = options;
    this.cwd = options.cwd;
    this.history = [...(options.history ?? [])];
    this.historyIndex = this.history.length;
  }

  render(width: number): readonly string[] {
    const columns = Math.max(1, Math.floor(width));

    try {
      return this.buildFrame(columns);
    } catch {
      return [this.fit(`nu · ${shortenHome(this.cwd)}`, columns)];
    }
  }

  handleInput(data: string): void {
    if (this.disposed) {
      return;
    }

    if (this.paste !== undefined) {
      const end = data.indexOf(PASTE_END);

      if (end === -1) {
        this.paste += data;
        return;
      }

      this.appendText(this.paste + data.slice(0, end));
      this.paste = undefined;
      this.afterInput(data.slice(end + PASTE_END.length));
      return;
    }

    const start = data.indexOf(PASTE_START);

    if (start !== -1) {
      this.appendText(data.slice(0, start));
      this.paste = "";
      this.handleInput(data.slice(start + PASTE_START.length));
      return;
    }

    if (matchesKey(data, "escape")) {
      // The panel closes either way, so stop the process it would leave behind.
      this.running?.abort();
      this.close();
      return;
    }

    if (matchesKey(data, "up")) {
      this.scrollBy(1);
    } else if (matchesKey(data, "down")) {
      this.scrollBy(-1);
    } else if (matchesKey(data, "pageUp")) {
      this.scrollBy(this.bodyRows - 1);
    } else if (matchesKey(data, "pageDown")) {
      this.scrollBy(1 - this.bodyRows);
    } else if (matchesKey(data, "ctrl+p")) {
      this.recall(-1);
    } else if (matchesKey(data, "ctrl+n")) {
      this.recall(1);
    } else if (matchesKey(data, "enter")) {
      void this.submit();
      return;
    } else if (matchesKey(data, "ctrl+j")) {
      this.appendRaw("\n");
    } else if (matchesKey(data, "backspace")) {
      this.input = dropLastGrapheme(this.input);
    } else if (matchesKey(data, "left")) {
      this.input = dropLastGrapheme(this.input);
    } else if (matchesKey(data, "ctrl+c")) {
      if (this.busy) {
        this.cancel("cancelled");
        return;
      }

      this.input = "";
      this.message = "";
      this.scroll = 0;
    } else if (matchesKey(data, "ctrl+l")) {
      this.lines.length = 0;
      this.dropped = 0;
      this.scroll = 0;
    } else if (matchesKey(data, "ctrl+s")) {
      this.send();
      return;
    } else if (matchesKey(data, "ctrl+d")) {
      if (!this.input) {
        this.close();
        return;
      }
    } else if (matchesKey(data, "ctrl+u")) {
      this.input = "";
    } else {
      const printable = decodeKittyPrintable(data);
      const typed = printable ?? (data.startsWith("\x1b") ? undefined : data);

      // While the view is scrolled up, a pager key moves it. A typed letter
      // that is not j or k returns to the prompt.
      if (this.scroll > 0 && (typed === "j" || typed === "k")) {
        this.scrollBy(typed === "k" ? 1 : -1);
      } else if (typed !== undefined) {
        this.appendText(typed);
      }
    }

    this.afterInput("");
  }

  /** The wheel scrolls the panel in fullscreen pi, where pi sends wheel events. */
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "wheel" || !event.wheelDelta) {
      return undefined;
    }

    this.scrollBy(-event.wheelDelta);

    return { handled: true };
  }

  dispose(): void {
    this.disposed = true;
    this.running?.abort();
  }

  invalidate(): void {
    this.renderSoon();
  }

  private buildFrame(width: number): Array<string> {
    this.columns = width;
    const limit = this.limit();
    const inputRows = this.renderInput(width);
    const bodyRows = Math.max(1, limit - 2 - inputRows.length);

    this.refreshBlocks(width);

    const body = this.bodyFor(width);

    this.bodyRows = bodyRows;
    this.maxScroll = Math.max(0, body.length - bodyRows);
    this.scroll = Math.min(Math.max(0, this.scroll), this.maxScroll);

    const end = Math.max(0, body.length - this.scroll);
    const start = Math.max(0, end - bodyRows);
    const rule = this.paint("dim", "─".repeat(width));
    const frame = [rule];

    for (const line of body.slice(start, end)) {
      frame.push(this.fit(line, width));
    }

    frame.push(...inputRows, rule);
    // The frame already holds the body, so the footer costs no second pass.
    this.publishStatus(body.length);

    return frame;
  }

  /**
   * The blocks in force, read where they sit. A throw or a bad file costs the
   * blocks, never the frame and never a send.
   */
  private currentBlocks(): readonly Block[] {
    try {
      return this.options.blocks?.() ?? [];
    } catch {
      return [];
    }
  }

  /** Reads the blocks once per frame, so the panel follows the file. */
  private refreshBlocks(width: number): void {
    this.blocks = renderBlocks(this.currentBlocks(), width, (tone, text) =>
      this.paint(tone, text),
    );
  }

  /**
   * The rows the panel scrolls: the blocks, one rule, then the transcript. The
   * rule appears only when both parts have a row.
   */
  private bodyFor(width: number): Array<string> {
    const transcript = [
      ...(this.dropped > 0
        ? [this.paint("dim", `… ${this.dropped} earlier lines dropped`)]
        : []),
      ...this.lines.flatMap((line) => this.wrapOutput(line, width)),
    ];

    if (this.blocks.length === 0 || transcript.length === 0) {
      return [...this.blocks, ...transcript];
    }

    return [
      ...this.blocks,
      this.paint("dim", "─".repeat(width)),
      ...transcript,
    ];
  }

  /** Marks the rows of an output line that wrapped, so a wrap reads as one line. */
  private wrapOutput(line: string, width: number) {
    if (visibleWidth(line) <= width) {
      return [line];
    }

    const room = Math.max(1, width - OUTPUT_INDENT.length);

    return wrapLine(line, room).map((piece, index) =>
      index === 0 ? piece : `${OUTPUT_INDENT}${piece}`,
    );
  }

  /**
   * Tells the footer what the panel holds, so the panel needs no hint row. A
   * caller that just built the body passes its length, so the row that names
   * `:send` never measures the whole transcript again.
   */
  private publishStatus(total = this.bodyFor(this.columns).length) {
    const maxScroll = Math.max(0, total - this.bodyRows);
    const scroll = Math.min(Math.max(0, this.scroll), maxScroll);

    this.options.onStatus?.({
      cwd: this.cwd,
      hiddenAbove: Math.max(0, total - scroll - this.bodyRows),
      hiddenBelow: scroll,
      busy: this.busy,
      message: this.message,
    });
  }

  /** Reads the height on every render, so a resized terminal gets a new panel. */
  private limit() {
    const rows = this.options.rows;
    const value = typeof rows === "function" ? rows() : rows;

    return Math.max(MIN_ROWS, value ?? DEFAULT_ROWS);
  }

  /** The prompt, plus one row per wrapped line of a multi-line command. */
  private renderInput(width: number): Array<string> {
    const room = Math.max(1, width - visibleWidth(REPL_PROMPT));
    const rows: Array<string> = [];

    this.input.split("\n").forEach((line, lineIndex) => {
      wrapLine(line, room).forEach((piece, pieceIndex) => {
        const first = lineIndex === 0 && pieceIndex === 0;
        rows.push(
          `${first ? this.paint("accent", REPL_PROMPT) : CONTINUATION}${piece}`,
        );
      });
    });

    const hidden = Math.max(0, rows.length - MAX_INPUT_ROWS);
    const visible = hidden > 0 ? rows.slice(-MAX_INPUT_ROWS) : rows;

    if (hidden > 0) {
      visible[0] = this.paint("dim", `… ${hidden} more`);
    }

    visible[visible.length - 1] += CURSOR_MARKER;

    return visible.map((row) => this.fit(row, width));
  }

  private paint(color: "accent" | "dim" | "error", text: string) {
    return this.options.theme?.fg?.(color, text) ?? text;
  }

  private fit(line: string, width: number): string {
    return truncateToWidth(line, width, "", true);
  }

  private appendRaw(text: string): void {
    this.input += text;
  }

  private appendText(text: string): void {
    // A pasted script keeps its line breaks: the whole buffer runs as one call.
    const clean = Array.from(
      stripTerminalSequences(text)
        .replaceAll("\r\n", "\n")
        .replaceAll("\r", "\n"),
    )
      .map((character) => (character === "\t" ? "  " : character))
      .filter((character) => {
        const code = character.codePointAt(0) ?? 0;

        return character === "\n" || (code >= 0x20 && code !== 0x7f);
      })
      .join("");

    this.appendRaw(clean);
  }

  private afterInput(rest: string) {
    if (rest) {
      this.handleInput(rest);
      return;
    }

    this.renderSoon();
  }

  private renderSoon() {
    if (!this.disposed) {
      this.publishStatus();
      this.options.tui.requestRender();
    }
  }

  private close() {
    if (this.disposed) {
      return;
    }

    this.dispose();
    this.options.close();
  }

  private scrollBy(step: number) {
    const body = this.bodyFor(this.columns);
    const maxScroll = Math.max(0, body.length - this.bodyRows);
    const next = Math.min(
      maxScroll,
      Math.max(0, this.scroll + Math.trunc(step)),
    );

    if (next !== this.scroll) {
      this.scroll = next;
      this.renderSoon();
    }
  }

  /** ↑ recalls; the line typed before the first ↑ comes back on the way down. */
  private recall(step: number) {
    if (this.history.length === 0) {
      return;
    }

    const atEnd = this.historyIndex >= this.history.length;

    if (atEnd && step < 0) {
      this.draft = this.input;
    }

    const next = Math.min(
      this.history.length,
      Math.max(0, this.historyIndex + step),
    );

    if (next === this.historyIndex) {
      return;
    }

    this.historyIndex = next;
    this.input = next === this.history.length ? this.draft : this.history[next];
  }

  /** Runs the line, or stops the line that still runs. */
  private async submit() {
    const command = this.input.trim();

    if (!command) {
      this.renderSoon();
      return;
    }

    if (command.startsWith(":")) {
      this.verb(command.slice(1).trim());
      return;
    }

    if (this.busy) {
      this.message = "still running · ^C cancels";
      this.renderSoon();
      return;
    }

    this.input = "";
    this.message = "running…";
    this.scroll = 0;
    this.history.push(command);
    this.historyIndex = this.history.length;
    this.draft = "";
    this.lines.push(
      ...command
        .split("\n")
        .map(
          (line, index) => `${index === 0 ? REPL_PROMPT : CONTINUATION}${line}`,
        ),
    );
    this.busy = true;

    const controller = new AbortController();
    this.running = controller;
    this.renderSoon();

    try {
      const result = await this.options.run(command, controller.signal);
      const output = toDisplayLines(result.output).join("\n").trimEnd();

      if (output) {
        this.lines.push(...output.split("\n"));
      }

      if (result.cancelled) {
        this.lines.push(this.paint("error", "^C cancelled"));
      } else if (result.exitCode !== 0) {
        this.lines.push(this.paint("error", `(exit ${result.exitCode})`));
      }

      if (result.cwd) {
        this.cwd = result.cwd;
      }

      this.last = { command, output };
    } catch (error) {
      this.lines.push(
        this.paint(
          "error",
          toDisplayLines(
            error instanceof Error ? error.message : String(error),
          ).join("\n"),
        ),
      );
    }

    this.running = undefined;
    this.busy = false;
    this.message = "";
    this.trimTranscript();
    this.renderSoon();
  }

  /** Keeps the newest output and counts what it dropped. */
  private trimTranscript() {
    const overflow = this.lines.length - MAX_TRANSCRIPT_LINES;

    if (overflow > 0) {
      this.lines.splice(0, overflow);
      this.dropped += overflow;
    }
  }

  /** Stops the process behind the running line and records why. */
  private cancel(message: string) {
    if (!this.running) {
      return;
    }

    this.running.abort();
    this.message = message;
    this.renderSoon();
  }

  /**
   * A verb is typed, not a key: a touch keyboard has no `^S` and no escape.
   * `:send` hands the blocks and the last answer to the agent, `:q` leaves.
   */
  private verb(name: string) {
    this.input = "";

    if (name === "send") {
      this.send();
      return;
    }

    if (name === "q" || name === "quit" || name === "close") {
      this.close();
      return;
    }

    this.message = `no verb :${name} · :send · :q`;
    this.renderSoon();
  }

  /**
   * Hands the blocks the panel draws, the last command, and its output to the
   * agent, then leaves the slot. The blocks come from the callback at this
   * moment, never from the copy the last frame drew.
   */
  private send() {
    const last = this.last;
    const blocks = this.currentBlocks();

    if (!last && blocks.length === 0) {
      this.message = "nothing to send yet";
      this.renderSoon();
      return;
    }

    this.options.send?.({
      command: last?.command ?? "",
      output: last?.output ?? "",
      blocks,
    });
    this.close();
  }
}

function dropLastGrapheme(text: string): string {
  const characters = Array.from(text);

  characters.pop();

  return characters.join("");
}
