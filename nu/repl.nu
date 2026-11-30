# Config for the in-pi REPL: tables and errors read as a person expects, and no
# colour, because pi's TUI draws the text the caller returns.
$env.config.use_ansi_coloring = false
$env.config.table.mode = "rounded"
$env.config.footer_mode = "never"
$env.config.show_banner = false

# Renders one value: scalars as text, tables as a table, string lists as lines.
def __repl_show [] {
    let x = $in
    let t = ($x | describe)

    if $t == "nothing" {
        null
    } else if ($t | str starts-with "string") or ($t | str starts-with "int") or ($t | str starts-with "float") or ($t | str starts-with "bool") {
        $x
    } else if ($t | str starts-with "list<string") {
        $x | str join (char nl)
    } else {
        $x | table
    }
}

$env.config.hooks.display_output = {||
    # Each line runs in a fresh `nu -c`, so keep the directory for the next one.
    if ($env.PI_NU_CWD_STATE? | default null) != null {
        try { $env.PWD | path expand | save --force $env.PI_NU_CWD_STATE } catch { null }
    }

    $in | __repl_show
}
