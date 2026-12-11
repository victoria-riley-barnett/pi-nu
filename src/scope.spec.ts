import { describe, expect, it } from "vitest";

import { formatProblem, type Problem } from "./problem";
import {
  formatDescription,
  formatScope,
  formatSearch,
  lineWordCommand,
  nearestNames,
  paramOf,
  sigOf,
} from "./scope";

/** The shape nu answers for `sort-by`, trimmed to the fields the line uses. */
const SORT_BY = {
  name: "sort-by",
  category: "filters",
  description: "Sort by the given cell path or closure.",
  signatures: [
    {
      shape: "list<any>",
      params: [
        {
          parameter_name: "comparator",
          parameter_type: "rest",
          syntax_shape: "oneof<cell-path, closure(any)>",
          short_flag: null,
          is_optional: true,
        },
        {
          parameter_name: "reverse",
          parameter_type: "switch",
          syntax_shape: null,
          short_flag: "r",
          is_optional: true,
        },
        {
          parameter_name: "ignore-case",
          parameter_type: "switch",
          syntax_shape: null,
          short_flag: "i",
          is_optional: true,
        },
        {
          parameter_name: null,
          parameter_type: "output",
          syntax_shape: "list<any>",
          short_flag: null,
          is_optional: false,
        },
      ],
    },
  ],
  examples: [{ example: "ls | sort-by modified" }],
};

describe("a parameter as the line writes it", () => {
  it("spreads a rest parameter, and brackets an optional one", () => {
    expect(
      paramOf({
        parameter_name: "comparator",
        parameter_type: "rest",
        is_optional: true,
      }),
    ).toBe("...comparator");
  });

  it("brackets a required positional without any brackets of its own", () => {
    expect(
      paramOf({
        parameter_name: "file",
        parameter_type: "positional",
        is_optional: false,
      }),
    ).toBe("<file>");
  });

  it("carries both spellings of a switch", () => {
    expect(
      paramOf({
        parameter_name: "reverse",
        parameter_type: "switch",
        short_flag: "r",
      }),
    ).toBe("[-r|--reverse]");
  });

  it("writes nothing for the result shape, which is no argument", () => {
    expect(paramOf({ parameter_name: null, parameter_type: "output" })).toBe(
      "",
    );
  });
});

describe("the signature of a command", () => {
  it("names the shapes, the call, and every flag", () => {
    expect(sigOf(SORT_BY, SORT_BY.signatures[0])).toBe(
      "list<any> -> list<any> | sort-by ...comparator [-r|--reverse] [-i|--ignore-case]",
    );
  });
});

describe("one name, answered by shape", () => {
  it("answers a command with its signature, an example, and the page to read next", () => {
    const text = formatDescription("sort-by", {
      command: [SORT_BY],
      alias: [],
      variable: [],
      external: [],
    });

    expect(text).toContain('(name "sort-by")');
    expect(text).toContain("(sig list<any> -> list<any> | sort-by");
    expect(text).toContain('(case "ls | sort-by modified")');
    expect(text).toContain('(see "help sort-by")');
  });

  it("answers a program by where it sits and the line that asks it", () => {
    const text = formatDescription("git", {
      command: [],
      alias: [],
      variable: [],
      external: [{ command: "git", path: "/usr/bin/git", type: "external" }],
    });

    expect(text).toContain('(external git (at "/usr/bin/git")');
    expect(text).toContain('(ask "git --help")');
  });

  it("answers a custom command as a command, though `which` names its file", () => {
    const text = formatDescription("recall", {
      command: [{ name: "recall", signatures: [] }],
      alias: [],
      variable: [],
      external: [
        { command: "recall", path: "/repo/nu/agent.nu", type: "custom" },
      ],
    });

    expect(text).toContain("(command recall)");
    expect(text).not.toContain("(external");
  });

  it("answers a word with the names that mention it", () => {
    const text = formatSearch("sort", {
      command: [SORT_BY],
      alias: [],
      variable: [],
      external: [],
    });

    expect(text).toContain('(describe "sort")');
    expect(text).toContain("(here sort-by filters");
  });
});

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

describe("a pi line word, answered as the nu command", () => {
  const names = ["open", "ls", "where", "select", "sort-by", "to nuon"];

  it("answers `ls | markdown` with `to md`, and no near list of strangers", () => {
    const problem: Problem = {
      kind: "unbound",
      name: "markdown",
      near: nearestNames("markdown", names),
    };

    // The answer to `ls | markdown` in nu 0.117, verbatim.
    expect(formatProblem(problem)).toBe(
      `(problem unbound
  (name "markdown")
  (near "to md")
)`,
    );
  });

  it("names the same command whatever the scope holds", () => {
    // The words are pi's, so the answer does not wait on a warm scope.
    const words = {
      count: "length",
      group: "group-by",
      markdown: "to md",
      show: "to nuon",
      text: "to text",
    };

    for (const [word, command] of Object.entries(words)) {
      expect(nearestNames(word, [])).toEqual([command]);
    }
  });

  it("answers `outline` with pi's mode, which is no nu command", () => {
    expect(nearestNames("outline", names)).toEqual(["outline"]);
  });

  it("keeps the neighbours when the word is not the line's", () => {
    // A line word takes the whole word: half of one is still a misspelling.
    expect(lineWordCommand("markdow")).toBeNull();
    expect(nearestNames("opne", names)).toEqual(["open"]);
    expect(nearestNames("kubernetes", names)).toEqual([]);
  });
});
