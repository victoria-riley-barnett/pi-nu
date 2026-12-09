# Config for the in-pi REPL: values read as text, and no colour, because pi's
# TUI draws the text the caller returns.
$env.config.use_ansi_coloring = false
$env.config.table.mode = "rounded"
$env.config.footer_mode = "never"
$env.config.show_banner = false

# The panel height comes from pi. A table taller than this scrolls as one NUON
# value per line: no broken borders, and every row keeps its own keys.
def __budget [] {
    try { $env.PI_NU_REPL_BUDGET | into int } catch { 13 }
}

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

# Renders one value: scalars as text, string lists as lines, tables as a table
# that fits the panel, and a taller list as one NUON value per line.
def __repl_show [] {
    let x = $in
    let t = ($x | describe)

    if $t == "nothing" {
        null
    } else if ($t | str starts-with "binary") or $t == "byte stream" {
        # The panel draws text, so bytes read as text: a screenshot or a lock file still shows its head and says
        # how much of it was not text.
        let b = (try { $x | into binary } catch { $x })
        $"($b | decode utf-8)(char nl)[($b | bytes length) bytes were not text]"
    } else if ($t | str starts-with "string") {
        let bytes = (__hex_bytes $x)

        if $bytes == null {
            $x
        } else {
            $"($bytes | decode utf-8)(char nl)[($bytes | bytes length) bytes of hex, read as text]"
        }
    } else if ($t | str starts-with "int") or ($t | str starts-with "float") or ($t | str starts-with "bool") {
        $x
    } else if ($t | str starts-with "list<string") {
        $x | str join (char nl)
    } else {
        let rows = (try { $x | collect } catch { $x })
        let rendered = ($rows | table)
        let is_rows = ($t | str starts-with "table<") or ($t | str starts-with "list<")

        if $is_rows and (($rendered | lines | length) > (__budget)) {
            $rows | each {|item| $item | to nuon } | str join (char nl)
        } else {
            $rendered
        }
    }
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
    # Each line runs in a fresh `nu -c`, so keep the directory for the next one.
    if ($env.PI_NU_CWD_STATE? | default null) != null {
        try { $env.PWD | path expand | save --force $env.PI_NU_CWD_STATE } catch { null }
    }

    $in | __repl_show
}
