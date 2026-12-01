import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type OutlineKind = "dir" | "file" | "heading" | "def" | "use" | "text";

export interface OutlineRow {
  kind: OutlineKind;
  name: string;
  span: string;
  note: string;
}

export interface Outline {
  path: string;
  kind: "dir" | "file";
  rows: Array<OutlineRow>;
  total: number;
  lines: number;
  bytes: number;
}

const MAX_ROWS = 60;
const MAX_BYTES = 256 * 1024;

function size(bytes: number) {
  if (bytes < 1024) {
    return `${bytes}b`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)}kb`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)}mb`;
}

function day(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** A folder as rows a person still recognizes: name, size, date. */
function folderOutline(path: string): Outline {
  const entries = readdirSync(path, { withFileTypes: true }).map((entry) => {
    const full = join(path, entry.name);
    let bytes = 0;
    let at = 0;

    try {
      const info = statSync(full);
      bytes = info.size;
      at = info.mtimeMs;
    } catch {
      // A link that points nowhere is still a row.
    }

    return {
      kind: entry.isDirectory() ? ("dir" as const) : ("file" as const),
      name: entry.isDirectory() ? `${entry.name}/` : entry.name,
      span: "",
      note: `${entry.isDirectory() ? "" : size(bytes)} ${day(at)}`.trim(),
    };
  });

  const rows = entries
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, MAX_ROWS);

  return {
    path,
    kind: "dir",
    rows,
    total: entries.length,
    lines: 0,
    bytes: entries.length,
  };
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const ORG_HEADING = /^(\*{1,6})\s+(.*)$/;
const DEF = /^\s*(?:export\s+)?def\s+([^\s[{(]+)/;
const FUNCTION = /^\s*(?:export\s+)?(?:async\s+)?function\s+([^\s(<{]+)/;
const BINDING = /^\s*(?:export\s+)?(?:const|let|var)\s+([^\s=:]+)/;
const MODULE = /^\s*(?:export\s+)?module\s+([^\s{]+)/;
const USE = /^\s*(?:export\s+)?use\s+(.+)$/;
const TYPE =
  /^\s*(?:export\s+)?(?:type|interface|class|struct|enum)\s+([^\s<{(]+)/;

function lineRows(lines: readonly string[]) {
  const rows: Array<OutlineRow> = [];

  lines.forEach((line, index) => {
    const at = String(index + 1);
    const heading = line.match(HEADING) ?? line.match(ORG_HEADING);
    if (heading) {
      rows.push({
        kind: "heading",
        name: (heading[2] ?? "").trim(),
        span: at,
        note: `${(heading[1] ?? "").length} deep`,
      });
      return;
    }

    const found =
      line.match(DEF) ??
      line.match(FUNCTION) ??
      line.match(TYPE) ??
      line.match(BINDING);
    if (found) {
      rows.push({ kind: "def", name: found[1] ?? "", span: at, note: "" });
      return;
    }

    const module = line.match(MODULE);
    if (module) {
      rows.push({
        kind: "use",
        name: module[1] ?? "",
        span: at,
        note: "module",
      });
      return;
    }

    const used = line.match(USE);
    if (used) {
      rows.push({
        kind: "use",
        name: (used[1] ?? "").trim(),
        span: at,
        note: "",
      });
    }
  });

  return rows;
}

/** A file as its outline: headings, definitions, and what it uses. */
function fileOutline(path: string): Outline {
  const info = statSync(path);
  let text = "";

  try {
    const handle = readFileSync(path);
    text = handle.subarray(0, MAX_BYTES).toString("utf-8");
  } catch {
    // A binary file still answers with its size.
  }

  const lines = text ? text.split("\n") : [];
  const found = lineRows(lines);

  if (found.length === 0) {
    const first = lines.find((line) => line.trim());
    found.push({
      kind: "text",
      name: first ? first.trim().slice(0, 80) : "",
      span: "1",
      note: "",
    });
  }

  return {
    path,
    kind: "file",
    rows: found.slice(0, MAX_ROWS),
    total: found.length,
    lines: lines.length,
    bytes: info.size,
  };
}

/** The outline of a path: a folder's rows, or a file's structure. */
export function outlineOf(path: string): Outline {
  const info = statSync(path);

  return info.isDirectory() ? folderOutline(path) : fileOutline(path);
}

/** The outline as text: one row per line, with the counts that matter. */
export function formatOutline(outline: Outline) {
  const head =
    outline.kind === "dir"
      ? `${outline.total} entries`
      : `${outline.lines} lines · ${size(outline.bytes)}`;

  const rows = outline.rows.map((row) =>
    [row.span.padStart(5), row.kind.padEnd(7), row.name, row.note]
      .join("  ")
      .trimEnd(),
  );

  const hidden = outline.total - outline.rows.length;
  const tail = hidden > 0 ? [`… ${hidden} more`] : [];

  return [head, ...rows, ...tail].join("\n");
}
