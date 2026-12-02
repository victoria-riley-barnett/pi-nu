/**
 * Which rex session this pane sits in.
 *
 * pi runs inside a rex block, and `REX_BLOCK` names it. The block answers with
 * its session, and the session answers with its label, so two calls name the
 * panes the human is looking at. Everything here fails soft: no rex, no chip.
 */
import { execFile } from "node:child_process";

const TIMEOUT_MS = 1500;

/** Runs one rex command and answers its stdout, or an empty string. */
async function rexRun(args: string[]): Promise<string> {
  return new Promise((done) => {
    execFile("rex", args, { timeout: TIMEOUT_MS }, (error, stdout) => {
      done(error ? "" : stdout);
    });
  });
}

/** A known field of one JSON answer, or null when the answer is not JSON. */
function field(json: string, name: string): string | null {
  try {
    const value = JSON.parse(json) as Record<string, unknown>;
    const named = value[name];

    return typeof named === "string" && named ? named : null;
  } catch {
    return null;
  }
}

/** The session that owns a block: `session:…`. */
export function sessionOf(blockJson: string) {
  return field(blockJson, "session_id");
}

/** The label a person gave that session. */
export function labelOf(sessionJson: string) {
  return field(sessionJson, "label");
}

/** The label of the rex session this pane belongs to, or null. */
export async function rexSessionLabel(
  env: Record<string, string | undefined> = process.env,
  run: (args: string[]) => Promise<string> = rexRun,
): Promise<string | null> {
  const block = env.REX_BLOCK;

  if (!block) {
    return null;
  }

  const session = sessionOf(await run(["block", "inspect", block, "--json"]));

  return session
    ? labelOf(await run(["session", "inspect", session, "--json"]))
    : null;
}
