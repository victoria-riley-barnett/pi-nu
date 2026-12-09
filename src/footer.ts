/**
 * The footer, drawn in pi's shape and read as a rail.
 *
 * pi spends two rows: where you are, then what the turn costs. That skeleton is
 * right. What it prints inside the second row is not: `R9.5M CH99.7% 13.1%/1.0M`
 * makes a person decode three abbreviations every frame.
 *
 * So this keeps the two rows and the right-aligned model, and changes only the
 * words: a dim label, a bright value, and no letter that stands for a word.
 * Numbers drop from the left when the pane is narrow — cost,
 * then cache, then tokens. The context never drops: it is the number that ends
 * a turn.
 *
 * The REPL borrows the same two rows, so opening the panel never moves the
 * floor. Its own state (the directory, the block count) rides row one, and its
 * keys take the place of the model on row two.
 */
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

/** The colors this footer uses. A subset of pi's theme tokens. */
export type FooterColor =
  | "accent"
  | "borderMuted"
  | "dim"
  | "error"
  | "muted"
  | "success"
  | "text"
  | "warning";

/** Paints text, as `theme.fg` does. */
export type Paint = (color: FooterColor, text: string) => string;

/** Totals over every entry of the session, as the built-in footer sums them. */
export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

/** The part of a `Usage` this footer reads. */
export interface UsageLike {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: { total?: number };
}

/** The part of a session entry this footer reads. */
export interface FootEntry {
  type: string;
  usage?: UsageLike;
  message?: { role?: string; usage?: UsageLike };
}

/** What the REPL panel puts in the footer while it holds the editor slot. */
export interface ReplFacts {
  cwd: string;
  blocks: number;
  message?: string;
  keys: string;
}

/** Everything the footer draws. Every field is optional but the directory. */
export interface FooterFacts {
  cwd: string;
  /** Where `~` points. Without it, the directory prints whole. */
  home?: string;
  branch?: string | null;
  session?: string | null;
  usage?: UsageTotals | null;
  /** Share of the last prompt that came from cache, as a percent. */
  cacheHit?: number | null;
  context?: {
    percent: number | null;
    contextWindow: number;
    /** Tokens the last call carried. Derived from the percent when absent. */
    tokens?: number | null;
  } | null;
  model?: string | null;
  thinking?: string | null;
  routed?: string | null;
  /** Auto-compaction is on. */
  auto?: boolean;
  /** The label of the rex session this pane belongs to. */
  rex?: string | null;
  repl?: ReplFacts | null;
}

/** One number in the rail, and how much it matters when width runs out. */
interface Chip {
  /** The chip with its word: `cache 99.7%`. */
  full: string;
  /** The value alone: `99.7%`. Its color and its shape carry the word. */
  tight: string;
  /** Larger survives longer. Tokens go first, the context last. */
  weight: number;
}

/**
 * Sums the entries once, as the built-in footer does: usage entries, each
 * assistant message, each tool result that reports usage, and each summary.
 *
 * The cache hit is the latest assistant message only. A session total would
 * answer a different question: how well the last prompt reused its prefix.
 */
export function measure(entries: readonly FootEntry[]) {
  const usage: UsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
  };
  let cacheHit: number | null = null;

  const add = (value: UsageLike | undefined) => {
    if (!value) {
      return;
    }

    usage.input += value.input ?? 0;
    usage.output += value.output ?? 0;
    usage.cacheRead += value.cacheRead ?? 0;
    usage.cacheWrite += value.cacheWrite ?? 0;
    usage.cost += value.cost?.total ?? 0;
  };

  for (const entry of entries) {
    if (entry.type === "usage") {
      add(entry.usage);
    } else if (
      entry.type === "message" &&
      entry.message?.role === "assistant"
    ) {
      add(entry.message.usage);

      const prompt =
        (entry.message.usage?.input ?? 0) +
        (entry.message.usage?.cacheRead ?? 0) +
        (entry.message.usage?.cacheWrite ?? 0);

      cacheHit =
        prompt > 0
          ? ((entry.message.usage?.cacheRead ?? 0) / prompt) * 100
          : null;
    } else if (entry.message?.usage) {
      add(entry.message.usage);
    }
  }

  return { usage, cacheHit };
}

/** Short numbers: `999`, `9.5k`, `144k`, `1.0M`. */
export function tokens(value: number) {
  if (value < 1000) {
    return String(value);
  }

  if (value < 1_000_000) {
    return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  }

  return `${(value / 1_000_000).toFixed(1)}M`;
}

/** A window is already round, so it loses its zero: `1M`, not `1.0M`. */
export function windowSize(value: number) {
  return tokens(value).replace(/\.0(?=[kM])/, "");
}

/** Red near the wall, yellow past half, ink before that. */
function contextColor(percent: number | null): FooterColor {
  if (percent === null) {
    return "dim";
  }

  if (percent > 90) {
    return "error";
  }

  return percent > 70 ? "warning" : "text";
}

/** A cache that keeps most of the prefix is worth saying; a poor one is a warning. */
function cacheColor(percent: number): FooterColor {
  if (percent >= 90) {
    return "success";
  }

  return percent >= 50 ? "text" : "warning";
}

/** A label, a value, one space. The label may be empty when the value speaks. */
function tag(
  paint: Paint,
  label: string | null,
  value: string,
  color: FooterColor = "text",
) {
  const head = label ? `${paint("dim", label)} ` : "";

  return `${head}${paint(color, value)}`;
}

/** The directory, with `~` in place of home. */
function home(path: string, homeDir?: string) {
  if (homeDir && homeDir.length > 1 && path.startsWith(homeDir)) {
    return `~${path.slice(homeDir.length)}`;
  }

  return path;
}

/** Row two, left of the model: what this session has cost so far. */
function usageChips(facts: FooterFacts, paint: Paint): Chip[] {
  const chips: Chip[] = [];
  const usage = facts.usage;

  if (usage && (usage.input > 0 || usage.output > 0)) {
    const counts =
      paint("dim", "↑") +
      paint("text", tokens(usage.input)) +
      paint("dim", " ↓") +
      paint("text", tokens(usage.output));

    chips.push({ full: counts, tight: counts, weight: 1 });
  }

  if (facts.cacheHit !== undefined && facts.cacheHit !== null) {
    // One decimal, so a hit near the wall reads as a share and not as 100%.
    const value = paint(
      cacheColor(facts.cacheHit),
      `${facts.cacheHit.toFixed(1)}%`,
    );

    chips.push({
      full: `${paint("dim", "cache")} ${value}`,
      tight: value,
      weight: 2,
    });
  }

  if (usage && usage.cost > 0) {
    const money = paint("text", `$${usage.cost.toFixed(3)}`);

    chips.push({ full: money, tight: money, weight: 3 });
  }

  const percent = facts.context?.percent ?? null;
  const size = facts.context?.contextWindow ?? 0;
  const carried = facts.context?.tokens ?? null;
  // One ruler for every token count: the context reads on the same k/M scale as
  // what the turn carried, so a reader adds the two numbers and gets this one.
  const used =
    carried ??
    (percent !== null && size > 0 ? Math.round((percent / 100) * size) : null);
  const window = size > 0 ? `/${windowSize(size)}` : "";
  const value = paint(
    contextColor(percent),
    `${used === null ? "?" : tokens(used)}${window}`,
  );

  chips.push({
    full: `${paint("dim", "ctx")} ${value}`,
    tight: value,
    weight: 4,
  });

  if (facts.auto) {
    const auto = paint("dim", "auto");

    chips.push({ full: auto, tight: auto, weight: 0 });
  }

  return chips;
}

/**
 * Fits the chips in three passes: as written, then without the words, then
 * without the numbers that matter least. The words go first because a rail of
 * bare values still reads — a green `99.7%`, a `$0.170` — where a rail
 * with no cost does not answer what the turn spent.
 */
function rail(chips: Chip[], room: number, paint: Paint): string {
  const join = (form: "full" | "tight", of: Chip[] = chips) =>
    of.map((chip) => chip[form]).join(paint("dim", " · "));

  const full = join("full");

  if (visibleWidth(full) <= room) {
    return full;
  }

  const tight = join("tight");

  if (visibleWidth(tight) <= room) {
    return tight;
  }

  const kept = new Set<Chip>();
  let used = 0;

  // Sorted by weight, so the first chip that does not fit ends the pass: a
  // lower chip never outlives a higher one, and a narrow rail keeps its first
  // choice rather than a cheap one.
  for (const chip of [...chips].sort((a, b) => b.weight - a.weight)) {
    const need = visibleWidth(chip.tight) + (kept.size > 0 ? 3 : 0);

    if (used + need > room) {
      break;
    }

    kept.add(chip);
    used += need;
  }

  const line = join(
    "tight",
    chips.filter((chip) => kept.has(chip)),
  );

  return visibleWidth(line) <= room ? line : truncateToWidth(line, room, "…");
}

/**
 * Left and right on one row, right-aligned, as pi does it. A right side that
 * does not fit is cut when it carries a name you still recognize
 * (`deepseek-fla…`), and dropped when it is a chip that would read as a typo
 * (`rex drifting-ri`).
 */
function pair(
  left: string,
  right: string,
  width: number,
  cut: "cut" | "drop" = "cut",
): string {
  if (!right) {
    return truncateToWidth(left, width, "…");
  }

  const leftWidth = visibleWidth(left);
  const rightWidth = visibleWidth(right);

  if (leftWidth + rightWidth + 2 <= width) {
    return `${left}${" ".repeat(width - leftWidth - rightWidth)}${right}`;
  }

  const room = width - leftWidth - 2;

  if (room < 8 || (cut === "drop" && rightWidth > room)) {
    return truncateToWidth(left, width, "…");
  }

  const shortened = truncateToWidth(right, room, "…");
  const gap = Math.max(0, width - leftWidth - visibleWidth(shortened));

  return `${left}${" ".repeat(gap)}${shortened}`;
}

/**
 * Where you are: the directory, the branch, and the session's name — unless the
 * rex chip already says it, since a pi session takes the rex label.
 */
function placeLine(facts: FooterFacts, paint: Paint) {
  const parts = [paint("dim", home(facts.cwd, facts.home))];

  if (facts.branch) {
    parts.push(paint("muted", facts.branch));
  }

  if (facts.session && facts.session !== facts.rex) {
    parts.push(paint("accent", facts.session));
  }

  return parts.join(paint("dim", " · "));
}

/** The REPL's place: its directory, then what it holds. */
function replLine(repl: ReplFacts, facts: FooterFacts, paint: Paint) {
  return [
    paint("dim", `nu ${home(repl.cwd, facts.home)}`),
    repl.blocks > 0 ? paint("dim", `${repl.blocks} blocks`) : "",
    repl.message ? paint("muted", repl.message) : "",
  ]
    .filter(Boolean)
    .join(paint("dim", " · "));
}

/** The rex session this pane belongs to, if there is one. */
function rexChip(facts: FooterFacts, paint: Paint) {
  return facts.rex ? tag(paint, "rex", facts.rex, "muted") : "";
}

/** Who answers: the model, its thinking level, and where a virtual model routed. */
function modelChip(facts: FooterFacts, paint: Paint) {
  if (!facts.model) {
    return "";
  }

  const parts = [paint("muted", facts.model)];

  if (facts.thinking) {
    parts.push(paint("dim", facts.thinking));
  }

  if (facts.routed) {
    parts.push(paint("dim", "→"), paint("muted", facts.routed));
  }

  return parts.join(paint("dim", " • "));
}

/**
 * The two rows. `width` is the terminal's width in cells. The rail gets what the
 * right side does not need, so the model never collides with the numbers.
 */
export function footerRows(
  facts: FooterFacts,
  width: number,
  paint: Paint,
): string[] {
  if (width < 12) {
    return ["", ""];
  }

  const repl = facts.repl;
  const head = repl ? replLine(repl, facts, paint) : placeLine(facts, paint);
  const tail = repl ? paint("dim", repl.keys) : modelChip(facts, paint);
  const tailWidth = visibleWidth(tail);
  const railRoom =
    tailWidth > 0 && tailWidth + 12 < width ? width - tailWidth - 2 : width - 1;

  return [
    pair(head, rexChip(facts, paint), width, "drop"),
    pair(rail(usageChips(facts, paint), railRoom, paint), tail, width),
  ];
}
