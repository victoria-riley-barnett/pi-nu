import { describe, expect, it } from "vitest";

import { formatProblem, nearLine, type Problem } from "./problem";

describe("a refusal as a value", () => {
  it("names the fault and the line to write next", () => {
    const text = formatProblem({
      kind: "bashism",
      hint: "Nushell joins commands with `;`, not `&&`.",
      line: "pnpm test ; pnpm lint",
    });

    expect(text).toBe(
      [
        "(problem bashism",
        '  (hint "Nushell joins commands with `;`, not `&&`.")',
        '  (line "pnpm test ; pnpm lint")',
        ")",
      ].join("\n"),
    );
  });

  it("carries the neighbours a wrong name was reaching for", () => {
    const problem: Problem = {
      kind: "unbound",
      name: "opne",
      near: ["open", "on", "oepn"],
    };

    expect(formatProblem(problem)).toContain('(near "open" "on" "oepn")');
    expect(nearLine(problem)).toBe("scope: open, on, oepn");
  });

  it("says where a long answer is kept, and how much was shown", () => {
    const text = formatProblem({
      kind: "truncated",
      path: "nu-output/7.txt",
      lines: "2000/9000",
      bytes: "50.0KB/220.1KB",
    });

    expect(text).toContain('(path "nu-output/7.txt")');
    expect(text).toContain('(lines "2000/9000")');
  });

  it("is quiet when there is no neighbour worth naming", () => {
    expect(nearLine({ kind: "exit", code: 1 })).toBe("");
  });
});
