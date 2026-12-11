import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, vi } from "vitest";

import {
  callLine,
  DEFAULT_TIMEOUT_SECONDS,
  exitProblem,
  getStateDir,
  repairOf,
  tagOf,
  truncateBashToolOutput,
  withdrawBuiltinShells,
} from "./index";
import { formatProblem } from "./problem";

describe("the row pi draws", () => {
  it("names the tool once, then the line", () => {
    expect(callLine({ command: "ls | length" })).toBe("nu  ls | length");
  });

  it("names the mode when it is not a run", () => {
    expect(callLine({ command: "ls", mode: "check" })).toBe("nu  check  ls");
  });

  it("keeps a program of several lines on one row", () => {
    expect(callLine({ command: "cd /tmp\nls" })).toBe("nu  cd /tmp ; ls");
  });

  it("names the answer by its id alone, so the line above is not repeated", () => {
    expect(tagOf("nu:12  run  ls | length")).toBe("nu:12");
  });

  it("keeps a first line that carries no id", () => {
    expect(tagOf("the whole answer")).toBe("the whole answer");
  });
});

describe("DEFAULT_TIMEOUT_SECONDS", () => {
  it("bounds a line that names no timeout", () => {
    expect(DEFAULT_TIMEOUT_SECONDS).toBe(120);
  });
});

describe("withdrawBuiltinShells", () => {
  it("keeps only nu, so the model reads the shell it can use", () => {
    const setActiveTools = vi.fn();
    const pi = {
      getActiveTools: () => ["read", "bash", "edit", "powershell", "nu"],
      setActiveTools,
    };

    withdrawBuiltinShells(pi as never);

    expect(setActiveTools).toHaveBeenCalledWith(["read", "edit", "nu"]);
  });
});

describe("getStateDir", () => {
  const made: Array<string> = [];

  afterEach(async () => {
    for (const dir of made.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  function state(cwd: string, sessionDir: string) {
    const dir = getStateDir({
      cwd,
      sessionManager: { getSessionDir: () => sessionDir },
    } as never);

    if (!sessionDir) {
      made.push(dir);
    }

    return dir;
  }

  it("answers the session's own directory when it has one", () => {
    expect(state("/tmp/one", "/state/here")).toBe("/state/here");
  });

  it("keeps one folder's saved `cd` away from another folder's run", () => {
    const one = state("/tmp/one", "");
    const two = state("/tmp/two", "");

    expect(one).not.toBe(two);
    expect(one).toContain("pi-nu-");
  });
});

describe("truncateBashToolOutput", () => {
  let tempDir: string | undefined;
  let stateDir: string | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();

    for (const dir of [tempDir, stateDir]) {
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }

    tempDir = undefined;
    stateDir = undefined;
  });

  it("keeps a long answer beside the session, not in the tree under work", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "nu-tool-cwd-"));
    stateDir = await mkdtemp(join(tmpdir(), "nu-tool-state-"));

    const lines = Array.from({ length: 4000 }, (_, i) => `${i}`);
    const output = lines.join("\n");
    const expectedPath = join(stateDir, "cards", "7.txt");
    const result = await truncateBashToolOutput(output, {
      cwd: tempDir,
      dir: stateDir,
      name: "7",
    });

    expect(result.truncated).toBe(true);
    // Both ends stay: the first rows and the last, never one half alone.
    expect(result.output.startsWith("0\n1\n2\n")).toBe(true);
    expect(result.output.trimEnd().endsWith("3999")).toBe(true);
    expect(result.output).toContain("recall 7");
    expect(result.problem).toMatchObject({
      kind: "truncated",
      path: "cards/7.txt",
    });
    await expect(readFile(expectedPath, "utf-8")).resolves.toBe(output);
  });

  it("keeps a short answer as a card too, so recall can give it back", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "nu-tool-cwd-"));
    stateDir = await mkdtemp(join(tmpdir(), "nu-tool-state-"));

    const result = await truncateBashToolOutput("2", {
      cwd: tempDir,
      dir: stateDir,
      name: "8",
    });

    expect(result.truncated).toBe(false);
    expect(result.path).toBe("cards/8.txt");
    await expect(
      readFile(join(stateDir, "cards", "8.txt"), "utf-8"),
    ).resolves.toBe("2");
  });
});

describe("repairOf", () => {
  it("returns the line to copy, not only the words", () => {
    expect(repairOf("pnpm test && pnpm lint")?.line).toBe(
      "pnpm test ; pnpm lint",
    );
  });

  it("puts both streams in one place the Nushell way", () => {
    expect(repairOf("pnpm test 2>&1")?.line).toBe("pnpm test out+err>");
  });

  it("keeps a plain redirect alone", () => {
    expect(repairOf("ls > out.txt")).toBeNull();
    expect(repairOf("out+err> log.txt")).toBeNull();
  });

  it("writes a print where bash wrote echo", () => {
    expect(repairOf("cd /tmp; echo hi")?.line).toBe("cd /tmp; print hi");
    expect(repairOf("echo hi")?.line).toBe("print hi");
  });

  it("drops the -p that Nushell's mkdir does not take", () => {
    expect(repairOf("mkdir -p out/deep")?.line).toBe("mkdir out/deep");
  });

  it("sets an environment variable the Nushell way", () => {
    expect(repairOf("export FOO=bar && ls")?.line).toBe(
      '$env.FOO = "bar" ; ls',
    );
  });

  it("keeps the quotes of an exported value", () => {
    expect(repairOf('export FOO="bar baz"')?.line).toBe('$env.FOO = "bar baz"');
  });

  it("reads the exit code from the variable Nushell keeps", () => {
    expect(repairOf("ls; echo $?")?.line).toBe("ls; print $env.LAST_EXIT_CODE");
  });

  it("names every habit it found, one hint each", () => {
    expect(repairOf("mkdir -p a && echo hi")?.hints).toHaveLength(2);
  });

  it("keeps a print and a name that holds echo alone", () => {
    expect(repairOf("print 'echo'")).toBeNull();
    expect(repairOf("ls | where name == echo")).toBeNull();
  });

  // Recorded answer for `rg -n 'bashism' src/statements.ts | head -40`, exit 1
  // with nothing on either stream: `(problem exit (code 1))` and no more.
  it("names how to read a code when the failed line printed nothing", () => {
    const text = formatProblem(exitProblem(1, ""));

    expect(text).toBe(
      [
        "(problem exit",
        "  (code 1)",
        '  (wanted "`^cmd | complete` gives the exit code as a value; `ignore` drops it.")',
        ")",
      ].join("\n"),
    );
  });

  it("keeps the code alone when the failed line printed something", () => {
    expect(formatProblem(exitProblem(1, "error: no such file"))).toBe(
      ["(problem exit", "  (code 1)", ")"].join("\n"),
    );
  });

  it("reads a range of a string the way Nushell does", () => {
    // Recorded line: `... | each {|l| $l | str slice 11..160}` -> exit 1,
    // "x Extra positional argument." at 1:16.
    const repair = repairOf("$l | str slice 11..160");

    expect(repair?.line).toBe("$l | str substring 11..160");
    expect(repair?.hints).toEqual([expect.stringContaining("str substring")]);
  });

  it("cuts a string to its first N characters the Nushell way", () => {
    // Recorded line: `print ($j | last 1 | str truncate 200)` -> exit 1,
    // "x Extra positional argument." at 1:16.
    const repair = repairOf("print ($j | last 1 | str truncate 200)");

    expect(repair?.line).toBe("print ($j | last 1 | str substring 0..200)");
    expect(repair?.hints).toEqual([expect.stringContaining("0..N")]);
  });

  it("loops with for, not with foreach", () => {
    // Recorded line: `foreach f in $fs { print $"=== ($f)" ... }` -> exit 1,
    // "x External command failed" with "Command `foreach` not found".
    const repair = repairOf("foreach f in [1] { print $f }");

    expect(repair?.line).toBe("for f in [1] { print $f }");
    expect(repair?.hints).toEqual([expect.stringContaining("`for x in")]);
  });

  it("sorts a table by a column with sort-by", () => {
    // Recorded answer to `ls | sort name`: "x Extra positional argument."
    // and "wanted list<any> -> list<any> | sort [-r|--reverse] ..." at 1:11.
    const repair = repairOf("ls | sort name");

    expect(repair?.line).toBe("ls | sort-by name");
    expect(repair?.hints).toEqual([expect.stringContaining("sort-by COLUMN")]);
  });

  it("leaves sort -r, which takes no column, as it is", () => {
    expect(repairOf("ls | sort -r")).toBeNull();
    expect(repairOf("ls | sort --reverse")).toBeNull();
    expect(repairOf("ls | sort")).toBeNull();
  });

  it("ignores a habit inside a single-quoted span", () => {
    // A session wrote `^bash -c 'cat /tmp/x; sleep 20'`; the `;` is bash's.
    expect(repairOf("^bash -c 'cat x; sleep 20 && exit 1'")).toBeNull();
    expect(repairOf("rg 'a && b' src")).toBeNull();
  });

  it("ignores a habit inside a double-quoted span", () => {
    expect(repairOf('print "a && b"')).toBeNull();
    expect(repairOf('print "[2]>&1"')).toBeNull();
  });

  it("ignores a habit inside a raw string", () => {
    expect(repairOf("print r#'a && b'#")).toBeNull();
  });

  it("rewrites the code and never the quoted span beside it", () => {
    expect(repairOf("^bash -c 'exit 1' 2>&1")?.line).toBe(
      "^bash -c 'exit 1' out+err>",
    );
  });
});
