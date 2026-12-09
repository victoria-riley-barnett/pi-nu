# Config for the in-pi REPL: values read as text, and no colour, because pi's
# TUI draws the text the caller returns.
$env.config.use_ansi_coloring = false
$env.config.table.mode = "rounded"
$env.config.footer_mode = "never"
$env.config.show_banner = false

# The bytes, the rich row and the saved directory: the rules both shells share.
const common = (path self | path dirname | path join "common.nu")
source $common

# The panel height comes from pi. A table taller than this scrolls as one NUON
# value per line: no broken borders, and every row keeps its own keys.
def __budget [] {
    try { $env.PI_NU_REPL_BUDGET | into int } catch { 13 }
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

$env.config.hooks.display_output = {||
    __save_cwd

    $in | __repl_show
}
