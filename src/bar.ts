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
  visibleWidth,
} from "@earendil-works/pi-tui";

/** The theme and keybindings pi hands an editor, taken from the class itself. */
type EditorTheme = ConstructorParameters<typeof CustomEditor>[1];
type EditorKeys = ConstructorParameters<typeof CustomEditor>[2];

/** Which reader the prompt is talking to. */
export type PromptMode = "nu" | "chat";

/** A line the bar shows: something run, something returned, something said. */
export interface BarLine {
  kind: "command" | "output" | "note";
  text: string;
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
export const BAR_KEYS = "enter run · :send · :clear · esc chat";

/**
 * The top border, which carries the mode: `─ nu ~/dir ───…` while a line runs in
 * nu, `─ chat ───…` while it goes to the agent. Same box, different reader, so
 * the eye learns one place to look.
 */
export function promptBorder(
  width: number,
  mode: PromptMode,
  cwd: string,
  border: (text: string) => string,
): string {
  if (width < 4) {
    return border("─".repeat(Math.max(0, width)));
  }

  const label = mode === "nu" ? ` nu ${cwd} ` : " chat ";
  const head = `${border("─")}${label}`;
  const headWidth = visibleWidth(head);
  const tail = border("─".repeat(Math.max(0, width - headWidth)));

  return truncateToWidth(`${head}${tail}`, width, "");
}

/**
 * The verbs a line can be, or null when the line is Nushell. A leading `:` is
 * the tell, so a nu command that starts with a colon is still a command.
 */
export function verbOf(line: string): string | null {
  const match = line.trim().match(/^:([a-z]+)$/i);

  return match ? match[1].toLowerCase() : null;
}

/** The bar: the last rows the REPL printed, then the verbs. */
export function barRows(
  lines: readonly BarLine[],
  width: number,
  rows: number,
  paint: PromptPaint,
): string[] {
  const shown = lines.slice(-Math.max(1, rows));

  const painted = shown.map((line) => {
    if (line.kind === "command") {
      return truncateToWidth(`${paint.accent("❯ ")}${line.text}`, width, "…");
    }

    if (line.kind === "note") {
      return truncateToWidth(paint.dim(line.text), width, "…");
    }

    return truncateToWidth(line.text, width, "…");
  });

  const head = paint.border("─".repeat(Math.max(0, width)));
  const keys = truncateToWidth(paint.dim(BAR_KEYS), width, "…");

  return [head, ...painted, keys];
}

/** The bar as pi draws it: rows above the prompt, repainted on every frame. */
export function barComponent(
  state: { lines: readonly BarLine[]; rows: number },
  paint: PromptPaint,
): Component {
  return {
    invalidate: () => {},
    render: (width: number) => barRows(state.lines, width, state.rows, paint),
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

  /** The border names the reader, so the box never lies about where a line goes. */
  protected override renderTopBorder(
    width: number,
    hiddenLineCount: number,
  ): string {
    if (hiddenLineCount > 0) {
      return super.renderTopBorder(width, hiddenLineCount);
    }

    return promptBorder(
      width,
      this.deps.host.mode(),
      this.deps.host.cwd(),
      this.deps.border(),
    );
  }
}
