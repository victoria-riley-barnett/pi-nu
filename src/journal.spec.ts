import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  expandJet,
  type Jet,
  Journal,
  jetNameProblem,
  jetNames,
} from "./journal";

describe("the journal", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  async function journal() {
    dir = await mkdtemp(join(tmpdir(), "nu-journal-"));
    return { journal: new Journal(dir), dir };
  }

  it("keeps one row per call, and the ids never repeat", async () => {
    const { journal: kept } = await journal();

    kept.append({
      id: kept.nextId(),
      at: 1,
      by: "agent",
      mode: "run",
      cwd: "/tmp",
      text: "ls",
      term: [["ls"]],
      exit: 0,
      bytes: 2,
    });
    kept.append({
      id: kept.nextId(),
      at: 2,
      by: "agent",
      mode: "run",
      cwd: "/tmp",
      text: "pwd",
      term: [["pwd"]],
      exit: 0,
      bytes: 4,
    });

    expect(kept.rows().map((row) => row.id)).toEqual([1, 2]);
    expect(kept.nextId()).toBe(3);
  });

  it("hands out ids that two calls at once cannot share", async () => {
    const { journal: kept } = await journal();

    const ids = new Set([kept.nextId(), kept.nextId(), kept.nextId()]);

    expect(ids.size).toBe(3);
  });

  it("writes a file that nuon reads as well as json", async () => {
    const { journal: kept } = await journal();

    kept.append({
      id: 3,
      at: 1,
      by: "person",
      mode: "run",
      cwd: "/tmp",
      text: "ls | lines",
      term: [["ls", "lines"]],
      exit: 0,
      bytes: 9,
    });

    const text = await readFile(kept.path, "utf-8");

    expect(JSON.parse(text.trim())).toMatchObject({
      id: 3,
      text: "ls | lines",
    });
  });

  it("keeps a jet as a page with a history, newest in force", async () => {
    const { journal: kept } = await journal();
    const first: Jet = {
      name: "big-files",
      at: 1,
      by: "agent",
      cwd: "/tmp",
      text: "ls | where size > 1mb",
      term: [["ls", "where size > 1mb"]],
    };

    kept.keep(first);
    kept.keep({ ...first, at: 2, text: "ls | where size > 2mb" });

    expect(kept.jet("big-files")?.text).toBe("ls | where size > 2mb");
    expect(kept.jets()).toHaveLength(2);
    expect(jetNames(kept.jets())).toEqual(["big-files"]);
  });

  it("expands a kept name only as the whole first word", async () => {
    const { journal: kept } = await journal();
    kept.keep({
      name: "big-files",
      at: 1,
      by: "agent",
      cwd: "/tmp",
      text: "ls | where size > 1mb",
      term: [["ls", "where size > 1mb"]],
    });

    const jets = kept.jets();

    expect(expandJet("big-files", jets)?.text).toBe("ls | where size > 1mb");
    expect(expandJet("big-files 2mb", jets)?.text).toBe(
      "ls | where size > 1mb 2mb",
    );
    expect(expandJet("big-files-x", jets)).toBeNull();
    expect(expandJet("ls", jets)).toBeNull();
  });

  it("refuses a name that is not one word", () => {
    expect(jetNameProblem("big files")).toContain("one word");
    expect(jetNameProblem("big-files")).toBeNull();
  });
});
