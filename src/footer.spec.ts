import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";

import {
  contextBar,
  type FooterFacts,
  footerRows,
  measure,
  type Paint,
  tokens,
  windowSize,
} from "./footer";

/** No color, so an expectation reads as the text a person sees. */
const plain: Paint = (_color, text) => text;

/** Color as a tag, so an expectation can name the token that was asked for. */
const mark: Paint = (color, text) => `[${color}]${text}`;

const facts: FooterFacts = {
  cwd: "/Users/v/projects/tech/pi-nu",
  home: "/Users/v",
  branch: "main",
  session: "outline-work",
  usage: {
    input: 144_000,
    output: 58_000,
    cacheRead: 9_500_000,
    cacheWrite: 0,
    cost: 0.17,
  },
  cacheHit: 99.7,
  context: { percent: 13.1, contextWindow: 1_000_000 },
  model: "deepseek-flash",
  thinking: "high",
  rex: "drifting-river",
};

const rows = (over: Partial<FooterFacts>, width = 100) =>
  footerRows({ ...facts, ...over }, width, plain);

describe("tokens", () => {
  it("keeps a small count whole and shortens a large one", () => {
    expect(tokens(999)).toBe("999");
    expect(tokens(9500)).toBe("9.5k");
    expect(tokens(144_000)).toBe("144k");
    expect(tokens(9_500_000)).toBe("9.5M");
  });

  it("drops the zero on a window", () => {
    expect(windowSize(1_000_000)).toBe("1M");
    expect(windowSize(200_000)).toBe("200k");
  });
});

describe("contextBar", () => {
  it("fills a cell per fifth", () => {
    expect(contextBar(0, plain)).toBe("░░░░░");
    expect(contextBar(13.1, plain)).toBe("█░░░░");
    expect(contextBar(50, plain)).toBe("███░░");
    expect(contextBar(100, plain)).toBe("█████");
  });

  it("says nothing rather than guess", () => {
    expect(contextBar(null, plain)).toBe("░░░░░");
  });
});

describe("measure", () => {
  it("sums every entry that reports usage", () => {
    const entries = [
      {
        type: "message",
        message: {
          role: "assistant",
          usage: {
            input: 100,
            output: 20,
            cacheRead: 900,
            cost: { total: 0.01 },
          },
        },
      },
      {
        type: "usage",
        usage: { input: 10, output: 5, cost: { total: 0.002 } },
      },
      {
        type: "message",
        message: { role: "toolResult", usage: { input: 1, output: 1 } },
      },
    ];

    const { usage, cacheHit } = measure(entries);

    expect(usage).toEqual({
      input: 111,
      output: 26,
      cacheRead: 900,
      cacheWrite: 0,
      cost: 0.012,
    });
    expect(cacheHit).toBeCloseTo(90, 5);
  });

  it("takes the cache hit from the last assistant message only", () => {
    const entries = [
      {
        type: "message",
        message: { role: "assistant", usage: { input: 100, cacheRead: 0 } },
      },
      {
        type: "message",
        message: { role: "assistant", usage: { input: 10, cacheRead: 990 } },
      },
    ];

    expect(measure(entries).cacheHit).toBeCloseTo(99, 5);
  });

  it("answers no rate before the first prompt", () => {
    expect(measure([]).cacheHit).toBeNull();
  });
});

describe("footerRows", () => {
  it("draws two rows that fill the width", () => {
    const drawn = rows({}, 100);

    expect(drawn).toHaveLength(2);
    expect(drawn.map(visibleWidth)).toEqual([100, 100]);
  });

  it("names what the letters stood for", () => {
    const [place, cost] = rows({}, 100);

    expect(place).toContain("~/projects/tech/pi-nu");
    expect(place).toContain("main");
    expect(place).toContain("outline-work");
    expect(cost).toContain("↑144k ↓58k");
    expect(cost).toContain("cache 99.7%");
    expect(cost).toContain("$0.170");
    expect(cost).toContain("ctx 13%/1M");
    expect(cost).not.toContain("CH");
    expect(cost).not.toContain("R9.5M");
  });

  it("keeps the model on the right of the rail", () => {
    const [, cost] = rows({}, 100);

    expect(cost.trimEnd().endsWith("deepseek-flash • high")).toBe(true);
  });

  it("puts the rex session where the eye lands first", () => {
    expect(rows({}, 100)[0]).toContain("rex drifting-river");
    expect(rows({ rex: null }, 100)[0]).not.toContain("rex");
  });

  it("says the name once when the session takes the rex label", () => {
    const place = rows({ session: "drifting-river" }, 100)[0];

    expect(place.match(/drifting-river/g)).toHaveLength(1);
    expect(place).toContain("rex drifting-river");
  });

  it("hides the sum until something is spent", () => {
    const [, cost] = rows(
      {
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        cacheHit: null,
      },
      100,
    );

    expect(cost).not.toContain("$");
    expect(cost).not.toContain("cache");
    expect(cost).toContain("ctx");
  });

  it("drops the words at 62 before it drops a number", () => {
    const tight = rows({}, 62)[1];

    expect(tight).toContain("99.7%");
    expect(tight).toContain("$0.170");
    expect(tight).toContain("13%/1M");
    expect(tight).not.toContain("cache");
    expect(tight).not.toContain("ctx");
  });

  it("keeps cache, cost and context together in a 55 cell pane", () => {
    const rail = rows({}, 55)[1];

    expect(rail).toContain("99.7%");
    expect(rail).toContain("$0.170");
    expect(rail).toContain("13%/1M");
  });

  it("drops the tokens first, so the cost survives the narrowest pane", () => {
    const rail = rows({}, 55)[1];

    expect(rail).not.toContain("↑");
    expect(rail).toContain("$0.170");
  });

  it("gives up the cost and the cache before the context", () => {
    const narrow = rows({}, 38).join(" ");

    expect(narrow).toContain("13%/1M");
    expect(narrow).not.toContain("$0.170");
    expect(narrow).not.toContain("99.7%");
  });

  it("drops the rex chip rather than cut it to a typo", () => {
    const place = rows({}, 62)[0];

    expect(place).toContain("~/projects/tech/pi-nu");
    expect(place).not.toContain("rex");
  });

  it("stays two rows of the terminal's width at any width", () => {
    for (const width of [12, 20, 33, 60, 80, 120, 200]) {
      const drawn = rows({}, width);

      expect(drawn).toHaveLength(2);
      expect(drawn.every((row) => visibleWidth(row) <= width)).toBe(true);
    }
  });

  it("paints the context red near the wall and yellow past half", () => {
    // Wide, because a marked string is longer than the colors it stands for.
    const near = footerRows(
      { ...facts, context: { percent: 95, contextWindow: 1_000_000 } },
      160,
      mark,
    )[1];
    const mid = footerRows(
      { ...facts, context: { percent: 80, contextWindow: 1_000_000 } },
      160,
      mark,
    )[1];

    expect(near).toContain("[error]95%");
    expect(mid).toContain("[warning]80%");
  });

  it("paints a cache that holds as good news", () => {
    const good = footerRows({ ...facts, cacheHit: 99.7 }, 160, mark)[1];
    const poor = footerRows({ ...facts, cacheHit: 12 }, 160, mark)[1];

    expect(good).toContain("[success]99.7%");
    expect(poor).toContain("[warning]12.0%");
  });

  it("borrows the same rows for the repl", () => {
    const [place, cost] = rows(
      {
        repl: {
          cwd: "/Users/v/projects/tech/pi-nu",
          blocks: 8,
          message: "1 problem",
          keys: "enter run · :send · :q",
        },
      },
      100,
    );

    expect(place).toContain("nu ~/projects/tech/pi-nu");
    expect(place).toContain("8 blocks");
    expect(place).toContain("1 problem");
    expect(place).toContain("rex drifting-river");
    expect(cost).toContain("enter run");
    expect(cost).not.toContain("deepseek-flash");
  });
});
