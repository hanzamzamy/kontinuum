#!/bin/sh
# One-time: move a running "kstrip" install over to Kontinuum. Safe to re-run.
set -eu
cd "$(dirname "$0")/.."
cfg="${XDG_CONFIG_HOME:-$HOME/.config}"

echo "1/5 settings: [Script-kstrip] -> [Script-kontinuum]"
for key in gap presetWidths defaultWidth center hideOffscreen animMs edgeDelayMs dynamicWorkspaces \
           newColumnPlacement floatClasses dragDropFloating gestureWorkspaces swipeThreshold \
           dropBand dropBandStacked relaunchApps relaunchDelayMs rules debug; do
    v=$(kreadconfig6 --file kwinrc --group Script-kstrip --key "$key")
    [ -n "$v" ] && kwriteconfig6 --file kwinrc --group Script-kontinuum --key "$key" "$v" && echo "    $key=$v"
done
kwriteconfig6 --file kwinrc --group Plugins --key kstripEnabled --delete

echo "2/5 saved layout"
if [ -f "$cfg/kstrip-layout.conf" ] && [ ! -f "$cfg/kontinuum-layout.conf" ]; then
    sed 's/^\[kstrip\]$/[kontinuum]/' "$cfg/kstrip-layout.conf" > "$cfg/kontinuum-layout.conf"
    echo "    copied to kontinuum-layout.conf"
fi
rm -f "$cfg/kstrip-launch.conf"

echo "3/5 old helper + autostart"
pkill -x kstrip-rows || true
rm -f "$HOME/.local/bin/kstrip-rows" "$cfg/autostart/kstrip-rows.desktop"

echo "4/5 old script"
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript kstrip >/dev/null 2>&1 || true
rm -rf "$HOME/.local/share/kwin/scripts/kstrip"

echo "5/5 install Kontinuum, then drop old shortcut entries"
./tools/reload.sh
./tools/clean-shortcuts.py --apply
echo "Migration done. Old files kept: $cfg/kstrip-layout.conf (delete when happy)."
