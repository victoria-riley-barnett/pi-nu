import { describe, expect, it } from "vitest";

import { formatScope, nearestNames } from "./scope";

describe("the neighbourhood of a name", () => {
  const names = ["open", "ls", "where", "select", "sort-by", "to nuon"];

  it("finds the name a wrong one was reaching for", () => {
    expect(nearestNames("opne", names)).toEqual(["open"]);
  });

  it("finds a prefix that lost its second half", () => {
    expect(nearestNames("whe", names)).toContain("where");
  });

  it("names nothing when nothing is near", () => {
    expect(nearestNames("kubernetes", names)).toEqual([]);
  });

  it("bounds the environment rather than dumping it", () => {
    const text = formatScope(
      [
        { name: "open", kind: "command" },
        { name: "ls", kind: "alias" },
      ],
      ["big-files"],
    );

    expect(text).toContain("2 names in scope");
    expect(text).toContain("jets: big-files");
    expect(text).toContain("open");
  });
});
