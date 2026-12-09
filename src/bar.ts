/**
 * The REPL that takes the prompt.
 *
 * A panel you open and close is a detour: you look at your output, you leave,
 * you come back. So the prompt itself speaks Nushell. Enter runs the line where
 * it stands; `esc` hands the same box back to the agent; `ctrl+alt+n` returns it
 * to nu. The output stays above the box, in the rows you were reading anyway.
 *
 * The verbs stay in the line, not on a menu, so a keyboard can reach them:
 * `:send` attaches what the REPL printed to the message, `:clear` drops it,
 * `:q` puts the prompt back the way pi found it.
 */
import { CustomEditor } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type TUI,
  truncateToWidth,
} from "@earendil-works/pi-tui";

import type { RowState } from "./journal";

/** The theme and keybindings pi hands an editor, taken from the class itself. */
type EditorTheme = ConstructorParameters<typeof CustomEditor>[1];
type EditorKeys = ConstructorParameters<typeof CustomEditor>[2];

/** Which reader the prompt is talking to. */
export type PromptMode = "nu" | "chat";

/**
 * A line the bar shows: something run, something returned, something said, or a
 * journal row drawn as its card.
 */
export interface BarLine {
  kind: "command" | "output" | "note" | "row";
  text: string;
  /** A row's chain of frames, outermost first, drawn dimmed after the text. */
  scope?: Array<string>;
  /** A row ran, or waits on a name no frame binds. */
  state?: RowState;
  /** A row's answer, first lines only, one bar line each. */
  digest?: string;
  /** The exit a row reports when it ran. */
  exit?: number;
  /** The unbound head a row waits on. */
  waits?: string;
}

/** What the editor asks the extension, and the extension asks back. */
export interface PromptHost {
  mode(): PromptMode;
  cwd(): string;
  /** A line the human pressed enter on, already trimmed. */
  onLine(line: string): void;
  /** `esc`: the prompt goes back to the agent. */
  onEscape(): void;
}

/** What the prompt prints, and where it runs. */
export interface PromptPaint {
  accent(text: string): string;
  dim(text: string): string;
  border(text: string): string;
}

/** The verbs, as the bar's last row. */
export const BAR_KEYS = "enter run · :send · :clear · esc agent";

/**
 * The top border, a plain rule. The box carries no name: a line is nu where it
 * stands, and `esc` makes the next line a message.
 */
export function promptBorder(
  width: number,
  border: (text: string) => string,
): string {
  return border("─".repeat(Math.max(0, width)));
}

/**
 * The verbs a line can be, or null when the line is Nushell. A leading `:` is
 * the tell, so a nu command that starts with a colon is still a command.
 */
export function verbOf(line: string): string | null {
  const match = line.trim().match(/^:([a-z]+)$/i);

  return match ? match[1].toLowerCase() : null;
}

/** A row as a card body: the call and its scope, what became of it, the answer. */
function rowLines(line: BarLine, width: number, paint: PromptPaint): string[] {
  const scope = line.scope?.length ? ` · ${line.scope.join(" · ")}` : "";
  const head = `${paint.accent("❯ ")}${line.text}${paint.dim(scope)}`;
  const state =
    line.state === "waits"
      ? `waits · ${line.waits ?? ""}`
      : `ran · exit ${line.exit ?? 0}`;
  const digest = (line.digest ?? "").split("\n").filter((text) => text.trim());

  return [
    truncateToWidth(head, width, "…"),
    truncateToWidth(paint.dim(state), width, "…"),
    ...digest.map((text) => truncateToWidth(text, width, "…")),
  ];
}

/** The bar lines one entry takes: one for most, a card body for a row. */
function linesOf(line: BarLine, width: number, paint: PromptPaint): string[] {
  if (line.kind === "command") {
    return [truncateToWidth(`${paint.accent("❯ ")}${line.text}`, width, "…")];
  }

  if (line.kind === "note") {
    return [truncateToWidth(paint.dim(line.text), width, "…")];
  }

  if (line.kind === "output") {
    return [truncateToWidth(line.text, width, "…")];
  }

  return rowLines(line, width, paint);
}

/**
 * What the bar draws, read on every frame: the lines it holds, the room it has,
 * and the reader that owns the prompt. The mode is a field of the state, so a
 * frame follows `esc` and `ctrl+alt+n` instead of the last nu line.
 */
export interface BarFrame {
  lines: readonly BarLine[];
  rows: number;
  mode: PromptMode;
}

/**
 * The bar: the last lines the REPL printed, then the verbs. A row takes several
 * lines, so the budget counts lines and not entries: the newest line stays, and
 * the oldest is the one that goes.
 *
 * In chat mode the agent holds the prompt, so the bar draws no rows at all: no
 * rule, no cards, no verbs. Pi's own editor rows take that space back.
 */
export function barRows(
  frame: BarFrame,
  width: number,
  paint: PromptPaint,
): string[] {
  if (frame.mode === "chat") {
    return [];
  }

  const { lines } = frame;
  const budget = Math.max(1, frame.rows);
  const painted: string[] = [];

  for (
    let index = lines.length - 1;
    index >= 0 && painted.length < budget;
    index -= 1
  ) {
    const line = lines[index];

    if (!line) {
      continue;
    }

    const room = budget - painted.length;
    painted.unshift(...linesOf(line, width, paint).slice(-room));
  }

  const head = paint.border("─".repeat(Math.max(0, width)));
  const keys = truncateToWidth(paint.dim(BAR_KEYS), width, "…");

  return [head, ...painted, keys];
}

/**
 * The bar as pi draws it: rows above the prompt, repainted on every frame. The
 * frame is read off `state` at render time, so the render path follows the mode
 * the host holds now, not the one it held when pi built the widget.
 */
export function barComponent(state: BarFrame, paint: PromptPaint): Component {
  return {
    invalidate: () => {},
    render: (width: number) => barRows(state, width, paint),
  };
}

/** Two functions for the classes below: how to paint, and where to run. */
export interface PromptDeps {
  host: PromptHost;
  /** How the prompt paints its border. The editor theme offers one color. */
  border(): (text: string) => string;
}

/**
 * pi's editor, made bilingual. In nu mode it keeps the line for the extension;
 * in chat mode it does exactly what pi's own editor does.
 */
export class NuPrompt extends CustomEditor {
  private readonly deps: PromptDeps;
  private readonly keys: EditorKeys;

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: EditorKeys,
    deps: PromptDeps,
  ) {
    super(tui, theme, keybindings);
    this.deps = deps;
    this.keys = keybindings;
  }

  /** Esc is ours while nu holds the prompt, and pi's again once chat has it. */
  override handleInput(data: string): void {
    const { host } = this.deps;

    if (host.mode() === "nu" && !this.isShowingAutocomplete()) {
      if (this.keys.matches(data, "app.interrupt")) {
        host.onEscape();
        return;
      }
    }

    if (host.mode() === "nu" && this.keys.matches(data, "tui.input.submit")) {
      // A suggestion is accepted first, or turn a word into a command.
      if (this.confirmAutocomplete() === "applied") {
        return;
      }

      const line = this.getText().trim();

      if (!line) {
        return;
      }

      this.setText("");
      host.onLine(line);
      return;
    }

    super.handleInput(data);
  }

  /** The border is a rule over the box; the footer names the directory. */
  protected override renderTopBorder(
    width: number,
    hiddenLineCount: number,
  ): string {
    if (hiddenLineCount > 0) {
      return super.renderTopBorder(width, hiddenLineCount);
    }

    return promptBorder(width, this.deps.border());
  }
}
