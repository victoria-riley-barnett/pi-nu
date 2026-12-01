/**
 * A refusal as a value, in vau's `(problem kind ...)` shape. A call that could
 * not mean anything answers with one of these, and nothing throws. The model
 * reads the kind, the field it needs, and the line to write next.
 */
export type Problem =
  | { kind: "bashism"; hint: string; line: string }
  | { kind: "parse"; message: string; line: number }
  | { kind: "unbound"; name: string; near: readonly string[] }
  | { kind: "missing"; path: string }
  | { kind: "usage"; message: string }
  | { kind: "timeout"; seconds: number }
  | { kind: "truncated"; path: string; lines: string; bytes: string }
  | { kind: "exit"; code: number };

function quote(text: string) {
  return JSON.stringify(text);
}

function words(values: readonly string[]) {
  return values.map(quote).join(" ");
}

function fields(problem: Problem): Array<string> {
  switch (problem.kind) {
    case "bashism":
      return [`(hint ${quote(problem.hint)})`, `(line ${quote(problem.line)})`];
    case "parse":
      return [`(line ${problem.line})`, `(say ${quote(problem.message)})`];
    case "unbound":
      return [`(name ${quote(problem.name)})`, `(near ${words(problem.near)})`];
    case "missing":
      return [`(path ${quote(problem.path)})`];
    case "usage":
      return [`(say ${quote(problem.message)})`];
    case "timeout":
      return [`(seconds ${problem.seconds})`];
    case "truncated":
      return [
        `(path ${quote(problem.path)})`,
        `(lines ${quote(problem.lines)})`,
        `(bytes ${quote(problem.bytes)})`,
      ];
    case "exit":
      return [`(code ${problem.code})`];
  }
}

/** One refusal, as the text the model reads. */
export function formatProblem(problem: Problem) {
  return [
    `(problem ${problem.kind}`,
    ...fields(problem).map((field) => `  ${field}`),
    ")",
  ].join("\n");
}

/** The `(near ...)` list, or nothing when the name is far from every other. */
export function nearLine(problem: Problem) {
  if (problem.kind !== "unbound" || problem.near.length === 0) {
    return "";
  }

  return `scope: ${problem.near.join(", ")}`;
}
