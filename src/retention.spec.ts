import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_RETENTION,
  pidAlive,
  pruneAgentFiles,
  pruneReports,
  pruneState,
  trimRate,
} from "./retention";

function scratch() {
  return mkdtempSync(join(tmpdir(), "pi-nu-retention-"));
}

describe("pruneAgentFiles", () => {
  it("removes the name of a process that is gone and keeps a live one", () => {
    const dir = scratch();
    writeFileSync(join(dir, "11.agent"), "lead\n");
    writeFileSync(join(dir, "22.agent"), "scout\n");
    writeFileSync(join(dir, "notes.txt"), "keep me\n");

    const removed = pruneAgentFiles(dir, (pid) => pid === 22);

    expect(removed).toEqual(["11.agent"]);
    expect(readdirSync(dir).sort()).toEqual(["22.agent", "notes.txt"]);
  });

  it("finds nothing in a directory that does not exist", () => {
    expect(pruneAgentFiles(join(scratch(), "absent"))).toEqual([]);
  });
});

describe("pruneReports", () => {
  it("keeps the newest reports and removes the rest", () => {
    const dir = scratch();
    const folder = join(dir, "subagents");
    mkdirSync(folder);
    writeFileSync(join(folder, "old.md"), "old\n");

    for (const name of ["a", "b", "c"]) {
      writeFileSync(join(folder, `${name}.md`), `${name}\n`);
    }

    const removed = pruneReports(dir, 2);

    expect(removed.length).toBe(2);
    expect(removed).toContain("old.md");
    expect(readdirSync(folder).length).toBe(2);
  });

  it("keeps every report while the count is under the bound", () => {
    const dir = scratch();
    const folder = join(dir, "subagents");
    mkdirSync(folder);
    writeFileSync(join(folder, "one.md"), "1\n");

    expect(pruneReports(dir, 50)).toEqual([]);
    expect(readdirSync(folder)).toEqual(["one.md"]);
  });
});

describe("trimRate", () => {
  it("keeps the newest lines and a trailing newline", () => {
    const dir = scratch();
    const file = join(dir, "rate.jsonl");
    writeFileSync(file, "1\n2\n3\n4\n5\n");

    expect(trimRate(dir, 3)).toBe(2);
    expect(readFileSync(file, "utf-8")).toBe("3\n4\n5\n");
  });

  it("leaves a short ledger alone, torn last line and all", () => {
    const dir = scratch();
    const file = join(dir, "rate.jsonl");
    writeFileSync(file, '1\n2\n{"ts":');

    expect(trimRate(dir, 5)).toBe(0);
    expect(readFileSync(file, "utf-8")).toBe('1\n2\n{"ts":');
  });

  it("reads a missing ledger as nothing to trim", () => {
    expect(trimRate(scratch(), 10)).toBe(0);
  });
});

describe("pruneState", () => {
  it("walks all three stores in one pass and uses the default bounds", () => {
    const dir = scratch();
    const folder = join(dir, "subagents");
    mkdirSync(folder);
    writeFileSync(join(dir, "99.agent"), "lead\n");
    writeFileSync(join(folder, "job.md"), "report\n");
    writeFileSync(join(dir, "rate.jsonl"), "1\n2\n3\n");

    const pruned = pruneState(dir, { reports: 50, rateLines: 2 }, () => false);

    expect(pruned.agents).toEqual(["99.agent"]);
    expect(pruned.reports).toEqual([]);
    expect(pruned.rateLines).toBe(1);
    expect(DEFAULT_RETENTION).toEqual({ reports: 50, rateLines: 2000 });
  });

  it("names a live pid, so a running session keeps its file", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2 ** 22 + 12345)).toBe(false);
  });
});
