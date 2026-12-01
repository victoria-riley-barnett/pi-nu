import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type ToolMode = "run" | "check" | "outline" | "describe" | "keep";
export type Author = "person" | "agent";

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
  cwd: string;
  text: string;
  term: Array<Array<string>>;
  exit: number;
  bytes: number;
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
  cwd: string;
  text: string;
  term: Array<Array<string>>;
}

const JOURNAL_FILE = "nu-journal.nuon";
const JETS_FILE = "nu-jets.nuon";
const NAME = /^[a-z][a-z0-9-]*$/i;

/** Ids handed out in this process, so two calls at once cannot share one. */
const issued = new Map<string, number>();

/** The record a jet is called by, so a wrong name is a refusal and not a run. */
export function jetNameProblem(name: string) {
  if (NAME.test(name)) {
    return null;
  }

  return `A jet name is one word of letters, digits and dashes. \`${name}\` is not.`;
}

function readRows<T>(path: string): Array<T> {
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
        return [JSON.parse(line) as T];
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

  rows() {
    return readRows<JournalRow>(this.path);
  }

  jets() {
    return readRows<Jet>(this.jetsPath);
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
