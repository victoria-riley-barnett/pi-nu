import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";

import nuBashExtension from "./index";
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

function setup() {
  const commands = new Map<string, Command>();
  const shortcuts = new Map<string, Shortcut>();
  let factory: Factory | undefined;
  let overlayOptions: unknown;
  const custom = vi.fn(
    (given: Factory, options: { overlayOptions?: unknown }) => {
      factory = given;
      overlayOptions = options.overlayOptions;
      return Promise.resolve(null);
    },
  );
  const api = {
    events: { emit: vi.fn() },
    exec: vi.fn(),
    on: vi.fn(),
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
    sessionManager: { getSessionDir: () => "/tmp/spec-session" },
    ui: { custom, notify: vi.fn() },
  } as unknown as ExtensionContext;

  return {
    commands,
    context,
    custom,
    getFactory: () => factory,
    getOverlayOptions: () => overlayOptions,
    shortcuts,
  };
}

const tui = { requestRender: vi.fn() } as unknown as TUI;

describe("nushell REPL shortcut", () => {
  it("registers a REPL on ctrl+alt+n", () => {
    const { shortcuts } = setup();

    expect(shortcuts.get("ctrl+alt+n")?.description).toBe(
      "Open a Nushell REPL",
    );
  });

  it("registers a repl command for terminals that drop the key", () => {
    const { commands } = setup();

    expect(commands.get("repl")?.description).toBe("Open a Nushell REPL");
  });

  it("opens the same overlay from the command", async () => {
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
    ).toContain("/tmp/spec-cwd");
  });

  it("registers a repl command for terminals that drop the key", () => {
    const { commands } = setup();

    expect(commands.get("repl")?.description).toBe("Open a Nushell REPL");
  });

  it("opens the same overlay from the command", async () => {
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
    ).toContain("/tmp/spec-cwd");
  });

  it("opens an overlay that draws the session directory", async () => {
    const { context, custom, getFactory, getOverlayOptions, shortcuts } =
      setup();

    await shortcuts.get("ctrl+alt+n")?.handler(context);

    expect(custom).toHaveBeenCalledTimes(1);
    expect(getOverlayOptions()).toMatchObject({
      anchor: "center",
      width: "90%",
    });

    const repl = getFactory()?.(
      tui,
      {} as never,
      {} as KeybindingsManager,
      vi.fn(),
    );

    expect(repl?.render(60)[0]).toContain("/tmp/spec-cwd");
  });

  it("closes the overlay on escape", async () => {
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
  });
});
