import { describe, expect, it } from "vitest";

import { splitStatements, wrapStatements } from "./statements";

describe("splitStatements", () => {
  it("keeps one statement as one piece", () => {
    expect(splitStatements("ls /tmp | length")).toEqual(["ls /tmp | length"]);
  });

  it("splits on semicolons and newlines", () => {
    expect(splitStatements("ls /tmp; pwd\n1 + 1")).toEqual([
      "ls /tmp",
      "pwd",
      "1 + 1",
    ]);
  });

  it("ignores a trailing separator", () => {
    expect(splitStatements("ls;")).toEqual(["ls"]);
    expect(splitStatements("ls\n\n")).toEqual(["ls"]);
  });

  it("does not split inside a quoted string", () => {
    expect(splitStatements('echo "a;b"')).toEqual(['echo "a;b"']);
    expect(splitStatements("echo 'a;b'")).toEqual(["echo 'a;b'"]);
  });

  it("does not split inside a raw string", () => {
    expect(splitStatements("echo r#'a;b'#")).toEqual(["echo r#'a;b'#"]);
    expect(splitStatements('echo r##"a\n;b"##')).toEqual(['echo r##"a\n;b"##']);
  });

  it("keeps an escaped quote inside a string", () => {
    expect(splitStatements('echo "a\\";b"; pwd')).toEqual([
      'echo "a\\";b"',
      "pwd",
    ]);
  });

  it("does not split inside brackets or braces", () => {
    expect(splitStatements("def foo [] { a; b }")).toEqual([
      "def foo [] { a; b }",
    ]);
    expect(splitStatements("for x in [1; 2] {\n  print $x\n}")).toEqual([
      "for x in [1; 2] {\n  print $x\n}",
    ]);
  });

  it("drops a comment and keeps the next line", () => {
    expect(splitStatements("# one; two\nls")).toEqual(["ls"]);
  });

  it("keeps a line that continues after a pipe", () => {
    expect(splitStatements("ls /tmp |\n  first 2")).toEqual([
      "ls /tmp |\n  first 2",
    ]);
  });
});

describe("wrapStatements", () => {
  it("renders null for a single statement", () => {
    expect(wrapStatements("ls /tmp")).toBeNull();
  });

  it("renders each statement's value", () => {
    expect(wrapStatements("ls /tmp; pwd")).toBe(
      ["(ls /tmp) | __show | print", "(pwd) | __show | print"].join("\n"),
    );
  });

  it("passes a declaration through without a render call", () => {
    expect(wrapStatements("let a = 1; $a + 1")).toBe(
      ["let a = 1", "($a + 1) | __show | print"].join("\n"),
    );
  });

  it("passes an environment assignment through", () => {
    expect(wrapStatements("$env.FOO = 1; print $env.FOO")).toBe(
      ["$env.FOO = 1", "(print $env.FOO) | __show | print"].join("\n"),
    );
  });

  it("keeps a multi-line definition whole", () => {
    expect(wrapStatements("def foo [] { 1 }\nfoo")).toBe(
      ["def foo [] { 1 }", "(foo) | __show | print"].join("\n"),
    );
  });

  it("wraps a loop, which cannot join a pipeline", () => {
    expect(wrapStatements("for x in [1 2] { print $x }; ls")).toBe(
      [
        "(for x in [1 2] { print $x }) | __show | print",
        "(ls) | __show | print",
      ].join("\n"),
    );
  });

  it("wraps one statement when a later statement needs its value", () => {
    expect(wrapStatements("ls /tmp", "__show", true)).toBe(
      "(ls /tmp) | __show | print",
    );
  });

  it("keeps `cd` at the top level so the next statement sees the directory", () => {
    expect(wrapStatements("cd /tmp\nls", "__show", true)).toBe(
      ["cd /tmp", "(ls) | __show | print"].join("\n"),
    );
  });
});
