# Config for agent calls: pi runs `nu --config <this file> -c '<command>'`.
# One value renders once, as text or NUON: no colour, no box tables.
$env.config.use_ansi_coloring = false
$env.config.error_style = "short"
$env.config.table.mode = "none"
$env.config.footer_mode = "never"
$env.config.show_banner = false

# The bytes a lone hex literal stands for, or null. `first` slices an external's
# byte stream into bytes, and `to nuon` writes those bytes as `0x[…]`.
def __hex_bytes [text: string] {
    let body = ($text | str trim | str replace --regex '^0x\[' '' | str replace --regex '\]$' '')

    if $body =~ '^[0-9A-Fa-f]{2}( ?[0-9A-Fa-f]{2})*$' {
        $body | str replace --all ' ' '' | decode hex
    } else {
        null
    }
}

# Renders one value as text or NUON. The display hook uses it for the last value
# of a single-statement call, and the tool calls it once per statement.
# A long list renders as one row per line, so the line budget can cut it: a
# single wide line would slip under the byte limit and cost the model thousands
# of tokens it never asked for.
def __show [] {
    let x = $in
    let t = ($x | describe)

    if $t == "nothing" {
        null
    } else if ($t | str starts-with "binary") or $t == "byte stream" {
        # nu would print `0x[...]`, which is honest and useless. Decoded lossily, a screenshot, a lock file or a
        # grep over a mixed tree still answers; the count says how much of it was not text.
        let b = (try { $x | into binary } catch { $x })
        $"($b | decode utf-8)(char nl)[($b | bytes length) bytes were not text]"
    } else if ($t | str starts-with "string") {
        let bytes = (__hex_bytes $x)

        if $bytes == null {
            $"($x)"
        } else {
            $"($bytes | decode utf-8)(char nl)[($bytes | bytes length) bytes of hex, read as text]"
        }
    } else if ($t | str starts-with "list<string") {
        $x | str join (char nl)
    } else if ($t | str starts-with "list<") or ($t | str starts-with "table<") {
        let rows = (try { $x | collect } catch { $x })

        if ($rows | length) > 20 {
            $rows | each {|item| $item | to nuon } | str join (char nl)
        } else {
            $x | to nuon
        }
    } else {
        try { $x | to nuon } catch { $x | table | to text }
    }
}

# One answer again, by the id its call printed: `recall 7`.
# A card is the handle an answer carries, so an old answer costs nothing until a
# later call asks for it. The value is the card's lines, so a verb narrows it
# before the bytes come back: `recall 7 | first 20`, `recall 7 | where $it =~ x`.
# `recall 7 --raw` gives the whole text back instead.
def recall [id: int, --raw (-r)] {
    let dir = ($env.PI_NU_CARDS? | default "")

    if $dir == "" {
        return ("(problem usage" + (char nl) + "  (say \"This shell keeps no cards.\")" + (char nl) + ")")
    }

    let n = ($id | into string)
    let name = ($n + ".txt")
    let path = ($dir | path join $name)

    if not ($path | path exists) {
        let shown = ("cards/" + $name)
        let body = ("(problem missing" + (char nl) + "  (path " + (char dq) + $shown + (char dq) + ")" + (char nl) + ")")
        return $body
    }

    if $raw {
        return (open --raw $path)
    }

    let text = (open --raw $path)

    # A card that holds one JSON value parses, so `recall 7 | get name` works.
    if ($text | str trim | str substring 0..<1) in ["{" "["] {
        return ($text | from json)
    }

    # A list prints its own addresses, so a slice says where in the card it sits.
    $text | lines
}

# One rich row for the REPL: `open a.nu | diff b.nu | block "diff" --kind diff`.
# The row goes to the file $env.PI_NU_BLOCKS names, one row per line, and the id
# comes back as the value, so a later call can replace the same block.
def block [title: string, --kind (-k): string = "note", --tone (-t): string = ""] {
    let x = $in

    if $kind not-in ["note" "table" "diff"] {
        error make {msg: $"block --kind takes note, table or diff, not ($kind)"}
    }

    let tone = if $tone == "" {
        null
    } else if $tone in ["accent" "dim" "error"] {
        $tone
    } else {
        error make {msg: $"block --tone takes accent, dim or error, not ($tone)"}
    }

    let path = ($env.PI_NU_BLOCKS? | default "")

    if $path == "" {
        error make {msg: "block needs PI_NU_BLOCKS: the panel that opens this shell sets it to its blocks file."}
    }

    # A table body is one record a line, so the panel can align its columns.
    # A table body is one record a line, so the panel can align its columns.
    let body = if ($x | describe | str starts-with "string") {
        $x
    } else if $kind == "table" {
        let rows = (try { $x | collect } catch { $x })
        let t = ($rows | describe)

        if ($t | str starts-with "table<") or ($t | str starts-with "list<") {
            $rows | each {|row| $row | to nuon} | str join (char nl)
        } else {
            $x | to nuon
        }
    } else {
        $x | to nuon
    }
    let id = (random uuid)
    let row = {id: $id, title: $title, kind: $kind, body: $body, tone: $tone}

    ((($row | to json -r)) + (char nl)) | save --append $path

    $id
}

$env.config.hooks.display_output = {||
    # `nu -c` starts a new shell, so record where `cd` left us for the next call.
    if ($env.PI_NU_CWD_STATE? | default null) != null {
        try { $env.PWD | path expand | save --force $env.PI_NU_CWD_STATE } catch { null }
    }

    $in | __show
}
