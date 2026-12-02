import { CARD_MAX_BYTES, capCard, keepBothEnds } from "./cut";

describe("keepBothEnds", () => {
  const limits = { maxBytes: 200, maxLines: 10, id: "7" };

  it("keeps a short answer whole", () => {
    const cut = keepBothEnds("1\n2\n3", limits);

    expect(cut.truncated).toBe(false);
    expect(cut.content).toBe("1\n2\n3");
    expect(cut.outputLines).toBe(3);
    expect(cut.totalLines).toBe(3);
  });

  it("keeps the first lines and the last, and marks where the rest went", () => {
    const text = Array.from({ length: 100 }, (_, i) => `${i}`).join("\n");
    const cut = keepBothEnds(text, limits);
    const rows = cut.content.split("\n");

    expect(cut.truncated).toBe(true);
    expect(rows[0]).toBe("0");
    expect(rows.slice(0, 5)).toEqual(["0", "1", "2", "3", "4"]);
    expect(rows[rows.length - 1]).toBe("99");
    expect(cut.content).toContain("… 90 lines hidden, recall 7 …");
    expect(cut.totalLines).toBe(100);
    expect(cut.outputLines).toBe(10);
  });

  it("holds a listing's hits at the top, where they are", () => {
    const rows = [
      "hit-a",
      "hit-b",
      ...Array.from({ length: 40 }, (_, i) => `noise-${i}`),
    ];
    const cut = keepBothEnds(rows.join("\n"), limits);

    expect(cut.content.startsWith("hit-a\nhit-b\n")).toBe(true);
  });

  it("holds a program's error at the bottom, where it is", () => {
    const rows = [
      ...Array.from({ length: 60 }, (_, i) => `step ${i}`),
      "error: it failed",
    ];
    const cut = keepBothEnds(rows.join("\n"), limits);

    expect(cut.content.endsWith("error: it failed")).toBe(true);
  });

  it("cuts inside one long line when the line alone is too big", () => {
    const text = `start-${"x".repeat(400)}-end`;
    const cut = keepBothEnds(text, { maxBytes: 100, maxLines: 10, id: "8" });

    expect(cut.truncated).toBe(true);
    expect(cut.content.startsWith("start-")).toBe(true);
    expect(cut.content.trimEnd().endsWith("-end")).toBe(true);
    expect(cut.content).toMatch(/… .+ hidden, recall 8 …/);
    expect(Buffer.byteLength(cut.content)).toBeLessThanOrEqual(130);
  });
});

describe("capCard", () => {
  it("keeps a card under the cap whole", () => {
    expect(capCard("2")).toBe("2");
  });

  it("keeps the head and the tail of a runaway answer, and says what went", () => {
    const line = `${"y".repeat(99)}\n`;
    const text = line.repeat(Math.ceil((CARD_MAX_BYTES * 2) / line.length));

    const card = capCard(text);

    expect(Buffer.byteLength(card)).toBeLessThanOrEqual(CARD_MAX_BYTES + 100);
    expect(card.startsWith("y".repeat(99))).toBe(true);
    expect(card.trimEnd().endsWith("y".repeat(99))).toBe(true);
    // Cut on a line break: every row is one whole line, and one row is the mark.
    const rows = card.split("\n").filter(Boolean);
    expect(rows.filter((row) => row !== "y".repeat(99))).toEqual([
      expect.stringMatching(/bytes dropped/),
    ]);
  });
});
