import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

import type { Block, BlockTone, Paint } from "./blocks";

/** A taller block keeps its first rows and names the rest in one dim row. */
export const MAX_RENDER_ROWS = 120;

const INDENT = "  ";
const RULE = "─";
const MAX_TABLE_COLUMNS = 6;
const COLUMN_GAP = "  ";

type TableRow =
  | { kind: "separator" }
  | { kind: "raw"; text: string }
  | { kind: "record"; cells: Map<string, string | null> };

/** Cuts text to a column count, with no ellipsis: the REPL does the same. */
function clip(text: string, width: number): string {
  if (width < 1) {
    return "";
  }

  return truncateToWidth(text, width, "", false);
}

function padCell(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function cellText(value: string | null | undefined): string {
  if (value === null) {
    return "-";
  }

  return value ?? "";
}

function diffTone(line: string): BlockTone | undefined {
  if (line.startsWith("+")) {
    return "accent";
  }

  if (line.startsWith("-")) {
    return "error";
  }

  if (/^(?:@@|diff |index )/.test(line)) {
    return "dim";
  }

  return undefined;
}

/** Reads one quoted string and returns its text and the next index. */
function readString(text: string, start: number): [string, number] | null {
  const quote = text[start];
  let value = "";
  let index = start + 1;

  while (index < text.length) {
    const char = text[index];

    if (char === "\\") {
      const next = text[index + 1] ?? "";

      // Quotes and backslashes lose the escape; other escapes stay readable.
      value += next === quote || next === "\\" ? next : `\\${next}`;
      index += 2;
      continue;
    }

    if (char === quote) {
      return [value, index + 1];
    }

    value += char;
    index += 1;
  }

  return null;
}

/** Reads `{ key: scalar, ... }`; a line that does not fit the shape is null. */
function parseRecord(line: string): Map<string, string | null> | null {
  const text = line.trim();

  if (!text.startsWith("{")) {
    return null;
  }

  const cells = new Map<string, string | null>();
  let index = 1;
  const skipSpace = () => {
    while (index < text.length && /\s/.test(text[index])) {
      index += 1;
    }
  };

  skipSpace();

  if (text[index] === "}") {
    return cells;
  }

  while (index < text.length) {
    skipSpace();

    let key: string;

    if (text[index] === '"' || text[index] === "'") {
      const parsed = readString(text, index);

      if (!parsed) {
        return null;
      }

      [key, index] = parsed;
    } else {
      const start = index;

      while (
        index < text.length &&
        text[index] !== ":" &&
        text[index] !== "," &&
        text[index] !== "}"
      ) {
        index += 1;
      }

      key = text.slice(start, index).trim();
    }

    skipSpace();

    if (key === "" || text[index] !== ":") {
      return null;
    }

    index += 1;
    skipSpace();

    let value: string | null;

    if (text[index] === '"' || text[index] === "'") {
      const parsed = readString(text, index);

      if (!parsed) {
        return null;
      }

      [value, index] = parsed;
    } else {
      const start = index;

      while (
        index < text.length &&
        text[index] !== "," &&
        text[index] !== "}"
      ) {
        index += 1;
      }

      const token = text.slice(start, index).trim();
      value = token === "null" ? null : token;
    }

    cells.set(key, value);
    skipSpace();

    if (text[index] === ",") {
      index += 1;
      continue;
    }

    if (text[index] === "}") {
      return cells;
    }

    return null;
  }

  return null;
}

function noteRows(body: string, width: number, indent: string): Array<string> {
  const room = Math.max(1, width - indent.length);

  return body
    .split("\n")
    .flatMap((line) =>
      wrapTextWithAnsi(line, room).map((piece) =>
        piece === "" ? "" : indent + piece,
      ),
    );
}

function diffRows(
  body: string,
  width: number,
  indent: string,
  paint: Paint,
): Array<string> {
  return body.split("\n").map((line) => {
    const tone = diffTone(line);
    const text = clip(line, Math.max(0, width - indent.length));

    if (text === "" || !tone) {
      return text === "" ? "" : indent + text;
    }

    return paint(tone, indent + text);
  });
}

function tableRows(
  body: string,
  width: number,
  indent: string,
  paint: Paint,
): Array<string> {
  const keys: Array<string> = [];
  const rows: Array<TableRow> = [];

  for (const line of body.split("\n")) {
    if (line.trim() === "") {
      rows.push({ kind: "separator" });
      continue;
    }

    const cells = parseRecord(line);

    if (!cells) {
      rows.push({ kind: "raw", text: line });
      continue;
    }

    for (const key of cells.keys()) {
      if (!keys.includes(key)) {
        keys.push(key);
      }
    }

    rows.push({ kind: "record", cells });
  }

  const kept = keys.slice(0, MAX_TABLE_COLUMNS);
  const hidden = keys.length - kept.length;
  const widths = kept.map((key) =>
    rows.reduce(
      (widest, row) =>
        row.kind === "record"
          ? Math.max(widest, visibleWidth(cellText(row.cells.get(key))))
          : widest,
      visibleWidth(key),
    ),
  );

  const lineOf = (cells: Array<string>) =>
    clip((indent + cells.join(COLUMN_GAP)).trimEnd(), width);
  const out: Array<string> = [];

  if (kept.length > 0) {
    out.push(
      paint("dim", lineOf(kept.map((key, i) => padCell(key, widths[i])))),
    );
  }

  for (const row of rows) {
    if (row.kind === "separator") {
      out.push("");
    } else if (row.kind === "raw") {
      out.push(clip(indent + row.text.trimEnd(), width));
    } else {
      out.push(
        lineOf(
          kept.map((key, i) =>
            padCell(cellText(row.cells.get(key)), widths[i]),
          ),
        ),
      );
    }
  }

  if (hidden > 0) {
    out.push(paint("dim", clip(`… ${hidden} columns hidden`, width)));
  }

  return out;
}

/**
 * Keeps a block to MAX_RENDER_ROWS rows. The note counts the rows the cap
 * drops, so a person can tell how much of the block stayed off the panel.
 */
function capRows(rows: Array<string>, paint: Paint): Array<string> {
  if (rows.length <= MAX_RENDER_ROWS) {
    return rows;
  }

  const hidden = rows.length - MAX_RENDER_ROWS;

  return [...rows.slice(0, MAX_RENDER_ROWS), paint("dim", `… ${hidden} more`)];
}

/** Draws one block as terminal rows, each at most `width` columns. */
export function renderBlock(
  block: Block,
  width: number,
  paint: Paint,
): Array<string> {
  const columns = Math.max(0, Math.floor(width));
  const indent = columns >= INDENT.length ? INDENT : "";
  const tone = block.tone ?? "accent";
  const rows = [
    paint(tone, clip(block.title, columns)),
    paint("dim", RULE.repeat(columns)),
  ];

  switch (block.kind) {
    case "note":
      rows.push(...noteRows(block.body, columns, indent));
      break;
    case "table":
      rows.push(...tableRows(block.body, columns, indent, paint));
      break;
    case "diff":
      rows.push(...diffRows(block.body, columns, indent, paint));
      break;
  }

  return capRows(rows, paint);
}

/** Draws blocks as one run, with exactly one empty row between them. */
export function renderBlocks(
  blocks: readonly Block[],
  width: number,
  paint: Paint,
): Array<string> {
  return blocks.flatMap((block, index) => {
    const rows = renderBlock(block, width, paint);

    return index === 0 ? rows : ["", ...rows];
  });
}
