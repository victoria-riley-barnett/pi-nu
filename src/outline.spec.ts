import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { formatOutline, outlineOf } from "./outline";

describe("the outline of a path", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  async function folder() {
    dir = await mkdtemp(join(tmpdir(), "nu-outline-"));
    return dir;
  }

  it("reads a file as headings and definitions, with line numbers", async () => {
    const root = await folder();
    const file = join(root, "notes.nu");

    await writeFile(
      file,
      ["# A page", "", "def big-files [] {", "  ls", "}", "", "## Later"].join(
        "\n",
      ),
    );

    const outline = outlineOf(file);

    expect(outline.kind).toBe("file");
    expect(outline.rows.map((row) => [row.span, row.kind, row.name])).toEqual([
      ["1", "heading", "A page"],
      ["3", "def", "big-files"],
      ["7", "heading", "Later"],
    ]);
  });

  it("keeps the size and date a folder row needs to be recognized", async () => {
    const root = await folder();
    await writeFile(join(root, "a.txt"), "hello");

    const outline = outlineOf(root);
    const row = outline.rows.find((entry) => entry.name === "a.txt");

    expect(row?.kind).toBe("file");
    expect(row?.note).toMatch(/\d+b \d{4}-\d{2}-\d{2}/);
  });

  it("says how many rows it did not draw", async () => {
    const root = await folder();
    await Promise.all(
      Array.from({ length: 70 }, (_, index) =>
        writeFile(join(root, `f${index}.txt`), "x"),
      ),
    );

    const text = formatOutline(outlineOf(root));

    expect(text).toContain("70 entries");
    expect(text).toContain("… 10 more");
  });
});
