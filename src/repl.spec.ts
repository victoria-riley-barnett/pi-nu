import { describe, expect, it, vi } from "vitest";

import { NuRepl, REPL_HINT, REPL_PROMPT, wrapLine } from "./repl";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(overrides: { rows?: number; run?: NuRepl["submit"] } = {}) {
  const run = vi.fn().mockResolvedValue({ output: "29", exitCode: 0 });
  const close = vi.fn();
  const tui = { requestRender: vi.fn() };
  const repl = new NuRepl({ cwd: "/tmp/spec", run, tui, close, rows: 10 });

  return { close, repl, run, tui, overrides };
}

describe("wrapLine", () => {
  it("keeps a short line whole", () => {
    expect(wrapLine("abc", 10)).toEqual(["abc"]);
  });

  it("splits a long line into viewport pieces", () => {
    expect(wrapLine("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });
});

describe("NuRepl", () => {
  it("draws the directory, the prompt and the hint", () => {
    const { repl } = setup();
    const frame = repl.render(120);

    expect(frame[0]).toContain("/tmp/spec");
    expect(frame.at(-2)).toBe(REPL_PROMPT);
    expect(frame.at(-1)).toBe(REPL_HINT);
  });

  it("types into the prompt line", () => {
    const { repl } = setup();

    repl.handleInput("l");
    repl.handleInput("s");

    expect(repl.render(40).at(-2)).toBe(`${REPL_PROMPT}ls`);
  });

  it("backspace removes the last character", () => {
    const { repl } = setup();

    repl.handleInput("l");
    repl.handleInput("s");
    repl.handleInput("\x7f");

    expect(repl.render(40).at(-2)).toBe(`${REPL_PROMPT}l`);
  });

  it("runs a line and shows its output", async () => {
    const { repl, run } = setup();

    repl.handleInput("ls | length");
    repl.handleInput("\r");
    await flush();

    expect(run).toHaveBeenCalledWith("ls | length");
    const frame = repl.render(40).join("\n");
    expect(frame).toContain("29");
  });

  it("reports a non-zero exit after the output", async () => {
    const { repl } = setup();
    const run = vi.fn().mockResolvedValue({ output: "boom", exitCode: 1 });
    const failing = new NuRepl({
      cwd: "/tmp/spec",
      run,
      tui: { requestRender: vi.fn() },
      close: vi.fn(),
      rows: 10,
    });

    failing.handleInput("bad");
    failing.handleInput("\r");
    await flush();

    const frame = failing.render(40).join("\n");
    expect(frame).toContain("boom");
    expect(frame).toContain("(exit 1)");
    expect(repl).toBeDefined();
  });

  it("recalls a previous line on the up arrow", async () => {
    const { repl } = setup();

    repl.handleInput("pwd");
    repl.handleInput("\r");
    await flush();
    repl.handleInput("\x1b[A");

    expect(repl.render(40).at(-2)).toBe(`${REPL_PROMPT}pwd`);
  });

  it("closes on escape", () => {
    const { close, repl } = setup();

    repl.handleInput("\x1b");

    expect(close).toHaveBeenCalled();
  });

  it("keeps the frame at the chosen height", () => {
    const { repl } = setup();

    expect(repl.render(40)).toHaveLength(10);
  });

  it("ignores input after it closes", () => {
    const { close, repl } = setup();

    repl.handleInput("\x1b");
    repl.handleInput("echo");

    expect(close).toHaveBeenCalledTimes(1);
    expect(repl.render(40).at(-2)).toBe(REPL_PROMPT);
  });
});
