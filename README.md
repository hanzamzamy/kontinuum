# Kontinuum

Scrollable tiling for KDE Plasma 6, in the style of niri: every workspace is an endless row of
columns, and workspaces stack vertically and appear or disappear as you use them. It is a KWin
script, so it runs on a regular Plasma session.

## What it does
- **Endless rows.** Each workspace (per monitor) is a row of columns that scrolls sideways. A column
  holds one window, a vertical stack of windows, or tabs.
- **Maximize stays in the row.** The maximize button, a title-bar double-click or the shortcut make
  the *column* full width instead of covering everything.
- **Drag to tile.** Drag a window and a preview shows where it lands:
  - over the edge of a column → a new column there
  - over the middle → stacked into that column (or a new tab, in a tabbed column)
  - hold at the very top or bottom of the screen → move to the workspace above or below
  - against the left or right screen edge → the row scrolls, so off-screen columns are reachable
- **Dynamic vertical workspaces.** There is always one empty workspace at the top and one at the
  bottom; put a window on either and a new empty one appears beyond it. Empty workspaces in between
  disappear when you leave them. Rows are endless sideways; vertically KWin allows at most 25
  desktops, so up to 23 are in use alongside the two empty ones.
- **Overview (Meta+O).** Every workspace at once with live window previews and the visible part of
  each row outlined. Click a window to jump there, click a row to switch to it, drag a window to
  move it: onto another window to stack, between columns for a new column, onto an empty row to
  start a workspace. New windows open where you are; rearrange them from here.
- **Touchpad.** 3-finger sideways swipe scrolls the row, with momentum. Optionally 3-finger
  up/down switches workspace (see [Touchpad](#touchpad)).
- **Layout memory (optional).** Columns, stacks, widths, tabs and workspaces can be saved and
  restored after a script reload or a logout/login, with apps Plasma doesn't reopen started for you.
  Turn it off in Settings if you'd rather start clean.

## Install
Requires Plasma 6 (tested on 6.7), `tsc` (TypeScript) and `node` to build.

    git clone https://github.com/hanzamzamy/kontinuum && cd kontinuum
    ./tools/reload.sh       # build, install and (re)load; run again after every update
    ./tools/setup-kwin.sh   # optional, see below

`reload.sh` also installs a small helper (`~/.local/bin/kontinuumd`, started at login) that keeps
the workspace grid in one column so workspace switching slides up and down, and reopens apps after
login. `setup-kwin.sh` turns off KWin's drag-to-edge maximize and quick tiling (they fight with
dragging between workspaces) and disables Karousel if it is enabled; it backs up `kwinrc` first.

Enable or disable Kontinuum in System Settings → Window Management → KWin Scripts.

## Settings
System Settings → Window Management → KWin Scripts → Kontinuum → configure button. Changes apply
immediately; no reload needed. Everything is stored in `kwinrc` under `[Script-kontinuum]`.

## Shortcuts
Press **Meta+/** (a popup: any other key, a click or switching away closes it) to see every Kontinuum action with the keys currently bound to it, plus the KWin
shortcuts that matter alongside it. It reads the live bindings, so it always matches what you set.

All actions are listed in System Settings → Shortcuts → KWin as "Kontinuum: …" and can be bound to
anything. The defaults are a starting point modelled on niri:

| Default keys | Action |
|---|---|
| Meta+←/→ | focus column |
| Meta+↑/↓ | focus window in column, or the workspace above/below |
| Meta+Home/End | first/last column |
| Meta+Ctrl+←/→ | move column |
| Meta+Shift+↑/↓ | move window within its stack (past the end: to the next workspace) |
| Meta+[ / Meta+] | move a window into the neighbouring column, or out of its column |
| Meta+PgUp/PgDn | workspace up/down |
| Meta+Ctrl+PgUp/PgDn | move column to workspace up/down |
| Meta+Shift+PgUp/PgDn | move window to workspace up/down |
| Meta+R | cycle preset widths · Meta+Ctrl+-/= narrower/wider |
| Meta+F | maximize column · Meta+Shift+F fullscreen · Meta+T tabbed column |
| Meta+C | center column · Meta+Ctrl+R reset heights in a stack |
| Meta+Shift+V | toggle floating · Meta+Q close window |
| Meta+O | overview of all workspaces |
| Meta+/ | shortcut list |

**On a stock Plasma, some defaults are already taken by KWin** (Meta+arrows quick tiling,
Meta+PgUp/PgDn maximize/minimize, Meta+Ctrl+←/→ switch desktop, Meta+Q activity switcher). A key
that is taken stays with its current owner, and the overview shows that action as "not set". Either
bind those actions to other keys, or let Kontinuum take its defaults:

    ./tools/clean-shortcuts.py          # shows what clashes; changes nothing
    ./tools/clean-shortcuts.py --apply  # unbinds the clashing KWin/Plasma shortcuts (backs up first)

## Touchpad
On a stock KWin, touchpad swipes with 3 and 4 fingers also switch virtual desktops, and that can't be
turned off in Settings. Kontinuum's sideways scroll still works, but a slightly vertical swipe may
nudge KWin's desktop switch. For a clean result, remove KWin's touchpad desktop swipes (a small KWin
patch; Gentoo instructions in [`gentoo/`](gentoo/)), then enable "3-finger swipe up/down switches
workspace" in Kontinuum's settings. Leave that option off on a stock KWin, or one swipe switches twice.

## Layout memory
On by default; turn it off with "Remember the layout" in Settings (nothing is then saved,
restored or reopened). The layout is saved to `~/.config/kontinuum-layout.conf`. After a reload windows are matched
exactly; after a login, by app and window title. Windows that close during logout are kept; windows
closed earlier are forgotten. About 12 seconds after login, saved apps that Plasma didn't reopen are
started (each opens fresh, without its previous tabs or documents). Entries no window claims expire
10 minutes after login. Delete the file to start fresh.

## Per-app rules
Settings → Advanced → Per-app rules, a JSON array; the first matching rule wins:

    [{"app":"org.kde.konsole","width":0.333},
     {"app":"org.kde.kcalc","float":true},
     {"app":"org.kde.dolphin","title":"^Downloads","width":0.25}]

`app` matches the window class or desktop file name, `title` is an optional regex on the window
title. Fields: `width` (0–1, when the window opens), `float` (never tile), `full` (open maximized).
No rules are built in. Find an app's class with `qdbus6 org.kde.KWin /KWin
org.kde.KWin.queryWindowInfo` and click the window.

## Troubleshooting
Enable "Debug logging" in Settings → Advanced, then `journalctl --user -f | grep kontinuum`.

## License
GPL-3.0. See [LICENSE](LICENSE). Karousel (GPL-3.0) was used as a reference.
