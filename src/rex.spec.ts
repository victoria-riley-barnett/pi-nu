import { describe, expect, it } from "vitest";

import { labelOf, rexSessionLabel, sessionOf } from "./rex";

const blockJson = JSON.stringify({
  session_id: "session:01a22f8a-4065-7226-9b69-0f5733e84c0e",
  block: { block_id: "block:01a22f8a-4065-7309-bb01-cc2858bc919a" },
});
const sessionJson = JSON.stringify({
  session_id: "session:01a22f8a-4065-7226-9b69-0f5733e84c0e",
  label: "drifting-river",
});

describe("sessionOf", () => {
  it("reads the session a block belongs to", () => {
    expect(sessionOf(blockJson)).toBe(
      "session:01a22f8a-4065-7226-9b69-0f5733e84c0e",
    );
  });

  it("answers null for an answer that is not json", () => {
    expect(sessionOf("no rex here")).toBeNull();
  });
});

describe("labelOf", () => {
  it("reads the name a person gave the session", () => {
    expect(labelOf(sessionJson)).toBe("drifting-river");
  });

  it("answers null when the session has no label", () => {
    expect(labelOf(JSON.stringify({ session_id: "session:1" }))).toBeNull();
  });
});

describe("rexSessionLabel", () => {
  it("asks the block, then the session", async () => {
    const asked: string[][] = [];
    const label = await rexSessionLabel(
      { REX_BLOCK: "block:1" },
      async (args) => {
        asked.push(args);

        return args[0] === "block" ? blockJson : sessionJson;
      },
    );

    expect(label).toBe("drifting-river");
    expect(asked).toEqual([
      ["block", "inspect", "block:1", "--json"],
      [
        "session",
        "inspect",
        "session:01a22f8a-4065-7226-9b69-0f5733e84c0e",
        "--json",
      ],
    ]);
  });

  it("asks nothing when the pane is not in rex", async () => {
    let asked = 0;
    const label = await rexSessionLabel({}, async () => {
      asked += 1;

      return "";
    });

    expect(label).toBeNull();
    expect(asked).toBe(0);
  });

  it("stops when the block does not answer", async () => {
    const label = await rexSessionLabel(
      { REX_BLOCK: "block:1" },
      async () => "",
    );

    expect(label).toBeNull();
  });
});
