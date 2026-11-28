# Kontinuum

A niri-style scrollable tiling KWin script (Plasma 6.7), tuned to my own workflow. Karousel (GPLv3) was used as a reference, so kontinuum is GPLv3 too.

## What it does
- Each workspace × monitor is an endlessly scrolling row of columns. A column can hold stacked windows.
- **Maximize keeps the window in the row**: the title-bar button, a double-click or Meta+F makes the *column* full width.
- **Dragging a window tiles it.** A blue marker shows where it will land:
  - outer quarter of a column → a new column on that side
  - middle → stacked into that column (above or below the window under the cursor)
  - hold at the top or bottom screen edge → move to the workspace above or below (a new one is created at the bottom if needed)
- **Dynamic vertical workspaces**: there is always one empty workspace at the bottom, and empty ones are removed when you leave them.
- With more than one monitor, columns scrolled off-screen are minimized so they don't spill onto the other monitor (`hideOffscreen`).
- 3-finger horizontal swipe scrolls the row.

## Install
    ./tools/setup-kwin.sh   # once: turns off Karousel, makes the workspace layout vertical, stops edge-drag maximize/quick tiling
    make install
    make logs               # watch output

## Default keys (rebind in System Settings → Shortcuts → KWin, "kontinuum: …")
| Keys | Action |
|---|---|
| Meta+←/→ | focus column |
| Meta+↑/↓ | focus window in column, or the workspace above/below |
| Meta+Ctrl+←/→ | move column |
| Meta+Shift+↑/↓ | move window up/down in its stack (past the end: to the next workspace) |
| Meta+[ / Meta+] | move a window into the neighbouring column, or out of its column |
| Meta+PgUp/PgDn | workspace up/down |
| Meta+Ctrl+PgUp/PgDn | move column to workspace up/down |
| Meta+Shift+PgUp/PgDn | move window to workspace up/down |
| Meta+R | cycle preset widths · Meta+Ctrl+-/= change width ±5–10% |
| Meta+F | maximize column · Meta+Shift+F fullscreen · Meta+T tabbed column |
| Meta+C | center column · Meta+Home/End first/last column |
| Meta+Shift+V | toggle floating · Meta+Q close |

A key that another KWin action already uses won't register. Clear these KWin defaults first:
Quick Tile Left/Right/Top/Bottom (Meta+arrows), Maximize (Meta+PgUp), Minimize (Meta+PgDn),
Switch One Desktop Left/Right/Up/Down (Meta+Ctrl+arrows).

## Config (kwinrc `[Script-kontinuum]`)
`gap` 12 · `presetWidths` "0.333333,0.5,0.666667" · `defaultWidth` 0.5 · `center` never|always|overflow ·
`hideOffscreen` auto|always|never · `animMs` 160 · `edgeDelayMs` 350 · `dynamicWorkspaces` true ·
`newColumnPlacement` after-focused|end · `floatClasses` (comma list) · `dragDropFloating` true ·
`gestureWorkspaces` false (3-finger up/down; enable after the KWin patch in `gentoo/`) · `swipeThreshold` 0.1 · `debug` false

## Layout memory
Columns, stacks, widths and workspaces are saved to `~/.config/kontinuum-layout.conf` and restored on
script reload (exact window match) and after logout/login (matched by app class + title). Windows
closed during the logout burst are kept; windows you closed earlier are forgotten. Unmatched saved
entries expire 10 minutes after login. Delete the file to start fresh.

## Per-app rules
Set `[Script-kontinuum] rules` to a JSON array. The first matching rule wins; `app` matches the window
class or desktop file name, `title` is an optional regex on the window title.

    kwriteconfig6 --file kwinrc --group Script-kontinuum --key rules \
      '[{"app":"org.kde.konsole","width":0.333},{"app":"waterfox","width":0.667},
        {"app":"io.github.Qalculate.qalculate-qt","float":true},
        {"app":"org.kde.dolphin","title":"^Downloads","width":0.25}]'
    ~/src/kontinuum/tools/reload.sh

Fields: `width` (0–1, column width when the window opens), `float` (never tile), `full` (open as
a maximized column). No rules are built in; empty means every app is treated the same. Invalid
JSON is ignored and logged. Find an app's id with
`qdbus6 org.kde.KWin /KWin org.kde.KWin.queryWindowInfo` (click the window).

## License
GPL-3.0. See [LICENSE](LICENSE). Karousel (GPL-3.0) was used as a reference.
