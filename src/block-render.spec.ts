import { visibleWidth } from "@earendil-works/pi-tui";

import { describe, expect, it } from "vitest";
import { MAX_RENDER_ROWS, renderBlock, renderBlocks } from "./block-render";
import type { Block, Paint } from "./blocks";

const paint: Paint = (color, text) => `<${color}>${text}</>`;
const plain: Paint = (_color, text) => text;

function block(
  overrides: Partial<Block> & Pick<Block, "kind" | "body">,
): Block {
  return {
    id: "b",
    title: "Title",
    ...overrides,
  };
}

describe("renderBlock", () => {
  it("draws a note with a title, a full rule, and an indented body", () => {
    const rows = renderBlock(
      block({ kind: "note", title: "Build", body: "one\ntwo" }),
      24,
      paint,
    );

    expect(rows).toEqual([
      "<accent>Build</>",
      `<dim>${"─".repeat(24)}</>`,
      "  one",
      "  two",
    ]);
  });

  it("takes the header tone from the block", () => {
    const rows = renderBlock(
      block({ kind: "note", title: "Bad", tone: "error", body: "x" }),
      10,
      paint,
    );

    expect(rows[0]).toBe("<error>Bad</>");
  });

  it("aligns table columns, shows null as a dash, and hides a 7th column", () => {
    const rows = renderBlock(
      block({
        kind: "table",
        title: "Files",
        body: [
          '{name: "a.nu", size: 310, ok: true}',
          '{name: "b.nu", size: 7, ok: false}',
          '{name: "c.nu", size: null, ok: true}',
        ].join("\n"),
      }),
      40,
      paint,
    );

    expect(rows).toEqual([
      "<accent>Files</>",
      `<dim>${"─".repeat(40)}</>`,
      "<dim>  name  size  ok</>",
      "  a.nu  310   true",
      "  b.nu  7     false",
      "  c.nu  -     true",
    ]);

    const wide = renderBlock(
      block({
        kind: "table",
        title: "Cols",
        body: "{a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7}",
      }),
      60,
      paint,
    );

    expect(wide).toContain("<dim>… 1 columns hidden</>");
    expect(wide.join("\n")).not.toMatch(/\bg\b/);
  });

  it("truncates a long table row to the width", () => {
    const rows = renderBlock(
      block({
        kind: "table",
        body: '{name: "a-very-long-file-name.nu", ok: true}',
      }),
      16,
      plain,
    );

    expect(rows.every((row) => visibleWidth(row) <= 16)).toBe(true);
    expect(rows.some((row) => visibleWidth(row) === 16)).toBe(true);
  });

  it("paints diff lines by their first character", () => {
    const rows = renderBlock(
      block({
        kind: "diff",
        title: "Patch",
        body: [
          "+added",
          "-removed",
          "@@ -1 +1 @@",
          "diff --git a/x b/x",
          "index abc..def",
          " context",
          "unchanged",
        ].join("\n"),
      }),
      40,
      paint,
    );

    expect(rows).toEqual([
      "<accent>Patch</>",
      `<dim>${"─".repeat(40)}</>`,
      "<accent>  +added</>",
      "<error>  -removed</>",
      "<dim>  @@ -1 +1 @@</>",
      "<dim>  diff --git a/x b/x</>",
      "<dim>  index abc..def</>",
      "   context",
      "  unchanged",
    ]);
  });

  it("keeps every row within 12 columns for wide characters", () => {
    const rows = renderBlock(
      block({
        kind: "note",
        title: "日本語の見出し",
        body: "日本語の本文です",
      }),
      12,
      plain,
    );

    expect(rows.every((row) => visibleWidth(row) <= 12)).toBe(true);
    expect(visibleWidth(rows[0])).toBe(12);
    expect(rows.slice(2)).toEqual(["  日本語の本", "  文です"]);
  });

  it("keeps 120 rows of a long note and names the rest", () => {
    const body = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join(
      "\n",
    );
    const rows = renderBlock(block({ kind: "note", body }), 40, paint);

    expect(rows).toHaveLength(MAX_RENDER_ROWS + 1);
    expect(rows.at(-1)).toBe("<dim>… 82 more</>");
  });
});

describe("renderBlocks", () => {
  it("puts one empty row between blocks and none at the ends", () => {
    const rows = renderBlocks(
      [
        block({ id: "one", kind: "note", title: "One", body: "a" }),
        block({ id: "two", kind: "note", title: "Two", body: "b" }),
      ],
      20,
      paint,
    );

    expect(rows.filter((row) => row === "")).toHaveLength(1);
    expect(rows[3]).toBe("");
    expect(rows[0]).toBe("<accent>One</>");
    expect(rows[4]).toBe("<accent>Two</>");
    expect(rows.at(-1)).toBe("  b");
  });
});
