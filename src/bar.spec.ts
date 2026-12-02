import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";

import {
  BAR_KEYS,
  type BarLine,
  barRows,
  type PromptPaint,
  promptBorder,
  verbOf,
} from "./bar";

const plain: PromptPaint = {
  accent: (text) => text,
  dim: (text) => text,
  border: (text) => text,
};

const lines: BarLine[] = [
  { kind: "command", text: "ls | where size > 1mb" },
  { kind: "output", text: "big.tar 2.1mb" },
  { kind: "note", text: "3 rows" },
];

describe("verbOf", () => {
  it("reads a leading colon as a verb", () => {
    expect(verbOf(":send")).toBe("send");
    expect(verbOf("  :Q  ")).toBe("q");
  });

  it("leaves Nushell a command", () => {
    expect(verbOf("ls")).toBeNull();
    expect(verbOf(":send foo")).toBeNull();
    expect(verbOf("")).toBeNull();
  });
});

describe("promptBorder", () => {
  it("names the reader and the directory", () => {
    expect(promptBorder(40, "nu", "~/x", (text) => text)).toBe(
      `─ nu ~/x ${"─".repeat(31)}`,
    );
  });

  it("says chat when the agent has the prompt", () => {
    const border = promptBorder(40, "chat", "~/x", (text) => text);

    expect(border.startsWith("─ chat ─")).toBe(true);
    expect(border).not.toContain("~/x");
  });

  it("fills the row exactly, at any width", () => {
    for (const width of [8, 20, 41, 100]) {
      expect(visibleWidth(promptBorder(width, "nu", "~/x", (t) => t))).toBe(
        width,
      );
    }
  });
});

describe("barRows", () => {
  it("marks the command, then shows what came back, then the keys", () => {
    const rows = barRows(lines, 60, 5, plain);

    expect(rows[0]).toBe("─".repeat(60));
    expect(rows[1]).toBe("❯ ls | where size > 1mb");
    expect(rows[2]).toBe("big.tar 2.1mb");
    expect(rows[3]).toBe("3 rows");
    expect(rows.at(-1)).toBe(BAR_KEYS);
  });

  it("shows the tail, so the newest answer is the one you see", () => {
    const many = Array.from({ length: 40 }, (_value, index) => ({
      kind: "output" as const,
      text: `row ${index}`,
    }));

    const rows = barRows(many, 40, 4, plain);

    expect(rows.join("\n")).toContain("row 39");
    expect(rows.join("\n")).not.toContain("row 30");
  });

  it("keeps every row inside the width", () => {
    for (const width of [10, 24, 80]) {
      for (const row of barRows(lines, width, 5, plain)) {
        expect(visibleWidth(row)).toBeLessThanOrEqual(width);
      }
    }
  });
});
