import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";

import nuBashExtension from "./index";

interface Shortcut {
  description: string;
  handler: (ctx: { cwd: string; ui: { notify: () => void } }) => Promise<void>;
}

function setup() {
  const exec = vi.fn().mockResolvedValue({ stdout: "", stderr: "", code: 0 });
  const shortcuts = new Map<string, Shortcut>();
  const api = {
    events: { emit: vi.fn() },
    exec,
    on: vi.fn(),
    registerShortcut: (key: string, shortcut: Shortcut) => {
      shortcuts.set(key, shortcut);
    },
    registerTool: vi.fn(),
  } as unknown as ExtensionAPI;

  nuBashExtension(api);

  return { exec, shortcuts };
}

function withoutRexBlock<T>(run: () => T) {
  const saved = process.env.REX_BLOCK;
  delete process.env.REX_BLOCK;

  try {
    return run();
  } finally {
    if (saved !== undefined) {
      process.env.REX_BLOCK = saved;
    }
  }
}

describe("nushell REPL shortcut", () => {
  it("splits a pane that runs nu in the session directory", async () => {
    await withoutRexBlock(async () => {
      const { exec, shortcuts } = setup();
      const shortcut = shortcuts.get("ctrl+alt+n");

      expect(shortcut?.description).toBe("Open a Nushell REPL in a Rex pane");

      await shortcut?.handler({
        cwd: "/tmp/spec-cwd",
        ui: { notify: vi.fn() },
      });

      expect(exec).toHaveBeenCalledWith(
        "rex",
        [
          "split",
          "--split=below",
          "--label",
          "nu-repl",
          "-c",
          "/tmp/spec-cwd",
          "--",
          "nu",
        ],
        { cwd: "/tmp/spec-cwd" },
      );
    });
  });

  it("anchors the pane beside the current Rex block", async () => {
    process.env.REX_BLOCK = "block:spec";
    const { exec, shortcuts } = setup();

    await shortcuts.get("ctrl+alt+n")?.handler({
      cwd: "/tmp/spec-cwd",
      ui: { notify: vi.fn() },
    });

    const [, args] = exec.mock.calls.at(-1) ?? [];

    expect(args).toContain("-b");
    expect(args?.[args.indexOf("-b") + 1]).toBe("block:spec");
  });

  it("reports a failure to start rex", async () => {
    await withoutRexBlock(async () => {
      const { exec, shortcuts } = setup();
      const notify = vi.fn();

      exec.mockRejectedValueOnce(new Error("rex not found"));

      await shortcuts
        .get("ctrl+alt+n")
        ?.handler({ cwd: "/tmp", ui: { notify } });

      expect(notify).toHaveBeenCalledWith("rex not found", "error");
    });
  });
});
