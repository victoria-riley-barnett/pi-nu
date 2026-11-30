# Config for agent calls: pi runs `nu --config <this file> -c '<command>'`.
# One value renders once, as text or NUON: no colour, no box tables.
$env.config.use_ansi_coloring = false
$env.config.error_style = "short"
$env.config.table.mode = "none"
$env.config.footer_mode = "never"
$env.config.show_banner = false

# Renders one value as text or NUON. The display hook uses it for the last value
# of a single-statement call, and the tool calls it once per statement.
def __show [] {
    let x = $in
    let t = ($x | describe)

    if $t == "nothing" {
        null
    } else if ($t | str starts-with "string") {
        $"($x)"
    } else if ($t | str starts-with "list<string") {
        $x | str join (char nl)
    } else {
        try { $x | to nuon } catch { $x | table | to text }
    }
}

$env.config.hooks.display_output = {||
    # `nu -c` starts a new shell, so record where `cd` left us for the next call.
    if ($env.PI_NU_CWD_STATE? | default null) != null {
        try { $env.PWD | path expand | save --force $env.PI_NU_CWD_STATE } catch { null }
    }

    $in | __show
}
