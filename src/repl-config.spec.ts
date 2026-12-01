import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const exec = promisify(execFile);
const config = fileURLToPath(new URL("../nu/repl.nu", import.meta.url));

/** Renders one value with the shipped REPL config, as pi does for one line. */
async function show(command: string, budget: number) {
  const { stdout } = await exec("nu", ["--config", config, "-c", command], {
    env: { ...process.env, PI_NU_REPL_BUDGET: String(budget) },
    cwd: tmpdir(),
  });

  return stdout.trimEnd();
}

async function hasNuShell() {
  try {
    await exec("nu", ["--version"]);

    return true;
  } catch {
    return false;
  }
}

describe("repl config", () => {
  it("draws a table that fits the panel", async () => {
    if (!(await hasNuShell())) {
      return;
    }

    const output = await show(
      "[[name type]; [LICENSE file] [README.md file] [biome.json file]]",
      20,
    );

    expect(output).toContain("╭");
    expect(output).toContain("LICENSE");
  }, 30_000);

  it("draws one NUON value per line when the table is taller than the panel", async () => {
    if (!(await hasNuShell())) {
      return;
    }

    const output = await show(
      "[[name type]; [LICENSE file] [README.md file] [biome.json file]]",
      3,
    );
    const lines = output.split("\n");

    expect(output).not.toContain("╭");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^\{name: /);
  }, 30_000);

  it("keeps a short table even with a small panel", async () => {
    if (!(await hasNuShell())) {
      return;
    }

    const output = await show("[[name type]; [LICENSE file]]", 8);

    expect(output).toContain("╭");
  }, 30_000);

  it("writes a table block as one record a line", async () => {
    if (!(await hasNuShell())) {
      return;
    }

    const path = join(mkdtempSync(join(tmpdir(), "nu-block-")), "blocks.nuon");
    const { stdout } = await exec(
      "nu",
      [
        "--config",
        config,
        "-c",
        '[[name size]; [a 3] ["b c" 12]] | block "files" --kind table',
      ],
      { env: { ...process.env, PI_NU_BLOCKS: path }, cwd: tmpdir() },
    );
    const row = JSON.parse(readFileSync(path, "utf-8").trim());

    expect(stdout.trim()).toBe(row.id);
    expect(row.kind).toBe("table");
    expect(row.body.split("\n")).toHaveLength(2);
    expect(row.body).toMatch(/^\{name: a, size: 3\}/);
  }, 30_000);
});
