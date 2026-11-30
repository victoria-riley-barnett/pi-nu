import type { Component, TUI } from "@earendil-works/pi-tui";

export const REPL_PROMPT = "❯ ";
export const REPL_HINT = "enter run · ↑↓ history · ^C clear · esc close";

const MIN_ROWS = 8;
const DEFAULT_ROWS = 20;

export interface ReplResult {
  output: string;
  exitCode: number;
}

export interface NuReplOptions {
  cwd: string;
  run: (command: string) => Promise<ReplResult>;
  tui: Pick<TUI, "requestRender">;
  close: () => void;
  rows?: number;
}

/** Splits a long line into pieces that fit the viewport. */
export function wrapLine(text: string, width: number): Array<string> {
  if (width < 1) {
    return [text];
  }

  if (text.length <= width) {
    return [text];
  }

  const pieces: Array<string> = [];

  for (let index = 0; index < text.length; index += width) {
    pieces.push(text.slice(index, index + width));
  }

  return pieces;
}

/**
 * A Nushell REPL drawn inside pi. Each line runs as its own `nu -c` call, so a
 * call cannot hang the view: the process ends and the output lands in the
 * transcript.
 */
export class NuRepl implements Component {
  private readonly lines: Array<string> = [];
  private readonly history: Array<string> = [];
  private readonly options: NuReplOptions;
  private input = "";
  private historyIndex = 0;
  private busy = false;
  private message = "";
  private disposed = false;

  constructor(options: NuReplOptions) {
    this.options = options;
  }

  render(width: number): readonly string[] {
    const rows = Math.max(MIN_ROWS, this.options.rows ?? DEFAULT_ROWS);
    const bodyWidth = Math.max(20, width - 1);
    const body = this.lines.flatMap((line) => wrapLine(line, bodyWidth));
    const fitted = body.slice(Math.max(0, body.length - (rows - 3)));
    const frame = [`nu · ${this.options.cwd}`, ...fitted];

    while (frame.length < rows - 2) {
      frame.push("");
    }

    frame.push(`${REPL_PROMPT}${this.input}`);
    frame.push(this.message || REPL_HINT);

    return frame.map((line) => line.slice(0, Math.max(1, width)));
  }

  handleInput(data: string): void {
    if (this.disposed) {
      return;
    }

    switch (data) {
      case "\x1b":
        this.close();
        return;
      case "\x1b[A":
        this.recall(-1);
        return;
      case "\x1b[B":
        this.recall(1);
        return;
      case "\x1b[D":
        this.input = this.input.slice(0, -1);
        return;
      case "\x1b[C":
        break;
      case "\x03":
        this.input = "";
        this.message = "";
        break;
      case "\x0c":
        this.lines.length = 0;
        break;
      case "\x7f":
      case "\b":
        this.input = this.input.slice(0, -1);
        break;
      case "\r":
      case "\n":
        void this.submit();
        return;
      default: {
        const text = Array.from(data)
          .filter((character) => {
            const code = character.codePointAt(0) ?? 0;

            return code >= 0x20 && code !== 0x7f;
          })
          .join("");

        if (text) {
          this.input += text;
        }
      }
    }

    this.renderSoon();
  }

  dispose(): void {
    this.disposed = true;
  }

  invalidate(): void {
    this.renderSoon();
  }

  private renderSoon() {
    if (!this.disposed) {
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

  private recall(step: number) {
    if (this.history.length === 0) {
      return;
    }

    this.historyIndex = Math.min(
      this.history.length,
      Math.max(0, this.historyIndex + step),
    );
    this.input = this.history[this.historyIndex] ?? "";
  }

  private async submit() {
    const command = this.input.trim();
    this.input = "";

    if (!command || this.busy) {
      this.renderSoon();
      return;
    }

    this.history.push(command);
    this.historyIndex = this.history.length;
    this.lines.push(`${REPL_PROMPT}${command}`);
    this.busy = true;
    this.message = "running…";
    this.renderSoon();

    try {
      const result = await this.options.run(command);
      const output = result.output.trimEnd();

      if (output) {
        this.lines.push(...output.split("\n"));
      }

      if (result.exitCode !== 0) {
        this.lines.push(`(exit ${result.exitCode})`);
      }
    } catch (error) {
      this.lines.push(error instanceof Error ? error.message : String(error));
    }

    this.busy = false;
    this.message = "";
    this.renderSoon();
  }
}
