import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import { beforeEach, describe, expect, it, vi } from "vitest";

import nuBashExtension, {
  draftWith,
  footerReplFacts,
  replRows,
  resetBar,
} from "./index";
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

function setup(options: { sessionDir?: string; hold?: boolean } = {}) {
  const commands = new Map<string, Command>();
  const shortcuts = new Map<string, Shortcut>();
  let factory: Factory | undefined;
  let overlayOptions: unknown;
  let release: (() => void) | undefined;
  const custom = vi.fn(
    (given: Factory, options?: { overlayOptions?: unknown }) => {
      factory = given;
      overlayOptions = options?.overlayOptions;

      // A panel that stays open lets a test read the state it shares while it
      // holds the editor slot. The default closes at once, as a person would.
      if (!hold) {
        return Promise.resolve(null);
      }

      return new Promise<null>((done) => {
        release = () => done(null);
      });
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

  const { sessionDir, hold = false } = options;
  const context = {
    cwd: "/tmp/spec-cwd",
    sessionManager: {
      getSessionDir: () => sessionDir ?? "/tmp/spec-session",
    },
    ui: {
      custom,
      getEditorText: vi.fn(() => ""),
      notify: vi.fn(),
      pasteToEditor: vi.fn(),
      setEditorComponent: vi.fn(),
      setEditorText: vi.fn(),
      setFooter: vi.fn(),
      setWidget: vi.fn(),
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
    release: () => release?.(),
    shortcuts,
  };
}

const tui = {
  requestRender: vi.fn(),
  terminal: { rows: 40 },
} as unknown as TUI;

describe("nushell REPL shortcut", () => {
  // The bar is session state: a test that leaves it open would decide what the
  // next test's prompt means.
  beforeEach(() => {
    resetBar();
  });

  it("takes the prompt on ctrl+alt+n, and keeps the panel one key further", () => {
    const { shortcuts } = setup();

    expect(shortcuts.get("ctrl+alt+n")?.description).toBe(
      "Take the prompt as a Nushell REPL",
    );
    expect(shortcuts.get("ctrl+alt+o")?.description).toBe(
      "Open the Nushell panel",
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

    expect(commands.get("repl")?.description).toBe(
      "Take the prompt as a Nushell REPL",
    );
  });

  it("gives the prompt to the bar from the command", async () => {
    const { commands, context } = setup();

    await commands.get("repl")?.handler("", context);

    expect(context.ui.setWidget).toHaveBeenCalledWith(
      "pi-nu-repl",
      expect.any(Function),
      { placement: "aboveEditor" },
    );
  });

  it("opens the panel from its own key", async () => {
    const { context, custom, getFactory, shortcuts } = setup();

    await shortcuts.get("ctrl+alt+o")?.handler(context);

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

  it("names the directory in the footer when the bar holds the prompt", async () => {
    const { context, shortcuts } = setup();

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    const facts = footerReplFacts();

    expect(facts?.cwd).toBe("/tmp/spec-cwd");
    expect(facts?.keys).toContain("enter run");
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

    await shortcuts.get("ctrl+alt+o")?.handler(context);

    expect(context.ui.getEditorText).toHaveBeenCalled();
    expect(context.ui.setEditorText).toHaveBeenCalledWith(
      "why is index.ts big?",
    );
  });

  it("gives the prompt to the bar from a typed /repl, with the words before it as the draft", async () => {
    const { context, handlers } = setup();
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
    expect(context.ui.setWidget).toHaveBeenCalledWith(
      "pi-nu-repl",
      expect.any(Function),
      { placement: "aboveEditor" },
    );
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

    const { context, release, shortcuts } = setup({ sessionDir, hold: true });

    const opening = shortcuts.get("ctrl+alt+o")?.handler(context);
    await vi.waitFor(() => expect(footerReplFacts()).not.toBeNull());

    expect(footerReplFacts()?.cwd).toBe(where);

    release();
    await opening;

    await rm(sessionDir, { recursive: true, force: true });
    await rm(where, { recursive: true, force: true });
  });

  it("gives the footer back to the session on escape", async () => {
    const { context, getFactory, shortcuts } = setup();
    const done = vi.fn();

    await shortcuts.get("ctrl+alt+o")?.handler(context);

    const repl = getFactory()?.(
      tui,
      {} as never,
      {} as KeybindingsManager,
      done,
    );
    repl?.handleInput("\x1b");

    expect(done).toHaveBeenCalledWith(null);
    expect(footerReplFacts()).toBeNull();
  });
});
