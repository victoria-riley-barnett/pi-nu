import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";

import {
  BAR_KEYS,
  type BarFrame,
  type BarLine,
  barComponent,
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

/** A row as the run site feeds it: a three-line digest, a chain of frames. */
const ran: BarLine = {
  kind: "row",
  text: "ls | where size > 1kb",
  scope: ["home", "pi-nu", "docs"],
  state: "ran",
  exit: 0,
  digest: "journal.ts 3986b\nspec.md 14.1k\nREADME.md 8.7k",
};

/** A row that waits, because `why` is bound in no frame. */
const waits: BarLine = {
  kind: "row",
  text: "why is this bag so big?",
  scope: ["home", "pi-nu", "docs"],
  state: "waits",
  waits: "why",
};

/** The frame nu holds: the output, then the verbs, inside the budget. */
const nuFrame: BarFrame = { lines, rows: 5, mode: "nu" };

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
  it("draws a plain rule, with no name on it", () => {
    const border = promptBorder(40, (text) => text);

    expect(border).toBe("─".repeat(40));
    expect(border).not.toContain("agent");
    expect(border).not.toContain("nu");
  });

  it("fills the row exactly, at any width", () => {
    for (const width of [8, 20, 41, 100]) {
      expect(visibleWidth(promptBorder(width, (t) => t))).toBe(width);
    }
  });
});

describe("barRows", () => {
  it("marks the command, then shows what came back, then the keys", () => {
    const rows = barRows(nuFrame, 60, plain);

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

    const rows = barRows({ lines: many, rows: 4, mode: "nu" }, 40, plain);

    expect(rows.join("\n")).toContain("row 39");
    expect(rows.join("\n")).not.toContain("row 30");
  });

  it("keeps every row inside the width", () => {
    for (const width of [10, 24, 80]) {
      for (const row of barRows(nuFrame, width, plain)) {
        expect(visibleWidth(row)).toBeLessThanOrEqual(width);
      }
    }
  });

  it("draws a row as a card: the call, its scope, the state, the digest", () => {
    const rows = barRows({ lines: [ran], rows: 12, mode: "nu" }, 80, plain);

    expect(rows[1]).toBe("❯ ls | where size > 1kb · home · pi-nu · docs");
    expect(rows[2]).toBe("ran · exit 0");
    expect(rows[3]).toBe("journal.ts 3986b");
    expect(rows[4]).toBe("spec.md 14.1k");
    expect(rows[5]).toBe("README.md 8.7k");
  });

  it("spends the budget on lines and keeps the newest of a long card", () => {
    const rows = barRows({ lines: [ran], rows: 2, mode: "nu" }, 60, plain);
    const body = rows.slice(1, -1);

    expect(body).toEqual(["spec.md 14.1k", "README.md 8.7k"]);
    expect(rows.at(-1)).toBe(BAR_KEYS);
  });

  it("says why a row waits, and never names an exit", () => {
    const rows = barRows({ lines: [waits], rows: 6, mode: "nu" }, 60, plain);

    expect(rows).toContain("waits · why");
    expect(rows).not.toContain("exit");
  });

  it("shows the exit a row ran with", () => {
    const rows = barRows(
      { lines: [{ ...ran, exit: 2 }], rows: 6, mode: "nu" },
      60,
      plain,
    );

    expect(rows[2]).toBe("ran · exit 2");
  });

  it("keeps a long scope inside the width", () => {
    const scope = Array.from(
      { length: 20 },
      (_value, index) => `frame${index}`,
    );
    const frame: BarFrame = {
      lines: [{ ...ran, scope }],
      rows: 6,
      mode: "nu",
    };

    for (const row of barRows(frame, 40, plain)) {
      expect(visibleWidth(row)).toBeLessThanOrEqual(40);
    }
  });
});

describe("bar frame in each mode", () => {
  it("is short in chat mode: no block list, no nu hint", () => {
    const rows = barRows({ lines, rows: 8, mode: "chat" }, 60, plain);

    expect(rows.length).toBeLessThan(barRows(nuFrame, 60, plain).length);
    expect(rows).toEqual([]);
    expect(rows.join("\n")).not.toContain("esc agent");
  });

  it("is tall in nu mode: the rule, the cards, the verbs", () => {
    const frame: BarFrame = { lines: [ran, waits], rows: 8, mode: "nu" };
    const rows = barRows(frame, 60, plain);

    expect(rows.length).toBeGreaterThan(4);
    expect(rows.at(-1)).toBe(BAR_KEYS);
  });

  it("follows the mode the state holds now, not the one it was built with", () => {
    const state: BarFrame = { lines, rows: 6, mode: "nu" };
    const bar = barComponent(state, plain);

    expect(bar.render(60).length).toBeGreaterThan(2);

    state.mode = "chat";

    expect(bar.render(60)).toEqual([]);
  });
});
