import { spawn } from "node:child_process";

export type ScopeKind = "command" | "alias" | "variable";

export interface ScopeEntry {
  name: string;
  kind: ScopeKind;
}

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; entries: Array<ScopeEntry> }>();

/** The names in scope where a call runs: commands, aliases, variables. */
export const SCOPE_SCRIPT = `[(scope commands | each {|c| {name: $c.name, kind: "command"}})
 (scope aliases | each {|a| {name: $a.name, kind: "alias"}})
 (scope variables | each {|v| {name: $v.name, kind: "variable"}})]
| flatten
| sort-by name
| to json --raw`;

/** One name, asked of the scope that holds it. */
export const DESCRIBE_SCRIPT = `let n = $env.PI_NU_NAME
let command = (scope commands | where name == $n | select name category description | first 3)
let alias = (scope aliases | where name == $n | select name usage | first 3)
let variable = (scope variables | where name == $n | select name type | first 3)
{command: $command, alias: $alias, variable: $variable} | to json --raw`;

function runNu(script: string, config: string, cwd: string, env = {}) {
  return new Promise<{ output: string; exitCode: number }>((resolve) => {
    const child = spawn("nu", ["--config", config, "-c", script], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const stdout: Array<Buffer> = [];
    const stderr: Array<Buffer> = [];

    child.stdout?.on("data", (data) => stdout.push(Buffer.from(data)));
    child.stderr?.on("data", (data) => stderr.push(Buffer.from(data)));
    child.on("error", () => resolve({ output: "", exitCode: 1 }));
    child.on("close", (code) => {
      resolve({
        output: [...stdout, ...stderr]
          .map((chunk) => chunk.toString("utf-8"))
          .join("")
          .trim(),
        exitCode: code ?? 1,
      });
    });
  });
}

function distance(left: string, right: string) {
  const rows = left.length + 1;
  const cols = right.length + 1;
  let previous = Array.from({ length: cols }, (_, col) => col);

  for (let row = 1; row < rows; row += 1) {
    const current = [row];

    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1;
      current[col] = Math.min(
        (previous[col] ?? 0) + 1,
        (current[col - 1] ?? 0) + 1,
        (previous[col - 1] ?? 0) + cost,
      );
    }

    previous = current;
  }

  return previous[cols - 1] ?? 0;
}

/** The names a wrong name is probably reaching for: near enough to copy. */
export function nearestNames(
  name: string,
  names: readonly string[],
  limit = 3,
) {
  const wanted = name.toLowerCase();

  return names
    .filter((candidate): candidate is string => typeof candidate === "string")
    .map((candidate) => {
      const other = candidate.toLowerCase();
      const score = other.startsWith(wanted.slice(0, 2))
        ? 0
        : other.includes(wanted) || wanted.includes(other)
          ? 1
          : distance(wanted, other);
      return { candidate, score };
    })
    .filter((entry) => entry.score <= 2)
    .sort((left, right) => left.score - right.score)
    .slice(0, limit)
    .map((entry) => entry.candidate);
}

/**
 * The scope is state, not configuration: it changes with cwd, with a sourced
 * file, and with a `use`. A short cache keeps a burst of calls to one boot.
 */
export async function scopeOf(cwd: string, config: string) {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.entries;
  }

  const result = await runNu(SCOPE_SCRIPT, config, cwd);

  if (result.exitCode !== 0) {
    return [];
  }

  try {
    const parsed = JSON.parse(result.output) as Array<ScopeEntry>;
    const entries = parsed.filter(
      (entry) => entry && typeof entry.name === "string",
    );
    cache.set(cwd, { at: Date.now(), entries });
    return entries;
  } catch {
    return [];
  }
}

export interface Description {
  command: Array<Record<string, unknown>>;
  alias: Array<Record<string, unknown>>;
  variable: Array<Record<string, unknown>>;
}

/** One name as the scope answers it: what it is, where it sits, how to call it. */
export async function describeName(name: string, cwd: string, config: string) {
  const result = await runNu(DESCRIBE_SCRIPT, config, cwd, {
    PI_NU_NAME: name,
  });

  if (result.exitCode !== 0) {
    return null;
  }

  try {
    return JSON.parse(result.output) as Description;
  } catch {
    return null;
  }
}

export function formatDescription(name: string, described: Description) {
  const lines = [`(name ${JSON.stringify(name)})`];

  for (const command of described.command) {
    lines.push(
      `(command ${[command.name, command.category].map((value) => String(value ?? "")).join(" ")})`,
    );

    if (command.description) {
      lines.push(`  (say ${JSON.stringify(String(command.description))})`);
    }
  }

  for (const alias of described.alias) {
    lines.push(`(alias ${String(alias.name ?? name)})`);

    if (alias.usage) {
      lines.push(`  (say ${JSON.stringify(String(alias.usage))})`);
    }
  }

  for (const variable of described.variable) {
    lines.push(
      `(variable ${String(variable.name ?? name)} ${String(variable.type ?? "")})`,
    );
  }

  return lines.join("\n");
}

/** The environment, bounded: names grouped by kind, and the kept ones. */
export function formatScope(
  entries: readonly ScopeEntry[],
  jets: readonly string[],
  limit = 80,
) {
  const counts = entries.reduce<Record<string, number>>((total, entry) => {
    total[entry.kind] = (total[entry.kind] ?? 0) + 1;
    return total;
  }, {});

  const head = [
    `${entries.length} names in scope`,
    `${counts.command ?? 0} commands`,
    `${counts.alias ?? 0} aliases`,
    `${counts.variable ?? 0} variables`,
    jets.length > 0 ? `jets: ${jets.join(", ")}` : "no jets yet",
  ].join(" · ");

  const rows = entries
    .slice(0, limit)
    .map((entry) => `${entry.name.padEnd(24)} ${entry.kind}`);

  const hidden = Math.max(0, entries.length - rows.length);
  const tail = hidden > 0 ? [`… ${hidden} more; \`describe <name>\``] : [];

  return [head, ...rows, ...tail].join("\n");
}
