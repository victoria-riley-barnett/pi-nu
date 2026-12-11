import { describe, expect, it } from "vitest";

import { bound, writesOf } from "./check";
import { cachedScope, type ScopeEntry } from "./scope";

const entries: Array<ScopeEntry> = [
  { name: "ls", kind: "command" },
  { name: "open", kind: "command" },
  { name: "$env", kind: "variable" },
];

describe("a head the scope has", () => {
  it.for([
    { line: "explain this bug please", bound: false },
    { line: "docs", bound: false },
    { line: "ls | where size > 1kb", bound: true },
    { line: "open", bound: true },
    { line: "$var | length", bound: true },
    { line: "~/projects/x.nu", bound: true },
  ])("answers $line as $bound", ({ line, bound: expected }) => {
    expect(bound(line, entries)).toBe(expected);
  });

  it("finds a name at the near end of a path", () => {
    expect(bound("./script.nu", [])).toBe(true);
    expect(bound("../x/y.nu", [])).toBe(true);
    expect(bound("/usr/bin/env", [])).toBe(true);
  });

  it("reads a declaration as a form nu parses", () => {
    expect(bound("let x = 1", [])).toBe(true);
    expect(bound("mut y = 2", [])).toBe(true);
  });

  it("finds nothing in an empty head", () => {
    expect(bound("", entries)).toBe(false);
    expect(bound("   ", entries)).toBe(false);
  });

  it("matches a whole name, never a prefix", () => {
    expect(bound("lsd", entries)).toBe(false);
    expect(bound("opener", entries)).toBe(false);
  });
});

describe("the targets a check names", () => {
  it("reads a redirect to a file", () => {
    expect(writesOf("ls > out.txt")).toEqual(["out.txt"]);
  });

  it("reads every redirect nu names by its own word", () => {
    expect(writesOf("pnpm test o> run.log")).toEqual(["run.log"]);
    expect(writesOf("pnpm test out+err> both.log")).toEqual(["both.log"]);
    expect(writesOf("ls >> all.log")).toEqual(["all.log"]);
  });

  it("does not read a comparison as a write", () => {
    expect(writesOf("ls | where size > 1kb")).toEqual([]);
    expect(writesOf("ls | where name > $env.NAME")).toEqual([]);
  });

  it("reads the verbs that write and the line of a save", () => {
    expect(writesOf("mkdir out")).toEqual(["mkdir out"]);
    expect(writesOf("$x | save --force out.txt")).toContain("out.txt");
  });
});

describe("the cache is the only list", () => {
  it("answers null for a cwd nothing asked about", () => {
    expect(cachedScope("/nowhere/pi-nu-never-asked")).toBeNull();
  });
});
