import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";

import nuBashExtension, { draftWith, replRows } from "./index";
import type { NuRepl } from "./repl";

interface Shortcut {
  description: string;
  handler: (ctx: ExtensionContext) => Promise<void>;
}

interface Command {
  description: string;
  handler: (args: string, ctx: ExtensionContext) => Promise<void>;
}

type Factory = (
  tui: TUI,
  theme: unknown,
  keybindings: KeybindingsManager,
  done: (result: null) => void,
) => NuRepl;

function setup(options: { sessionDir?: string } = {}) {
  const commands = new Map<string, Command>();
  const shortcuts = new Map<string, Shortcut>();
  let factory: Factory | undefined;
  let overlayOptions: unknown;
  const custom = vi.fn(
    (given: Factory, options?: { overlayOptions?: unknown }) => {
      factory = given;
      overlayOptions = options?.overlayOptions;
      return Promise.resolve(null);
    },
  );
  const handlers = new Map<string, (event: never, ctx: never) => unknown>();
  const api = {
    events: { emit: vi.fn() },
    exec: vi.fn(),
    on: (name: string, handler: (event: never, ctx: never) => unknown) => {
      handlers.set(name, handler);
    },
    registerCommand: (name: string, command: Command) => {
      commands.set(name, command);
    },
    registerShortcut: (key: string, shortcut: Shortcut) => {
      shortcuts.set(key, shortcut);
    },
    registerTool: vi.fn(),
  } as unknown as ExtensionAPI;

  nuBashExtension(api);

  const context = {
    cwd: "/tmp/spec-cwd",
    sessionManager: {
      getSessionDir: () => options.sessionDir ?? "/tmp/spec-session",
    },
    ui: {
      custom,
      getEditorText: vi.fn(() => ""),
      notify: vi.fn(),
      pasteToEditor: vi.fn(),
      setEditorText: vi.fn(),
      setFooter: vi.fn(),
      setStatus: vi.fn(),
    },
  } as unknown as ExtensionContext;

  return {
    commands,
    context,
    custom,
    getFactory: () => factory,
    getOverlayOptions: () => overlayOptions,
    handlers,
    shortcuts,
  };
}

const tui = {
  requestRender: vi.fn(),
  terminal: { rows: 40 },
} as unknown as TUI;

describe("nushell REPL shortcut", () => {
  it("registers a REPL on ctrl+alt+n", () => {
    const { shortcuts } = setup();

    expect(shortcuts.get("ctrl+alt+n")?.description).toBe(
      "Open a Nushell REPL",
    );
  });

  it("sizes the repl to the terminal", () => {
    expect(replRows(44)).toBe(11);
    expect(replRows(80)).toBe(20);
    expect(replRows(12)).toBe(8);
    expect(replRows(0)).toBe(12);
  });

  it("registers a repl command for terminals that drop the key", () => {
    const { commands } = setup();

    expect(commands.get("repl")?.description).toBe("Open a Nushell REPL");
  });

  it("opens the same panel from the command", async () => {
    const { commands, context, custom, getFactory } = setup();

    await commands.get("repl")?.handler("", context);

    expect(custom).toHaveBeenCalledTimes(1);
    expect(
      getFactory()?.(
        tui,
        {} as never,
        {} as KeybindingsManager,
        vi.fn(),
      )?.render(60)[0],
    ).toMatch(/^─+$/);
  });

  it("takes the editor slot and names the directory in the footer", async () => {
    const { context, custom, getOverlayOptions, shortcuts } = setup();

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    expect(custom).toHaveBeenCalledTimes(1);
    expect(getOverlayOptions()).toBeUndefined();

    const footerFactory = vi.mocked(context.ui.setFooter).mock.calls[0]?.[0];

    if (!footerFactory) {
      throw new Error("the REPL did not set a footer");
    }

    const footer = footerFactory(
      tui,
      { fg: (_color: string, text: string) => text } as never,
      {} as never,
    );

    expect(footer.render(100)[0]).toContain("/tmp/spec-cwd");
    expect(footer.render(100)[0]).toContain("enter run");
  });

  it("keeps the message the human was typing, then adds each send under it", () => {
    expect(draftWith("why is index.ts so big?", ["$ ls src\nindex.ts"])).toBe(
      "why is index.ts so big?\n\n$ ls src\nindex.ts",
    );
    expect(draftWith("", ["$ ls src\nindex.ts"])).toBe("$ ls src\nindex.ts");
    expect(draftWith("two?", ["$ a", "$ b"])).toBe("two?\n\n$ a\n\n$ b");
  });

  it("leaves a typed draft in place when the panel closes with no send", async () => {
    const { context, shortcuts } = setup();

    vi.mocked(context.ui.getEditorText).mockReturnValue("why is index.ts big?");

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    expect(context.ui.getEditorText).toHaveBeenCalled();
    expect(context.ui.setEditorText).toHaveBeenCalledWith(
      "why is index.ts big?",
    );
  });

  it("opens the panel from a typed /repl, with the words before it as the draft", async () => {
    const { context, custom, handlers } = setup();
    const input = handlers.get("input") as (
      event: {
        type: "input";
        text: string;
        source: "interactive";
      },
      ctx: ExtensionContext,
    ) => unknown;

    const result = await input(
      {
        type: "input",
        text: "why is index.ts so big? /repl",
        source: "interactive",
      },
      context,
    );

    expect(result).toEqual({ action: "handled" });
    expect(custom).toHaveBeenCalledTimes(1);
    expect(context.ui.setEditorText).toHaveBeenCalledWith(
      "why is index.ts so big?",
    );
  });

  it("leaves a message alone when it does not ask for the panel", async () => {
    const { context, custom, handlers } = setup();
    const input = handlers.get("input") as (
      event: { type: "input"; text: string; source: "interactive" },
      ctx: ExtensionContext,
    ) => unknown;

    const result = await input(
      { type: "input", text: "read docs/repl", source: "interactive" },
      context,
    );

    expect(result).toBeUndefined();
    expect(custom).not.toHaveBeenCalled();
  });

  it("opens where the agent left the shell, because there is one directory file", async () => {
    const sessionDir = await mkdtemp(join(tmpdir(), "nu-one-dir-"));
    const where = await mkdtemp(join(tmpdir(), "nu-one-where-"));
    await writeFile(join(sessionDir, "nu-cwd"), where);

    const { context, shortcuts } = setup({ sessionDir });

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    const footerFactory = vi.mocked(context.ui.setFooter).mock.calls[0]?.[0];

    if (!footerFactory) {
      throw new Error("the REPL did not set a footer");
    }

    const footer = footerFactory(
      tui,
      { fg: (_color: string, text: string) => text } as never,
      {} as never,
    );

    expect(footer.render(200)[0]).toContain(where);

    await rm(sessionDir, { recursive: true, force: true });
    await rm(where, { recursive: true, force: true });
  });

  it("restores the footer on escape", async () => {
    const { context, getFactory, shortcuts } = setup();
    const done = vi.fn();

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    const repl = getFactory()?.(
      tui,
      {} as never,
      {} as KeybindingsManager,
      done,
    );
    repl?.handleInput("\x1b");

    expect(done).toHaveBeenCalledWith(null);
    expect(context.ui.setFooter).toHaveBeenLastCalledWith(undefined);
  });
});
