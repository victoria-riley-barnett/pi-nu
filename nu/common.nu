# The rules both shells share. `agent.nu` and `repl.nu` differ only in how they
# render a value, so the bytes, the rich row and the saved directory live here
# once. Each of them sources this file, so one edit reaches both.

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

# One rich row for the panel: `open a.nu | diff b.nu | block "diff" --kind diff`.
# The row goes to the file $env.PI_NU_BLOCKS names, one record per line, and the
# id comes back as the value, so a later call can replace the same block.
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

# `nu -c` starts a new shell, so record where `cd` left us for the next call.
def __save_cwd [] {
    if ($env.PI_NU_CWD_STATE? | default null) != null {
        try { $env.PWD | path expand | save --force $env.PI_NU_CWD_STATE } catch { null }
    }
}
