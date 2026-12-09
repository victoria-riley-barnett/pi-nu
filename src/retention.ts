import {
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { SettingDefinition } from "@juanibiapina/pi-extension-settings";

/**
 * The agent state directory is the harness's scratch area, and three writers
 * leave files there with no bound: one `.agent` file a process, one report a
 * child, one line a turn. pi-nu owns the directory's settings, so it owns the
 * cleanup too, and a person sets the bound once.
 */

/** Child reports, one file a job. */
const JOB_FOLDER = "subagents";
/** One JSON line a turn, appended by the rate footer. */
const RATE_FILE = "rate.jsonl";
/** A process name, `<pid>.agent`, written by the agent switcher. */
const AGENT_FILE = /^(\d+)\.agent$/;

export const RETENTION_SETTINGS = [
  {
    id: "keepSubagentReports",
    label: "Keep Subagent Reports",
    description:
      "Newest child reports kept in the agent state directory; older files are removed at session start",
    defaultValue: "50",
  },
  {
    id: "keepRateLines",
    label: "Keep Rate Ledger Lines",
    description:
      "Newest lines kept in the rate ledger; the file is trimmed to this count at session start",
    defaultValue: "2000",
  },
] satisfies SettingDefinition[];

export type Retention = { reports: number; rateLines: number };

export const DEFAULT_RETENTION: Retention = { reports: 50, rateLines: 2000 };

/** A pid answers for its file only while it runs. EPERM is a live pid we do not own. */
export function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Remove every `<pid>.agent` whose process is gone. A missing directory is a
 * fresh install, not an error.
 */
export function pruneAgentFiles(
  stateDir: string,
  alive: (pid: number) => boolean = pidAlive,
) {
  let names: string[] = [];

  try {
    names = readdirSync(stateDir);
  } catch {
    return [] as string[];
  }

  const removed: string[] = [];

  for (const name of names) {
    const pid = AGENT_FILE.exec(name)?.[1];

    if (pid === undefined || alive(Number(pid))) {
      continue;
    }

    try {
      rmSync(join(stateDir, name), { force: true });
      removed.push(name);
    } catch {
      // A file another process holds is retried at the next start.
    }
  }

  return removed;
}

/** The reports in a folder, oldest first; a file that vanished sorts as stale. */
function reportsByAge(folder: string) {
  let names: string[] = [];

  try {
    names = readdirSync(folder).filter((name) => name.endsWith(".md"));
  } catch {
    return [] as string[];
  }

  return names
    .map((name) => {
      try {
        return { name, at: statSync(join(folder, name)).mtimeMs };
      } catch {
        return { name, at: 0 };
      }
    })
    .sort((a, b) => a.at - b.at)
    .map((file) => file.name);
}

/** Keep the newest `keep` child reports, by write time. */
export function pruneReports(stateDir: string, keep: number) {
  const folder = join(stateDir, JOB_FOLDER);
  const files = reportsByAge(folder);
  const extra = files.slice(0, Math.max(0, files.length - Math.max(0, keep)));
  const removed: string[] = [];

  for (const name of extra) {
    try {
      rmSync(join(folder, name), { force: true });
      removed.push(name);
    } catch {
      // A report a child still writes stays; the next start tries again.
    }
  }

  return removed;
}

/**
 * Keep the newest `keep` lines of the rate ledger. The rewrite goes through a
 * temp file and a rename, so a reader sees one file or the other. A line
 * appended during the rewrite is lost; the footer counts a sum, not a promise.
 */
export function trimRate(stateDir: string, keep: number) {
  const file = join(stateDir, RATE_FILE);
  let text = "";

  try {
    text = readFileSync(file, "utf-8");
  } catch {
    return 0;
  }

  const rows = text.split("\n");
  // A file ends with a newline; the empty row after it is not a line.
  if (rows[rows.length - 1] === "") {
    rows.pop();
  }

  const limit = Math.max(0, keep);

  if (rows.length <= limit) {
    return 0;
  }

  try {
    writeFileSync(
      `${file}.tmp`,
      `${rows.slice(rows.length - limit).join("\n")}\n`,
    );
    renameSync(`${file}.tmp`, file);
  } catch {
    return 0;
  }

  return rows.length - limit;
}

export type Pruned = { agents: string[]; reports: string[]; rateLines: number };

/** One pass over the three stores, so a session start costs one walk. */
export function pruneState(
  stateDir: string,
  retention: Retention = DEFAULT_RETENTION,
  alive: (pid: number) => boolean = pidAlive,
): Pruned {
  return {
    agents: pruneAgentFiles(stateDir, alive),
    reports: pruneReports(stateDir, retention.reports),
    rateLines: trimRate(stateDir, retention.rateLines),
  };
}
