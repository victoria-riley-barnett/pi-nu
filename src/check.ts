import { spawn } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { ScopeEntry } from "./scope";
import { termOf } from "./statements";

export interface Diagnostic {
  line: number;
  message: string;
  severity: string;
}

export interface Check {
  text: string;
  term: Array<Array<string>>;
  diagnostics: Array<Diagnostic>;
  writes: Array<string>;
  paths: Array<string>;
}

const REDIRECT = /(?:^|\s)(o>|err>|out\+err>|>>)\s*(\S+)/g;
/** A bare `>` is a redirect or a comparison. Only a path-like target settles it. */
const BARE_REDIRECT = /(?:^|\s)>\s*(\S+)/g;
const PATHLIKE = /[/.~]/;
const SAVE = /\bsave\s+(?:--\w+\s+)*([^\s|;]+)/g;
const WRITES = /\b(rm|mv|cp|mkdir|touch|truncate)\s+([^\s|;]+)/g;
const PATHISH =
  /(?:^|[\s|;])((?:\.{1,2}\/|~\/|\/)?[\w.-]+(?:\/[\w.-]+)+|[\w-]+\.[a-z]{1,6})(?=$|[\s|;])/gi;

/** A form nu parses before it looks a name up, so it needs no entry. */
const KEYWORDS = new Set([
  "let",
  "mut",
  "const",
  "def",
  "export",
  "use",
  "source",
  "if",
  "else",
  "for",
  "while",
  "match",
  "try",
  "return",
  "do",
]);

/** A path a program runs from, not a name the scope holds. */
function isPathForm(head: string) {
  return head.startsWith("~") || head.startsWith("/") || head.includes("/");
}

/**
 * Whether the first word of a line is a name the scope has. nu turns any bare
 * word into an external call, so prose and code look alike there; this answers
 * the part nu cannot, and reads entries already fetched, never a new spawn.
 */
export function bound(head: string, entries: readonly ScopeEntry[]): boolean {
  const word = head.trim().split(/[\s;,]+/)[0] ?? "";

  if (!word) {
    return false;
  }

  if (word.startsWith("$") || isPathForm(word)) {
    return true;
  }

  if (KEYWORDS.has(word)) {
    return true;
  }

  return entries.some((entry) => entry.name === word);
}

/** The character offset of a span, as `--ide-check` reports it. */
function lineAt(text: string, offset: number) {
  return text.slice(0, Math.max(0, offset)).split("\n").length;
}

function diagnosticsOf(stdout: string, text: string) {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const entry = JSON.parse(line) as {
          severity?: string;
          message?: string;
          span?: { start?: number };
        };

        if (!entry.message) {
          return [];
        }

        return [
          {
            line: lineAt(text, entry.span?.start ?? 0),
            message: entry.message,
            severity: entry.severity ?? "Error",
          },
        ];
      } catch {
        return [];
      }
    });
}

/** The places a line names as targets: read off the text, never guessed. */
export function writesOf(text: string) {
  const named: Array<string> = [];

  for (const match of text.matchAll(REDIRECT)) {
    if (match[2] && !match[2].startsWith("&")) {
      named.push(match[2]);
    }
  }

  // `where size > 1kb` is a comparison; `ls > out.txt` names a file.
  for (const match of text.matchAll(BARE_REDIRECT)) {
    const target = match[1];

    if (target && !target.startsWith("$") && PATHLIKE.test(target)) {
      named.push(target);
    }
  }

  for (const match of text.matchAll(SAVE)) {
    if (match[1] && !match[1].startsWith("$")) {
      named.push(match[1]);
    }
  }

  for (const match of text.matchAll(WRITES)) {
    named.push(`${match[1]} ${match[2]}`);
  }

  return [...new Set(named)];
}

/** The paths a line names that exist where it would run. */
function pathsOf(text: string, cwd: string) {
  const found: Array<string> = [];

  for (const match of text.matchAll(PATHISH)) {
    const path = match[1];
    if (!path) {
      continue;
    }

    try {
      statSync(resolve(cwd, path.replace(/^~\//, `${process.env.HOME}/`)));
      found.push(path);
    } catch {
      // A path that is not there yet is not an answer.
    }
  }

  return [...new Set(found)];
}

function runCheck(file: string, config: string, cwd: string) {
  return new Promise<string>((resolve_) => {
    const child = spawn("nu", ["--config", config, "--ide-check", "20", file], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout: Array<Buffer> = [];

    child.stdout?.on("data", (data) => stdout.push(Buffer.from(data)));
    child.stderr?.on("data", () => {});
    child.on("error", () => resolve_(""));
    child.on("close", () =>
      resolve_(Buffer.concat(stdout).toString("utf-8").trim()),
    );
  });
}

/**
 * What a line means before anything runs: its statements, its term, what nu
 * makes of the syntax, and the paths it names. Effects wait for `run`.
 */
export async function checkLine(
  text: string,
  options: { cwd: string; config: string; dir: string; name: string },
): Promise<Check> {
  const file = join(options.dir, `nu-check-${options.name}.nu`);
  writeFileSync(file, text, "utf-8");

  const stdout = await runCheck(file, options.config, options.cwd);

  return {
    text,
    term: termOf(text),
    diagnostics: diagnosticsOf(stdout, text),
    writes: writesOf(text),
    paths: pathsOf(text, options.cwd),
  };
}

/** A check as the rows a model reads before it commits to a call. */
export function formatCheck(check: Check) {
  const statements = check.term.map(
    (stages, index) => `${index + 1}  ${stages.join(" | ")}`,
  );

  const diagnostics = check.diagnostics.map(
    (entry) => `${entry.severity} line ${entry.line}: ${entry.message}`,
  );

  const notes = [
    check.writes.length > 0
      ? `writes named: ${check.writes.join(", ")} (not run)`
      : "writes named: none",
    check.paths.length > 0 ? `paths here: ${check.paths.join(", ")}` : "",
  ].filter(Boolean);

  return [
    `${statements.length} statement${statements.length === 1 ? "" : "s"}`,
    ...statements,
    ...(diagnostics.length > 0 ? diagnostics : ["no parse errors"]),
    ...notes,
  ].join("\n");
}
