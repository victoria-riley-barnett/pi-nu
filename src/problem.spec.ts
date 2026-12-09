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

  it("says what nu refused, what would have worked, and where", () => {
    const text = formatProblem({
      kind: "nu",
      thing: "nu cannot add an int and a string",
      wanted: "1 + 1",
      at: "1:15",
    });

    expect(text).toBe(
      [
        "(problem nu",
        '  (thing "nu cannot add an int and a string")',
        '  (wanted "1 + 1")',
        '  (at "1:15")',
        ")",
      ].join("\n"),
    );
  });

  it("keeps the check shape when only a thing is known", () => {
    const text = formatProblem({
      kind: "nu",
      thing: "unexpected end of input",
    });

    expect(text).toBe(
      ["(problem nu", '  (thing "unexpected end of input")', ")"].join("\n"),
    );
  });

  it("is quiet when there is no neighbour worth naming", () => {
    expect(nearLine({ kind: "exit", code: 1 })).toBe("");
    expect(nearLine({ kind: "nu", thing: "no" })).toBe("");
  });

  it("names how to read a code that came with no output", () => {
    // A failed `rg` or `cd` printed nothing, so the recorded answer was
    // `(problem exit (code 1))` and nothing more.
    const text = formatProblem({
      kind: "exit",
      code: 1,
      wanted:
        "`^cmd | complete` gives the exit code as a value; `ignore` drops it.",
    });

    expect(text).toBe(
      [
        "(problem exit",
        "  (code 1)",
        '  (wanted "`^cmd | complete` gives the exit code as a value; `ignore` drops it.")',
        ")",
      ].join("\n"),
    );
  });

  it("keeps the code alone when no wanted was named", () => {
    expect(formatProblem({ kind: "exit", code: 2 })).toBe(
      ["(problem exit", "  (code 2)", ")"].join("\n"),
    );
  });

  it("drops a field the run left without a string", () => {
    // Recorded answer to `nu /Users/v/corpus-triage/triage.nu`:
    //   (problem nu
    //     (thing undefined)
    //     (at "8:15")
    //   )
    const text = formatProblem({
      kind: "nu",
      thing: undefined as unknown as string,
      at: "8:15",
    });

    expect(text).toBe(["(problem nu", '  (at "8:15")', ")"].join("\n"));
    expect(text).not.toContain("undefined");
  });
});
