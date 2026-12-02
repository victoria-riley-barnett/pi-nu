import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AGENT_CONFIG, configFor, REPL_CONFIG, userConfig } from "./config";

describe("userConfig", () => {
  const saved = process.env.PI_NU_USER_CONFIG;
  let dir: string | undefined;

  afterEach(async () => {
    if (saved === undefined) {
      delete process.env.PI_NU_USER_CONFIG;
    } else {
      process.env.PI_NU_USER_CONFIG = saved;
    }

    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("takes the path it is given", async () => {
    dir = await mkdtemp(join(tmpdir(), "nu-config-"));
    const path = join(dir, "config.nu");
    await writeFile(path, "alias hi = '1 + 1'\n");
    process.env.PI_NU_USER_CONFIG = path;

    expect(userConfig()).toBe(path);
  });

  it("keeps no user config when the path is not there", () => {
    process.env.PI_NU_USER_CONFIG = join(tmpdir(), "no-such-config.nu");

    expect(userConfig()).toBeNull();
  });

  it("keeps no user config when it is turned off", () => {
    process.env.PI_NU_USER_CONFIG = "";

    expect(userConfig()).toBeNull();
  });
});

describe("configFor", () => {
  const saved = process.env.PI_NU_USER_CONFIG;
  let dir: string | undefined;

  afterEach(async () => {
    if (saved === undefined) {
      delete process.env.PI_NU_USER_CONFIG;
    } else {
      process.env.PI_NU_USER_CONFIG = saved;
    }

    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("sources the person's config first and pi-nu's rules last", async () => {
    dir = await mkdtemp(join(tmpdir(), "nu-config-"));
    const user = join(dir, "config.nu");
    await writeFile(user, "alias hi = '1 + 1'\n");
    process.env.PI_NU_USER_CONFIG = user;

    const path = configFor("agent", dir);
    const text = await readFile(path, "utf-8");

    expect(path).toMatch(/configs[/\\]agent-.+\.nu$/);
    expect(text.indexOf(`source ${JSON.stringify(user)}`)).toBeLessThan(
      text.indexOf(`source ${JSON.stringify(AGENT_CONFIG)}`),
    );
    expect(
      text.trimEnd().endsWith(`source ${JSON.stringify(AGENT_CONFIG)}`),
    ).toBe(true);
  });

  it("names only pi-nu's rules when there is no user config", async () => {
    dir = await mkdtemp(join(tmpdir(), "nu-config-"));
    process.env.PI_NU_USER_CONFIG = "";

    const path = configFor("repl", dir);
    const text = await readFile(path, "utf-8");

    expect(text).not.toContain("The person's own config");
    expect(text).toContain(`source ${JSON.stringify(REPL_CONFIG)}`);
  });

  it("writes one file per config and hands the same path back", async () => {
    dir = await mkdtemp(join(tmpdir(), "nu-config-"));
    process.env.PI_NU_USER_CONFIG = "";

    expect(configFor("agent", dir)).toBe(configFor("agent", dir));
    expect(configFor("repl", dir)).not.toBe(configFor("agent", dir));
  });
});
