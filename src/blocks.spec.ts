import { appendFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  appendBlock,
  type Block,
  MAX_BLOCK_BODY,
  MAX_BLOCK_ROWS,
  mergeBlocks,
  parseBlock,
  readBlocks,
  serializeBlock,
} from "./blocks";

const NOTE: Block = {
  id: "b1",
  title: "A title",
  kind: "note",
  body: 'one line\ntwo "quoted" \\ lines',
};

describe("blocks", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  async function blocksPath() {
    dir = await mkdtemp(join(tmpdir(), "nu-blocks-"));
    return join(dir, "nested", "nu-blocks.nuon");
  }

  it("reads back a row it wrote", () => {
    const line = serializeBlock(NOTE);

    expect(line).not.toContain("\n");
    expect(parseBlock(JSON.parse(line))).toEqual(NOTE);
  });

  it("keeps the key order, and writes a null tone when there is none", () => {
    const line = serializeBlock(NOTE);

    expect(line).toBe(
      '{"id":"b1","title":"A title","kind":"note","body":"one line\\ntwo \\"quoted\\" \\\\ lines","tone":null}',
    );
    expect(parseBlock(JSON.parse(line))?.tone).toBeUndefined();
  });

  it("keeps a tone it knows", () => {
    const block = { ...NOTE, tone: "accent" as const };

    expect(parseBlock(JSON.parse(serializeBlock(block)))?.tone).toBe("accent");
  });

  it("rejects a row with a bad kind", () => {
    expect(parseBlock({ ...NOTE, kind: "chart" })).toBeUndefined();
    expect(parseBlock({ ...NOTE, title: 7 })).toBeUndefined();
    expect(parseBlock(null)).toBeUndefined();
    expect(parseBlock([])).toBeUndefined();
  });

  it("answers an empty list for a missing file", () => {
    expect(readBlocks(join(tmpdir(), "nu-blocks-never-written.nuon"))).toEqual(
      [],
    );
  });

  it("reads back both rows it appended", async () => {
    const path = await blocksPath();

    appendBlock(path, NOTE);
    appendBlock(path, { ...NOTE, id: "b2", title: "Second", tone: "dim" });

    expect(readBlocks(path).map((block) => block.id)).toEqual(["b1", "b2"]);
    expect(readBlocks(path)).toHaveLength(2);
  });

  it("skips a line that is not a row", async () => {
    const path = await blocksPath();

    appendBlock(path, NOTE);
    appendFileSync(path, 'not a row\n{kind: "chart"}\n');
    appendBlock(path, { ...NOTE, id: "b2" });

    expect(readBlocks(path).map((block) => block.id)).toEqual(["b1", "b2"]);
  });

  it("keeps the newest rows only", async () => {
    const path = await blocksPath();

    for (let index = 0; index < MAX_BLOCK_ROWS + 5; index += 1) {
      appendBlock(path, { ...NOTE, id: `b${index}` });
    }

    const kept = readBlocks(path);

    expect(kept).toHaveLength(MAX_BLOCK_ROWS);
    expect(kept[0]?.id).toBe("b5");
  });

  it("cuts a body longer than the limit", () => {
    const long = "x".repeat(MAX_BLOCK_BODY + 500);
    const block = parseBlock({ ...NOTE, body: long });

    expect(block?.body).toHaveLength(MAX_BLOCK_BODY);
  });

  it("keeps the first position and the last body for an id", () => {
    const rows: Block[] = [
      { ...NOTE, id: "a", body: "first a" },
      { ...NOTE, id: "b", body: "first b" },
      { ...NOTE, id: "a", body: "last a" },
    ];

    expect(mergeBlocks(rows).map((block) => [block.id, block.body])).toEqual([
      ["a", "last a"],
      ["b", "first b"],
    ]);
  });
});
