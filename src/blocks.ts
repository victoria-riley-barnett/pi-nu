/**
 * A block is one rich row in the REPL: a header, a kind, and a body. The agent
 * writes a block with the `block` command in its nu config; the panel reads the
 * file while it opens and draws each row above the prompt.
 *
 * The file is a nuon row per line, so nushell writes it and TypeScript reads it.
 * The last row for an id is the one in force, the same rule as `nu-jets.nuon`.
 */

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type BlockKind = "note" | "table" | "diff";

export type BlockTone = "accent" | "dim" | "error";

export interface Block {
  /** Names the block. A later row with the same id replaces this body. */
  id: string;
  title: string;
  kind: BlockKind;
  /** Text for `note` and `diff`: one nuon record per line for `table`. */
  body: string;
  /** Colours the title. The body keeps the colours its kind gives it. */
  tone?: BlockTone;
}

/** Paints one run of text, as the REPL theme does. */
export type Paint = (color: BlockTone, text: string) => string;

export const BLOCKS_FILE = "nu-blocks.nuon";

/** The env var that names the file, so the agent and the panel agree. */
export const BLOCKS_ENV = "PI_NU_BLOCKS";

/** A body is bounded, so one block cannot fill the panel's memory. */
export const MAX_BLOCK_BODY = 16000;

/** A file keeps the newest rows only, so a long session cannot grow without end. */
export const MAX_BLOCK_ROWS = 200;

const KINDS: readonly BlockKind[] = ["note", "table", "diff"];
const TONES: readonly BlockTone[] = ["accent", "dim", "error"];

function isKind(value: unknown): value is BlockKind {
  return KINDS.some((kind) => kind === value);
}

function isTone(value: unknown): value is BlockTone {
  return TONES.some((tone) => tone === value);
}

/**
 * One row read from disk, or `undefined` when the row is not a block. A bad
 * row is a row an older writer left behind, never a reason to fail a run.
 */
export function parseBlock(value: unknown): Block | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }

  const row = value as Record<string, unknown>;
  const { id, title, kind, body } = row;

  if (
    typeof id !== "string" ||
    typeof title !== "string" ||
    typeof body !== "string" ||
    !isKind(kind)
  ) {
    return undefined;
  }

  const block: Block = { id, title, kind, body: body.slice(0, MAX_BLOCK_BODY) };

  if (isTone(row.tone)) {
    block.tone = row.tone;
  }

  return block;
}

/**
 * One row on one line, so the file stays a row per line. The record is the
 * subset of nuon that JSON shares: `open nu-blocks.nuon | lines | each { from nuon }`
 * reads it, and so does `JSON.parse`. A body holds newlines as `\n`, so no row
 * ever spans two lines.
 */
export function serializeBlock(block: Block): string {
  return JSON.stringify({
    id: block.id,
    title: block.title,
    kind: block.kind,
    body: block.body,
    tone: block.tone ?? null,
  });
}

/** The newest rows, in file order. A missing file is an empty list. */
export function readBlocks(path: string): Block[] {
  let text = "";

  try {
    text = readFileSync(path, "utf-8");
  } catch {
    return [];
  }

  const blocks = text.split("\n").flatMap((line) => {
    const trimmed = line.trim();

    if (!trimmed) {
      return [];
    }

    let value: unknown;

    try {
      value = JSON.parse(trimmed);
    } catch {
      return [];
    }

    const block = parseBlock(value);

    return block ? [block] : [];
  });

  return blocks.slice(-MAX_BLOCK_ROWS);
}

/** Adds one row at the end. The file keeps its earlier rows as history. */
export function appendBlock(path: string, block: Block): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${serializeBlock(block)}\n`);
}

/**
 * The rows in force: the last row for an id wins, at the place the id first
 * appeared, so a block that is updated keeps its position in the panel.
 */
export function mergeBlocks(blocks: readonly Block[]): Block[] {
  const order: string[] = [];
  const latest = new Map<string, Block>();

  for (const block of blocks) {
    if (!latest.has(block.id)) {
      order.push(block.id);
    }

    latest.set(block.id, block);
  }

  return order.flatMap((id) => {
    const block = latest.get(id);

    return block ? [block] : [];
  });
}
