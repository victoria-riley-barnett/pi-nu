import {
  diagnosticOf,
  diagnosticsOf,
  type NuDiagnostic,
} from "./nu-diagnostic";

/** One real run of this nu: a deprecation warning, then the refusal. */
const WARN_THEN_ERROR = `Warning: nu::parser::deprecated

  ! Command deprecated.
   ,-[source:1:14]
 1 | [[a]; [1]] | str upcase
   :              ^^^^^|^^^^
   :                   \`-- str upcase was deprecated in 0.114.0 and will be removed in a future release.
   \`----
  help: Use \`str uppercase\` instead.

Error: nu::shell::only_supports_this_input_type

  x Input type not supported.
   ,-[source:1:1]
 1 | [[a]; [1]] | str upcase
   : ^^^^^|^^^^   ^^^^^|^^^^
   :      |            \`-- only string input data is supported
   :      \`-- input type: record<a: int>
   \`----`;

/** Card 9792, as the card holds it: a table, then the block. ASCII glyphs. */
const EXTRA_POSITIONAL_ASCII = `╭────────────╮
│ empty list │
╰────────────╯

Error: nu::parser::extra_positional

  x Extra positional argument.
    ,-[/tmp/zotero-import.nu:68:85]
 67 |   if (($p | length) == 1) { return ($p | get 0 | into string) }
 68 |   if (($p | length) == 2) { return $"($p.0 | into string)-($p.1 | into string | str lpad -c '0' -l 2)" }
    :                                                                                     ^^|^
    :                                                                                       \`-- extra positional argument
 69 |   $p.0 | into string
    \`----
  help: Usage: str`;

/**
 * Card 9793 with nu's Unicode glyphs: the corpus holds the ASCII form only.
 * Same rows, same alignment; `×`, `╭─[`, `│`, `·`, `╰────` stand in for `x`,
 * `,-[`, `|`, `:`, `` `---- ``.
 */
const EXTRA_POSITIONAL_UNICODE = `Error: nu::parser::extra_positional

  × Extra positional argument.
   ╭─[/tmp/zotero-import.nu:68:69]
67 │   if (($p | length) == 1) { return ($p | get 0 | into string) }
68 │   if (($p | length) == 2) { let m = ($p | get 1 | into string | str lpad -c '0' -l 2); return $"($p | get 0 | into string)-($m)" }
   ·                                                                     ──┬─
   ·                                                                       ╰── extra positional argument
69 │   $p.0 | into string
   ╰────
  help: Usage: str`;

/** Card 16125, from the header line: the wanted words are two. */
const DID_YOU_MEAN_CHECK = `Error: nu::shell::external_command

  x External command failed
   ,-[source:1:22]
 1 | use tests/checks.nu; ci-check
   :                      ^^^^|^^^
   :                          \`-- Command \`ci-check\` not found
   \`----
  help: Did you mean \`checks ci-check\`?`;

/** Card 5524, from the header line. */
const DID_YOU_MEAN_STR = `Error: nu::shell::external_command

  x External command failed
   ,-[source:1:23]
 1 | use tests/lanes.nu *; stray "HEAD~1" []
   :                       ^^|^^
   :                         \`-- Command \`stray\` not found
   \`----
  help: Did you mean \`str\`?`;

/**
 * The rows nu 0.117.0 prints for `[1 2] | strjoin ","`, with the wanted words
 * the corpus holds for this shape (`str join`, as card 16125 holds two).
 */
const DID_YOU_MEAN_JOIN = `Error: nu::shell::external_command

  x External command failed
   ,-[source:1:9]
 1 | [1 2] | strjoin ","
   :         ^^^|^^^
   :            \`-- Command \`strjoin\` not found
   \`----
  help: Did you mean \`str join\`?`;

/**
 * The corpus shape of the input-type family: the help line holds both halves,
 * and nu wraps it after `input type:`. The type is a `table<...>`.
 */
const INPUT_TYPE_TABLE = `Error: nu::shell::only_supports_this_input_type

  x Input type not supported.
   ,-[/tmp/rows.nu:2:9]
 1 | let rows = [[a b]; [1 2]]
 2 | $rows | str join ","
   :         ^^^|^^^
   :            \`-- only string or byte stream input data is supported, input type:
                       table<element: record<a: int, b: int>, index: int>
   \`----`;

/**
 * The same family as nu 0.117.0 prints it: the label holds the type, and the
 * help line holds no `input type:` clause, so nothing here names a wanted.
 */
const INPUT_TYPE_SPLIT = `Error: nu::shell::only_supports_this_input_type

  x Input type not supported.
   ,-[source:1:1]
 1 | [[a b]; [1 2]] | str replace "1" "2"
   : ^^^^^^^|^^^^^^   ^^^^^|^^^^^
   :        |              \`-- only string input data is supported
   :        \`-- input type: record<a: int, b: int>
   \`----`;

/** Card 9792 shape with flags after the command: usage stops at `{flags}`. */
const USAGE_FLAGS = `Error: nu::parser::extra_positional

  x Extra positional argument.
   ,-[/tmp/lpad.nu:1:11]
 1 | "7" | str lpad -l 2 -c "0" 9
   :           ^^|^
   :             \`-- extra positional argument
   \`----
  help: Usage: str lpad {flags} <string> <length>`;

/** Card 5614 of the `--Users-v--` session: three class segments, no repair. */
const BROKEN_PIPE = `Error: nu::shell::io::broken_pipe

  x I/O error
    ,-[/Users/v/vau-project/pe/surfaces.nu:25:18]
 24 |     } else {
 25 |         $lines | str join "\\n"
    :                  ^^^^|^^^
    :                      \`-- Broken pipe
 26 |     }
    \`----`;

/** Card 2834, from the header line: the label is not a path. */
const DISPLAY_HOOK = `Error: nu::shell::io::broken_pipe

  x I/O error
   ,-[display_output hook:1:51]
 1 | if (term size).columns >= 100 { table -e } else { table }
   :                                                   ^^|^^
   :                                                     \`-- Broken pipe
   \`----`;

/** Card 565 of the pi-nu session: the mark row holds a rule, not a caret run. */
const PARSE_MISMATCH = `Error: nu::parser::parse_mismatch

  x Parse mismatch: expected ..
    ,-[/tmp/nu-fails.nu:9:10]
  8 |       let d = $r.message.details?
  9 |       ($d? != null) and ($d.exitCode? != null) and ($d.exitCode != 0) and ($d.refusal? == null)
    :          |
    :          \`-- expected .
 10 |     }
    \`----
  help: Check the syntax around this position — a typo, missing delimiter, or
        wrong separator is common.`;

/** Card 240 of the pi-nu session, whole: header and say, no span, no help. */
const NO_SPAN = `d67af5cb-0309-4a55-9a1a-ebaf8d2a300f
Error: nu::shell::external_command

  x External command failed`;

/** Card 3 of the restructure session, whole: a program's own stderr. */
const EXTERNAL_STDERR =
  "Error: External command failed: Command `measure` not found (Did you mean `timeit`?)";

/** Every case, one per source of `wanted`, with the record it must give back. */
const cases: { name: string; output: string; want: NuDiagnostic | null }[] = [
  {
    name: "takes the wanted input type from a wrapped help line",
    output: INPUT_TYPE_TABLE,
    want: {
      thing: "Input type not supported.",
      wanted: "string or byte stream",
      at: "2:9",
    },
  },
  {
    // The fixture is the block this nu prints: the pair sits in the caret
    // labels, not in a comma clause.
    name: "reads the pair from the caret labels",
    output: INPUT_TYPE_SPLIT,
    want: {
      thing: "input type: record<a: int, b: int>",
      wanted: "string",
      at: "1:1",
    },
  },
  {
    name: "takes the words Did you mean names",
    output: DID_YOU_MEAN_JOIN,
    want: {
      thing: "External command failed",
      wanted: "str join",
      at: "1:9",
    },
  },
  {
    name: "takes two wanted words from a path suggestion",
    output: DID_YOU_MEAN_CHECK,
    want: {
      thing: "External command failed",
      wanted: "checks ci-check",
      at: "1:22",
    },
  },
  {
    name: "takes one wanted word from a command suggestion",
    output: DID_YOU_MEAN_STR,
    want: {
      thing: "External command failed",
      wanted: "str",
      at: "1:23",
    },
  },
  {
    name: "stops the usage at the first {flags}",
    output: USAGE_FLAGS,
    want: {
      thing: "Extra positional argument.",
      wanted: "Usage: str lpad",
      at: "1:11",
    },
  },
  {
    name: "reads Extra positional argument with Unicode glyphs",
    output: EXTRA_POSITIONAL_UNICODE,
    want: {
      thing: "Extra positional argument.",
      wanted: "Usage: str",
      at: "68:69",
    },
  },
  {
    name: "reads Extra positional argument with ASCII glyphs",
    output: EXTRA_POSITIONAL_ASCII,
    want: {
      thing: "Extra positional argument.",
      wanted: "Usage: str",
      at: "68:85",
    },
  },
  {
    name: "keeps wanted null for an I/O error with no help line",
    output: BROKEN_PIPE,
    want: {
      thing: "I/O error",
      wanted: null,
      at: "25:18",
    },
  },
  {
    name: "reads a span whose label is not a path",
    output: DISPLAY_HOOK,
    want: {
      thing: "I/O error",
      wanted: null,
      at: "1:51",
    },
  },
  {
    name: "keeps wanted null for a help line that names no usage",
    output: PARSE_MISMATCH,
    want: {
      thing: "Parse mismatch: expected ..",
      wanted: null,
      at: "9:10",
    },
  },
  {
    name: "keeps an external command's own message and no wanted",
    output: NO_SPAN,
    want: {
      thing: "External command failed",
      wanted: null,
      at: null,
    },
  },
  {
    name: "returns null for a program's own stderr",
    output: EXTERNAL_STDERR,
    want: null,
  },
  {
    // The shape a live call prints: `nu/agent.nu` sets error_style = "short".
    name: "reads the one-line shape of a refused input type",
    output:
      "Error: Input type not supported.: only string input data is supported, input type: record<a: int>",
    want: {
      thing: "input type: record<a: int>",
      wanted: "string",
      at: null,
    },
  },
  {
    name: "reads the one-line shape of a refused argument",
    output:
      "Error: Extra positional argument.: extra positional argument (Usage: str )",
    want: {
      thing: "Extra positional argument.",
      wanted: "Usage: str",
      at: null,
    },
  },
  {
    // The input-type family with three accepted types: nu writes a comma
    // between them, so no one part of the tail holds the whole wanted.
    name: "joins the wanted words the one-line shape splits on commas",
    output:
      "Error: Input type not supported.: only list<any>, table, and range input data is supported, input type: string",
    want: {
      thing: "input type: string",
      wanted: "list<any>, table, and range",
      at: null,
    },
  },
  {
    // nu 0.117.0, verbatim: `[[a]; [1]] | get zzz` under error_style = short.
    // The say row carries its own object, so nu writes no full stop after it.
    name: "reads a one-line headline with no full stop",
    output:
      "Error: Cannot find column 'zzz': column 'zzz' is missing in one or more values, value originates here (If some rows have this column, try using 'zzz?' for optional access, or pre-fill using the `default` command)",
    want: {
      thing: "Cannot find column 'zzz'",
      wanted: null,
      at: null,
    },
  },
  {
    // nu 0.117.0, verbatim: `1 / 0`. The full stop belongs to the say row, so
    // the thing keeps it and stops at the colon after it.
    name: "keeps the full stop in the thing",
    output: "Error: Division by zero.: division by zero",
    want: {
      thing: "Division by zero.",
      wanted: null,
      at: null,
    },
  },
  {
    // nu 0.117.0, verbatim: `"abc" | str upcase 1`. The headline never had a
    // full stop, so the first `: ` ends it, and the label is left with no
    // pattern to answer: the thing is what nu said, and that is enough.
    name: "reads a one-line headline that never had a full stop to lose",
    output:
      "Error: Data cannot be accessed with a cell path: string doesn't support cell paths",
    want: {
      thing: "Data cannot be accessed with a cell path",
      wanted: null,
      at: null,
    },
  },
  {
    name: "returns null for output with no header at all",
    output: "ls: no such file or directory\n",
    want: null,
  },
];

describe("diagnosticOf", () => {
  for (const { name, output, want } of cases) {
    it(name, () => {
      expect(diagnosticOf(output)).toEqual(want);
    });
  }

  it("answers the error, not the warning above it", () => {
    expect(diagnosticOf(WARN_THEN_ERROR)).toEqual({
      thing: "input type: record<a: int>",
      wanted: "string",
      at: "1:1",
    });
  });
});

describe("diagnosticsOf", () => {
  it("keeps the warning that names a replacement", () => {
    expect(diagnosticsOf(WARN_THEN_ERROR)).toEqual([
      {
        thing: "Command deprecated.",
        wanted: "str uppercase",
        at: "1:14",
      },
      {
        thing: "input type: record<a: int>",
        wanted: "string",
        at: "1:1",
      },
    ]);
  });

  it("reads a one-line warning as a notice", () => {
    expect(
      diagnosticsOf(
        "Warning: Command deprecated.: str upcase was deprecated in 0.114.0 (Use `str uppercase` instead.)",
      ),
    ).toEqual([
      { thing: "Command deprecated.", wanted: "str uppercase", at: null },
    ]);
  });

  it("answers nothing for a plain value", () => {
    expect(diagnosticsOf("42\n")).toEqual([]);
  });
});
