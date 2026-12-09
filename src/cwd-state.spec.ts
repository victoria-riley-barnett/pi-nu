import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  ExtensionAPI,
  ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import nuBashExtension from "./index";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

type RegisteredTool = Parameters<ExtensionAPI["registerTool"]>[0];

class FakeChildProcess extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  readonly pid = 4242;
}

describe("nushell agent calls", () => {
  let nuTool: RegisteredTool | undefined;
  let sessionDir: string;

  beforeEach(async () => {
    // Never signal real processes when an abort path runs
    vi.spyOn(process, "kill").mockReturnValue(true);
    const registeredTools = new Map<string, RegisteredTool>();
    const api = {
      events: { emit: vi.fn() },
      registerCommand: vi.fn(),
      registerTool: (tool: RegisteredTool) => {
        registeredTools.set(tool.name, tool);
      },
      registerShortcut: vi.fn(),
      on: vi.fn(),
    } as unknown as ExtensionAPI;
    nuBashExtension(api);
    nuTool = registeredTools.get("nu");
    sessionDir = await mkdtemp(join(tmpdir(), "nu-cwd-spec-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(sessionDir, { recursive: true, force: true });
  });

  function registeredTool() {
    if (!nuTool) {
      throw new Error("bash tool was not registered");
    }

    return nuTool;
  }

  function lastSpawnCall() {
    const call = vi.mocked(spawn).mock.calls.at(-1);

    if (!call) {
      throw new Error("spawn was not called");
    }

    return call;
  }

  function run(command: string, cwd: string) {
    const child = new FakeChildProcess();
    vi.mocked(spawn).mockImplementation(() => {
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from("out\n"));
        child.emit("close", 0);
      });
      return child as ReturnType<typeof spawn>;
    });

    return registeredTool().execute(
      "cwd-check",
      { command },
      undefined,
      undefined,
      {
        cwd,
        sessionManager: { getSessionDir: () => sessionDir },
      } as unknown as ExtensionToolContext,
    );
  }

  it("runs the command as written, with a config that loads the shipped rules", async () => {
    await run("ls", "/tmp");

    const [, args] = lastSpawnCall();
    const command = "ls";

    expect(args.at(-1)).toBe(
      `(${command}) | __show | print\ntry { $env.PWD | save --force $env.PI_NU_CWD_STATE } catch { null }`,
    );
    expect(args.slice(0, -2)).toEqual(["--config", args[1]]);
    // The file the call reads is built for it: the person's own config first,
    // the shipped rules last.
    expect(args[1]).toMatch(/[/\\]configs[/\\]agent-.+\.nu$/);
    expect(readFileSync(String(args[1]), "utf-8")).toMatch(
      /source ".*[/\\]nu[/\\]agent\.nu"\n$/,
    );
  });

  it("hands the PWD state path to the display hook", async () => {
    await run("print 1", "/tmp");

    const [, , options] = lastSpawnCall();

    expect(
      (options as { env: Record<string, string> }).env.PI_NU_CWD_STATE,
    ).toBe(join(sessionDir, "nu-cwd"));
  });

  it("appends the PWD save that the display hook cannot do for `cd`", async () => {
    await run("cd /tmp", "/tmp");

    const [, args] = lastSpawnCall();

    expect(args.at(-1)).toBe(
      "cd /tmp\ntry { $env.PWD | save --force $env.PI_NU_CWD_STATE } catch { null }",
    );
  });
  it("runs the next command in the directory the last call saved", async () => {
    const saved = await mkdtemp(join(tmpdir(), "nu-cwd-saved-"));

    try {
      await writeFile(join(sessionDir, "nu-cwd"), saved);
      await run("print 1", "/tmp");

      const [, , options] = lastSpawnCall();

      expect((options as { cwd: string }).cwd).toBe(saved);
    } finally {
      await rm(saved, { recursive: true, force: true });
    }
  });

  it("ships a config that renders one value and saves PWD", async () => {
    const config = await readFile(
      fileURLToPath(new URL("../nu/agent.nu", import.meta.url)),
      "utf-8",
    );
    // The rules both shells share sit in one file, so the saved directory is
    // there and the agent's config reaches it by sourcing it.
    const shared = await readFile(
      fileURLToPath(new URL("../nu/common.nu", import.meta.url)),
      "utf-8",
    );

    expect(config).toContain("$env.config.hooks.display_output");
    expect(config).toContain("source $common");
    expect(config).toContain('$env.config.table.mode = "none"');
    expect(shared).toContain("PI_NU_CWD_STATE");
  });
});
