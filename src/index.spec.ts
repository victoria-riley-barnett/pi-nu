import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, vi } from "vitest";

import { bashismHints, repairOf, truncateBashToolOutput } from "./index";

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

describe("bashismHints", () => {
  it("names the Nushell form of a bash redirection", () => {
    expect(bashismHints("ls ~/.config 2>/dev/null")).toEqual([
      expect.stringContaining("err>"),
    ]);
  });

  it("names the Nushell form of a bash and-list", () => {
    expect(bashismHints("pnpm test && pnpm lint")).toEqual([
      expect.stringContaining("`;`"),
    ]);
  });

  it("stays quiet for a Nushell command", () => {
    expect(bashismHints("ls | where size > 1kb")).toEqual([]);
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
});
