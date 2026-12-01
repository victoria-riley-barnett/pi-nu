import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";

import type { Block } from "./blocks";
import {
  NuRepl,
  REPL_PROMPT,
  type ReplStatus,
  toDisplayLines,
  wrapLine,
} from "./repl";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const plain = (line: string) => stripTerminalSequences(line).trimEnd();

const promptOf = (repl: NuRepl, width: number) =>
  plain(repl.render(width).at(-2) ?? "");

type Run = (
  command: string,
  signal: AbortSignal,
) => Promise<{
  output: string;
  exitCode: number;
  cwd?: string;
  cancelled?: boolean;
}>;

function setup(
  options: {
    history?: string[];
    rows?: number;
    run?: Run;
    blocks?: () => readonly Block[];
  } = {},
) {
  const run = vi.fn(
    options.run ?? (async () => ({ output: "29", exitCode: 0 })),
  );
  const close = vi.fn();
  const send = vi.fn();
  const tui = { requestRender: vi.fn() };
  const statuses: Array<ReplStatus> = [];
  const repl = new NuRepl({
    cwd: "/tmp/spec",
    history: options.history,
    run,
    tui,
    close,
    send,
    onStatus: (status) => statuses.push(status),
    rows: options.rows ?? 10,
    blocks: options.blocks,
  });

  return {
    close,
    repl,
    run,
    send,
    status: () => statuses.at(-1) as ReplStatus,
    tui,
  };
}

const note = (id: string, body = "hello"): Block => ({
  id,
  title: id,
  kind: "note",
  body,
});

describe("wrapLine", () => {
  it("keeps a short line whole", () => {
    expect(wrapLine("abc", 10)).toEqual(["abc"]);
  });

  it("splits a long line into viewport pieces", () => {
    expect(wrapLine("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("counts wide characters as two columns", () => {
    expect(wrapLine("語言語言", 4)).toEqual(["語言", "語言"]);
  });
});

describe("toDisplayLines", () => {
  it("drops escape sequences and bare carriage returns", () => {
    expect(toDisplayLines("\x1b[31mred\x1b[0m\r\nnext")).toEqual([
      "red",
      "next",
    ]);
    expect(toDisplayLines("one\rtwo")).toEqual(["one", "two"]);
  });
});

describe("NuRepl", () => {
  it("draws a rule above the prompt and reports the directory", () => {
    const { repl, status } = setup();
    const frame = repl.render(120).map(plain);

    expect(frame[0]).toMatch(/^─+$/);
    expect(frame.at(-1)).toMatch(/^─+$/);
    expect(frame.at(-2)).toBe(REPL_PROMPT.trimEnd());
    expect(status().cwd).toBe("/tmp/spec");
  });

  it("pads every line to the full width", () => {
    const { repl } = setup();

    for (const line of repl.render(40)) {
      expect(visibleWidth(line)).toBe(40);
    }
  });

  it("puts the cursor marker on the prompt line", () => {
    const { repl } = setup();

    expect(repl.render(40).at(-2)).toContain("_pi:c");
  });

  it("types into the prompt line", () => {
    const { repl } = setup();

    repl.handleInput("l");
    repl.handleInput("s");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}ls`.trimEnd());
  });

  it("types a character sent as a kitty CSI-u sequence", () => {
    const { repl } = setup();

    repl.handleInput("\x1b[108u");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}l`.trimEnd());
  });

  it("backspace removes the last character", () => {
    const { repl } = setup();

    repl.handleInput("l");
    repl.handleInput("s");
    repl.handleInput("\x7f");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}l`.trimEnd());
  });

  it("runs a line and shows its output", async () => {
    const { repl, run } = setup();

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    expect(run).toHaveBeenCalledWith("ls | length", expect.any(AbortSignal));
    const frame = repl.render(40).join("\n");
    expect(frame).toContain("29");
  });

  it("reports a non-zero exit after the output", async () => {
    const { repl } = setup({
      run: async () => ({ output: "boom", exitCode: 1 }),
    });

    repl.handleInput("bad");
    repl.handleInput("\r");
    await flush();

    const frame = repl.render(40).join("\n");
    expect(frame).toContain("boom");
    expect(frame).toContain("(exit 1)");
  });

  it("keeps a wide output line inside the frame", async () => {
    const { repl } = setup({
      run: async () => ({ output: "語言義".repeat(12), exitCode: 0 }),
    });

    repl.handleInput("wide");
    repl.handleInput("\r");
    await flush();

    for (const line of repl.render(20)) {
      expect(visibleWidth(line)).toBe(20);
    }
  });

  it("recalls a previous line on ctrl+p", async () => {
    const { repl } = setup();

    repl.handleInput("pwd");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x10");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}pwd`.trimEnd());
  });

  it("closes on escape", () => {
    const { close, repl } = setup();

    repl.handleInput("\x1b");

    expect(close).toHaveBeenCalled();
  });

  it("closes on escape sent as a kitty CSI-u sequence", () => {
    const { close, repl } = setup();

    repl.handleInput("\x1b[27u");

    expect(close).toHaveBeenCalled();
  });

  it("closes on ctrl+d at an empty prompt", () => {
    const { close, repl } = setup();

    repl.handleInput("\x04");

    expect(close).toHaveBeenCalled();
  });

  it("keeps a short frame at the minimum height", () => {
    const { repl } = setup();

    expect(repl.render(40)).toHaveLength(3);
  });

  it("grows with the output up to the row limit", async () => {
    const { repl } = setup({
      run: async () => ({ output: "line\n".repeat(40), exitCode: 0 }),
    });

    repl.handleInput("seq");
    repl.handleInput("\r");
    await flush();

    expect(repl.render(40)).toHaveLength(10);
  });

  it("ignores input after it closes", () => {
    const { close, repl } = setup();

    repl.handleInput("\x1b");
    repl.handleInput("echo");

    expect(close).toHaveBeenCalledTimes(1);
    expect(promptOf(repl, 40)).toBe(REPL_PROMPT.trimEnd());
  });

  it("keeps the transcript behind it in view", async () => {
    const { repl, status } = setup({
      rows: 10,
      run: async () => ({ output: "line\n".repeat(40), exitCode: 0 }),
    });

    repl.handleInput("seq");
    repl.handleInput("\r");
    await flush();

    expect(repl.render(40)).toHaveLength(10);
    expect(status().hiddenAbove).toBeGreaterThan(0);
  });

  it("scrolls up a page and back down to the newest line", async () => {
    const { repl, status } = setup({
      rows: 10,
      run: async () => ({
        output: Array.from({ length: 20 }, (_, i) => `row${i}`).join("\n"),
        exitCode: 0,
      }),
    });

    repl.handleInput("rows");
    repl.handleInput("\r");
    await flush();

    const newest = repl.render(40).map(plain);
    expect(newest.join("\n")).toContain("row19");

    repl.handleInput("\x1b[5~");
    const scrolled = repl.render(40).map(plain);
    expect(scrolled).not.toContain("row19");
    expect(status().hiddenBelow).toBeGreaterThan(0);

    repl.handleInput("\x1b[6~");
    expect(repl.render(40).map(plain).join("\n")).toContain("row19");
  });

  it("scrolls one line on the arrow keys", async () => {
    const { repl, status } = setup({
      rows: 10,
      run: async () => ({
        output: Array.from({ length: 20 }, (_, i) => `row${i}`).join("\n"),
        exitCode: 0,
      }),
    });

    repl.handleInput("rows");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x1b[A");

    const up = repl.render(40).map(plain);
    expect(up.join("\n")).not.toContain("row19");
    expect(status().hiddenBelow).toBe(1);

    repl.handleInput("\x1b[B");

    expect(repl.render(40).map(plain).join("\n")).toContain("row19");
  });

  it("scrolls with j and k while the view is scrolled", async () => {
    const { repl, status } = setup({
      rows: 10,
      run: async () => ({
        output: Array.from({ length: 20 }, (_, i) => `row${i}`).join("\n"),
        exitCode: 0,
      }),
    });

    repl.handleInput("rows");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x1b[A");
    repl.handleInput("k");

    expect(status().hiddenBelow).toBe(2);

    repl.handleInput("j");
    repl.handleInput("j");

    repl.render(40);
    expect(status().hiddenBelow).toBe(0);
    expect(promptOf(repl, 40)).toBe(REPL_PROMPT.trimEnd());
  });

  it("types j at the bottom of the view", () => {
    const { repl } = setup();

    repl.handleInput("j");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}j`.trimEnd());
  });

  it("scrolls on a wheel event", async () => {
    const { repl } = setup({
      rows: 10,
      run: async () => ({
        output: Array.from({ length: 20 }, (_, i) => `row${i}`).join("\n"),
        exitCode: 0,
      }),
    });

    repl.handleInput("rows");
    repl.handleInput("\r");
    await flush();
    repl.handleMouse?.({ type: "wheel", wheelDelta: -10 } as never);

    expect(repl.render(40).map(plain).join("\n")).not.toContain("row19");
  });

  it("runs a pasted script as one call", async () => {
    const { repl, run } = setup();

    repl.handleInput("\x1b[200~let x = 1\n$x + 1\x1b[201~");
    repl.handleInput("\r");
    await flush();

    expect(run).toHaveBeenCalledWith(
      "let x = 1\n$x + 1",
      expect.any(AbortSignal),
    );
  });

  it("draws a multi-line line with a continuation row", () => {
    const { repl } = setup();

    repl.handleInput("\x1b[200~let x = 1\n$x\x1b[201~");
    const frame = repl.render(40).map(plain);

    expect(frame.at(-2)).toBe(`  $x`.trimEnd());
    expect(frame.at(-3)).toBe(`${REPL_PROMPT}let x = 1`.trimEnd());
  });

  it("cancels the running line on ctrl+c", async () => {
    let sawAbort = false;
    const { repl } = setup({
      run: (_command, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            sawAbort = true;
            resolve({ output: "", exitCode: 0, cancelled: true });
          });
        }),
    });

    repl.handleInput("sleep 30sec");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x03");
    await flush();

    expect(sawAbort).toBe(true);
    expect(repl.render(40).map(plain).join("\n")).toContain("cancelled");
  });

  it("keeps the typed line while another line runs", async () => {
    let finish: (() => void) | undefined;
    const { repl, run } = setup({
      run: () =>
        new Promise((resolve) => {
          finish = () => resolve({ output: "", exitCode: 0 });
        }),
    });

    repl.handleInput("sleep 30sec");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("pwd");
    repl.handleInput("\r");
    await flush();

    expect(run).toHaveBeenCalledTimes(1);
    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}pwd`.trimEnd());

    finish?.();
    await flush();
  });

  it("names the directory the command ended in", async () => {
    const { repl, status } = setup({
      run: async () => ({ output: "", exitCode: 0, cwd: "/tmp/after" }),
    });

    repl.handleInput("cd /tmp/after");
    repl.handleInput("\r");
    await flush();

    expect(status().cwd).toBe("/tmp/after");
  });

  it("brings back the draft after the newest history entry", async () => {
    const { repl } = setup();

    repl.handleInput("pwd");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("ls");
    repl.handleInput("\x10");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}pwd`.trimEnd());

    repl.handleInput("\x0e");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}ls`.trimEnd());
  });

  it("sends with a typed verb, because a touch keyboard has no ^S", async () => {
    const { close, repl, send } = setup();

    repl.handleInput("ls");
    repl.handleInput("\r");
    await flush();
    repl.handleInput(":send");
    repl.handleInput("\r");

    expect(send).toHaveBeenCalledWith({
      command: "ls",
      output: "29",
      blocks: [],
    });
    expect(close).toHaveBeenCalled();
  });

  it("closes with :q, because a touch keyboard has no escape", () => {
    const { close, repl } = setup();

    repl.handleInput(":q");
    repl.handleInput("\r");

    expect(close).toHaveBeenCalled();
  });

  it("names the verbs when the verb is not one", () => {
    const { repl, run, status } = setup();

    repl.handleInput(":nope");
    repl.handleInput("\r");

    expect(run).not.toHaveBeenCalled();
    expect(status().message).toContain(":send");
  });

  it("recalls the history it opens with", () => {
    const { repl } = setup({ history: ["ls", "pwd"] });

    repl.handleInput("\x10");

    expect(promptOf(repl, 40)).toBe(`${REPL_PROMPT}pwd`.trimEnd());
  });

  it("wraps a long output line under an indent", () => {
    const { repl } = setup({
      run: async () => ({ output: "x".repeat(60), exitCode: 0 }),
    });

    repl.render(40);
    repl.handleInput("wide");
    repl.handleInput("\r");

    return flush().then(() => {
      const frame = repl.render(40).map(plain);
      const wrapped = frame.find((line) => line.startsWith("  x"));

      expect(wrapped).toBeDefined();
    });
  });

  it("hands the last output to the agent on ctrl+s", async () => {
    const { close, repl, send } = setup({
      run: async () => ({ output: "total 42", exitCode: 0 }),
    });

    repl.handleInput("wc -l notes.md");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x13");

    expect(send).toHaveBeenCalledWith({
      command: "wc -l notes.md",
      output: "total 42",
      blocks: [],
    });
    expect(close).toHaveBeenCalled();
  });

  it("says so when there is nothing to send", () => {
    const { repl, send, status } = setup({ blocks: () => [] });

    repl.handleInput("\x13");

    expect(send).not.toHaveBeenCalled();
    expect(status().message).toContain("nothing to send");
  });

  it("sends the blocks when no command ran yet", () => {
    const { close, repl, send } = setup({ blocks: () => [note("build")] });

    repl.handleInput(":send");
    repl.handleInput("\r");

    expect(send).toHaveBeenCalledWith({
      command: "",
      output: "",
      blocks: [note("build")],
    });
    expect(close).toHaveBeenCalled();
  });

  it("sends the command between two blocks, in draw order", async () => {
    const { repl, send } = setup({
      blocks: () => [note("first", "one"), note("second", "two")],
    });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();
    repl.handleInput(":send");
    repl.handleInput("\r");

    expect(send).toHaveBeenCalledWith({
      command: "ls | length",
      output: "29",
      blocks: [note("first", "one"), note("second", "two")],
    });
  });

  it("reads the blocks at send time, not the ones the last frame drew", () => {
    let blocks: readonly Block[] = [note("first")];
    const { repl, send } = setup({ blocks: () => blocks });

    repl.render(40);
    blocks = [note("second")];
    repl.handleInput(":send");
    repl.handleInput("\r");

    expect(send).toHaveBeenCalledWith({
      command: "",
      output: "",
      blocks: [note("second")],
    });
  });

  it("cancels the run and closes on escape", async () => {
    let sawAbort = false;
    const { close, repl } = setup({
      run: (_command, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            sawAbort = true;
            resolve({ output: "", exitCode: 0, cancelled: true });
          });
        }),
    });

    repl.handleInput("sleep 30sec");
    repl.handleInput("\r");
    await flush();

    repl.handleInput("\x1b");

    expect(sawAbort).toBe(true);
    expect(close).toHaveBeenCalled();
  });
});

describe("NuRepl blocks", () => {
  it("draws a block above the transcript", async () => {
    const { repl } = setup({ blocks: () => [note("build")] });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    const frame = repl.render(40).map(plain);
    const title = frame.indexOf("build");
    const output = frame.indexOf("29");

    expect(title).toBeGreaterThanOrEqual(0);
    expect(output).toBeGreaterThan(title);
  });

  it("reads the callback again on each render", () => {
    let blocks: Block[] = [note("first")];
    const { repl } = setup({ blocks: () => blocks });

    expect(repl.render(40).map(plain)).toContain("first");

    blocks = [...blocks, note("second")];

    expect(repl.render(40).map(plain)).toContain("second");
  });

  it("draws the transcript when the callback throws", async () => {
    const { repl } = setup({
      blocks: () => {
        throw new Error("watch broke");
      },
    });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    const frame = repl.render(40).map(plain).join("\n");

    expect(frame).toContain("29");
    expect(frame).not.toContain("watch broke");
  });

  it("fits a block wider than the panel to the width", () => {
    const { repl } = setup({
      blocks: () => [
        {
          id: "wide",
          title: "wide",
          kind: "table",
          body: '{ "name": "aaaaaaaaaaaaaaaaaaaaaaaa", "size": 12 }',
        },
      ],
    });

    for (const line of repl.render(24)) {
      expect(visibleWidth(line)).toBe(24);
    }
  });

  it("keeps the blocks when ^L clears the transcript", async () => {
    const { repl } = setup({ blocks: () => [note("build")] });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x0c");

    const frame = repl.render(40).map(plain).join("\n");

    expect(frame).toContain("build");
    expect(frame).not.toContain("29");
  });

  it("adds one rule between the last block and the transcript", async () => {
    const { repl } = setup({ blocks: () => [note("build", "done")] });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    const frame = repl.render(40).map(plain);
    const body = frame.indexOf("  done");
    const command = frame.findIndex((line) =>
      line.startsWith(REPL_PROMPT.trim()),
    );

    expect(body).toBeGreaterThanOrEqual(0);
    expect(frame[body + 1]).toMatch(/^─+$/);
    expect(command).toBe(body + 2);
  });

  it("does not double the separator between two blocks", async () => {
    const { repl } = setup({
      blocks: () => [note("first", "one"), note("second", "two")],
      rows: 20,
    });

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    const frame = repl.render(40).map(plain);
    const one = frame.indexOf("  one");
    const two = frame.indexOf("  two");

    expect(frame[one + 1]).toBe("");
    expect(frame[one + 2]).toBe("second");
    expect(frame[two + 1]).toMatch(/^─+$/);
    expect(frame[two + 2]).not.toMatch(/^─+$/);
  });
});
