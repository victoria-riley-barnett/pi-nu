import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  DIGEST_BYTES,
  digestOf,
  expandJet,
  type Jet,
  Journal,
  type JournalRow,
  jetNameProblem,
  jetNames,
} from "./journal";

/** The row the spec draws: a call that ran, with a link to its answer. */
const RAN: JournalRow = {
  id: 7,
  at: 1764601200,
  by: "person",
  mode: "run",
  chat: "c3",
  scope: ["home", "pi-nu", "docs"],
  cwd: "/Users/v/projects/tech/pi-nu/docs",
  text: "ls | where size > 1kb",
  term: [["ls"], ["where", "size > 1kb"]],
  state: "ran",
  exit: 0,
  out: { session: "225efb", row: 7 },
  digest: "journal.ts 3986b · spec.md 14.1k · README.md 8.7k · 3 rows",
};

/** The row the spec draws: a line that waits, because `why` is bound nowhere. */
const WAITS: JournalRow = {
  id: 8,
  at: 1764601260,
  by: "person",
  mode: "run",
  chat: "c3",
  scope: ["home", "pi-nu", "docs"],
  cwd: "/Users/v/projects/tech/pi-nu/docs",
  text: "why is this bag so big?",
  term: [["why", "is", "this", "bag", "so", "big?"]],
  state: "waits",
  waits: "why",
  out: null,
};

function rowOf(cwd: string, text: string, over: Partial<JournalRow> = {}) {
  return {
    id: 1,
    at: 1,
    by: "agent" as const,
    mode: "run" as const,
    scope: ["home"],
    chat: "",
    cwd,
    text,
    term: [[text]],
    state: "ran" as const,
    exit: 0,
    out: null,
    ...over,
  };
}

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

    kept.append(rowOf("/tmp", "ls"));
    kept.append(rowOf("/tmp", "pwd", { id: 2 }));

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

    kept.append(rowOf("/tmp", "ls | lines", { id: 3 }));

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
      scope: ["home"],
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
      scope: ["home"],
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

  it("reads an old row as one frame, a size digest and no link", async () => {
    const { journal: kept } = await journal();

    await writeFile(
      kept.path,
      `${JSON.stringify({
        id: 1,
        at: 5,
        by: "agent",
        mode: "run",
        cwd: "/tmp",
        text: "ls",
        term: [["ls"]],
        exit: 0,
        bytes: 12,
      })}\n`,
      "utf-8",
    );

    const [row] = kept.rows();

    expect(row).toMatchObject({
      scope: ["home"],
      chat: "",
      state: "ran",
      out: null,
      digest: "12 bytes",
      cwd: "/tmp",
      exit: 0,
    });
    expect(row).not.toHaveProperty("bytes");
  });

  it("reads an old jet as one frame", async () => {
    const { journal: kept } = await journal();

    await writeFile(
      kept.jetsPath,
      `${JSON.stringify({
        name: "big-files",
        at: 5,
        by: "agent",
        cwd: "/tmp",
        text: "ls | where size > 1mb",
        term: [["ls"]],
      })}\n`,
      "utf-8",
    );

    expect(kept.jet("big-files")).toMatchObject({
      name: "big-files",
      scope: ["home"],
    });
  });

  it("round-trips the two rows the spec draws", async () => {
    const { journal: kept } = await journal();

    kept.append(RAN);
    kept.append(WAITS);

    const rows = kept.rows();

    expect(rows[0]).toEqual(RAN);
    expect(rows[1]).toEqual(WAITS);
  });

  it("carries no exit on a row that waits", async () => {
    const { journal: kept } = await journal();

    kept.append(WAITS);

    const [row] = kept.rows();

    expect(row?.state).toBe("waits");
    expect(row?.waits).toBe("why");
    expect(row).not.toHaveProperty("exit");
  });

  it("caps a digest at 4096 bytes, and keeps whole lines", () => {
    expect(Buffer.byteLength(digestOf("x".repeat(9000)))).toBe(DIGEST_BYTES);

    const lines = Array.from({ length: 400 }, () => "y".repeat(20)).join("\n");
    const digest = digestOf(lines);

    expect(Buffer.byteLength(digest)).toBeLessThanOrEqual(DIGEST_BYTES);
    expect(lines.startsWith(digest)).toBe(true);
  });
});

/**
 * A card is a file: `recall <id>` opens `$env.PI_NU_CARDS/<id>.txt`. So the link
 * a run writes and the file it wrote have to name the same path.
 */
describe("a row that names its card", () => {
  let dir: string | undefined;

  afterEach(async () => {
    delete process.env.PI_NU_CARDS;

    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("links the card the run wrote, by session and row", async () => {
    dir = await mkdtemp(join(tmpdir(), "nu-card-"));
    const cards = join(dir, "cards");
    const answer = "journal.ts 3986b\nspec.md 14.1k";

    await mkdir(cards, { recursive: true });

    const journal = new Journal(dir);
    const id = journal.nextId();

    await writeFile(join(cards, `${id}.txt`), answer, "utf-8");

    journal.append(
      rowOf("/tmp", "ls", {
        id,
        digest: digestOf(answer),
        out: { session: "225efb", row: id },
      }),
    );

    const [row] = journal.rows();

    expect(row?.out).not.toBeNull();
    expect(row?.out?.row).toBe(id);

    process.env.PI_NU_CARDS = cards;

    const path = join(String(process.env.PI_NU_CARDS), `${row?.out?.row}.txt`);

    expect(path).toBe(join(cards, `${id}.txt`));
    expect(await readFile(path, "utf-8")).toBe(answer);
  });
});
