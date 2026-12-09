import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type ToolMode = "run" | "check" | "outline" | "describe" | "keep";
export type Author = "person" | "agent";

/** A row that ran reports an exit; a row that waits names the unbound head. */
export type RowState = "ran" | "waits";

/** Where an answer lives: a session, and the row in it. */
export interface Link {
  session: string;
  row: number;
}

/**
 * One call, kept twice: the exact bytes a person or an agent wrote, and the
 * term those bytes mean. A later pass compares terms across rows to propose
 * which parts of a call are settled and which stay open.
 */
export interface JournalRow {
  id: number;
  at: number;
  by: Author;
  mode: ToolMode;
  /** The chain of frames, outermost first. */
  scope: Array<string>;
  /** Which chat a row belongs to: the rows that share this string. */
  chat: string;
  /** The resolved path of the innermost frame. Kept one release. */
  cwd: string;
  text: string;
  term: Array<Array<string>>;
  state: RowState;
  exit?: number;
  waits?: string;
  /** The answer's first lines, capped, so a dead link still reads. */
  digest?: string;
  out: Link | null;
  case?: string;
  jet?: string;
  save?: string;
}

/**
 * A call worth keeping, owned like a wiki page: the line, the way to run it,
 * and the guard that says where it still means the same thing. The latest row
 * for a name wins; earlier rows stay as its history.
 */
export interface Jet {
  name: string;
  at: number;
  by: Author;
  scope: Array<string>;
  cwd: string;
  text: string;
  term: Array<Array<string>>;
}

const JOURNAL_FILE = "nu-journal.nuon";
const JETS_FILE = "nu-jets.nuon";
const NAME = /^[a-z][a-z0-9-]*$/i;

/** A digest holds the answer's first lines, and never more than this. */
export const DIGEST_BYTES = 4096;

/** A byte cut that keeps the text valid: a split character is dropped. */
function cut(text: string, limit: number) {
  const bytes = Buffer.from(text, "utf-8");
  let end = Math.min(limit, bytes.length);

  while (end > 0 && end < bytes.length && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }

  return bytes.subarray(0, end).toString("utf-8");
}

/**
 * The answer's first lines, capped. Declared lossy: nothing reads a digest as
 * the answer, and a dead link replays the row instead.
 */
export function digestOf(answer: string) {
  const text = answer.trim();

  if (Buffer.byteLength(text) <= DIGEST_BYTES) {
    return text;
  }

  let kept = "";

  for (const line of text.split("\n")) {
    const next = kept ? `${kept}\n${line}` : line;

    if (Buffer.byteLength(next) > DIGEST_BYTES) {
      break;
    }

    kept = next;
  }

  return kept || cut(text, DIGEST_BYTES);
}

/** Ids handed out in this process, so two calls at once cannot share one. */
const issued = new Map<string, number>();

/** The record a jet is called by, so a wrong name is a refusal and not a run. */
export function jetNameProblem(name: string) {
  if (NAME.test(name)) {
    return null;
  }

  return `A jet name is one word of letters, digits and dashes. \`${name}\` is not.`;
}

/** A row or a jet as an older release wrote it: a folder and a byte count. */
type LegacyRow = Partial<JournalRow> & { bytes?: number; state?: string };
type LegacyJet = Partial<Jet>;

/**
 * An old row keeps reading: a folder and a size become a chain of one frame and
 * a digest, so `open nu-journal.nuon` still answers after the shape moves.
 */
function normaliseRow(row: LegacyRow): JournalRow {
  const state: RowState = row.state === "waits" ? "waits" : "ran";
  const digest =
    row.digest ??
    (typeof row.bytes === "number" ? `${row.bytes} bytes` : undefined);

  return {
    id: row.id ?? 0,
    at: row.at ?? 0,
    by: row.by ?? "agent",
    mode: row.mode ?? "run",
    scope: row.scope?.length ? row.scope : ["home"],
    chat: row.chat ?? "",
    cwd: row.cwd ?? "",
    text: row.text ?? "",
    term: row.term ?? [],
    state,
    ...(state === "ran" ? { exit: row.exit ?? 0 } : { waits: row.waits ?? "" }),
    ...(digest === undefined ? {} : { digest }),
    out: row.out ?? null,
    ...(row.case === undefined ? {} : { case: row.case }),
    ...(row.jet === undefined ? {} : { jet: row.jet }),
    ...(row.save === undefined ? {} : { save: row.save }),
  };
}

function normaliseJet(jet: LegacyJet): Jet {
  return {
    name: jet.name ?? "",
    at: jet.at ?? 0,
    by: jet.by ?? "agent",
    scope: jet.scope?.length ? jet.scope : ["home"],
    cwd: jet.cwd ?? "",
    text: jet.text ?? "",
    term: jet.term ?? [],
  };
}

function readRows(path: string): Array<unknown> {
  let text = "";

  try {
    text = readFileSync(path, "utf-8");
  } catch {
    return [];
  }

  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as unknown];
      } catch {
        return [];
      }
    });
}

function appendRow(path: string, row: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(row)}\n`);
}

/**
 * The session's calls on disk, one record per line. The file is nuon as well
 * as JSON, so `open nu-journal.nuon | lines | each { from nuon }` reads it.
 */
export class Journal {
  constructor(private readonly dir: string) {}

  get path() {
    return join(this.dir, JOURNAL_FILE);
  }

  get jetsPath() {
    return join(this.dir, JETS_FILE);
  }

  /** The chat a row belongs to. One journal folder is one chat. */
  get chat() {
    return this.dir;
  }

  rows() {
    return readRows(this.path).map((row) => normaliseRow(row as LegacyRow));
  }

  jets() {
    return readRows(this.jetsPath).map((jet) => normaliseJet(jet as LegacyJet));
  }

  nextId() {
    const kept = this.rows().reduce((last, row) => Math.max(last, row.id), 0);
    const id = Math.max(kept, issued.get(this.dir) ?? 0) + 1;

    issued.set(this.dir, id);

    return id;
  }

  append(row: JournalRow) {
    appendRow(this.path, row);
    return row;
  }

  keep(jet: Jet) {
    appendRow(this.jetsPath, jet);
    return jet;
  }

  /** The live row for a name: the last one written. */
  jet(name: string) {
    return latestJet(this.jets(), name);
  }
}

/** The last row written for a name: the one now in force. */
function latestJet(jets: readonly Jet[], name: string) {
  for (let index = jets.length - 1; index >= 0; index -= 1) {
    const jet = jets[index];

    if (jet && jet.name === name) {
      return jet;
    }
  }

  return undefined;
}

/**
 * A kept name called by its own word, expanded to the line it stands for. The
 * first word must be the whole name, so `ls` never becomes a jet by accident.
 */
export function expandJet(command: string, jets: readonly Jet[]) {
  const [head, ...rest] = command.trim().split(/\s+/);
  const jet = head ? latestJet(jets, head) : undefined;

  if (!jet) {
    return null;
  }

  return {
    jet,
    text: [jet.text, ...rest].filter(Boolean).join(" "),
  };
}

/** The names a call may use, newest last, for the vocabulary line. */
export function jetNames(jets: readonly Jet[]) {
  return [
    ...new Set(jets.map((jet) => jet.name).filter((name) => NAME.test(name))),
  ];
}
