#!/bin/sh
# Build, install and (re)load kontinuum. Prints every step; stops at the first failure.
set -eux
cd "$(dirname "$0")/.."
tsc -p src
node tools/gen-config.js
# Refuse to install a build KWin's JS engine can't parse (it would silently kill kontinuum).
chk=$(mktemp -d)
cp package/contents/code/main.js "$chk/main.js"
printf 'import QtQuick 6.0\nimport "main.js" as K\nItem { Component.onCompleted: { console.log("PARSE_OK", typeof K.init); Qt.quit() } }\n' > "$chk/t.qml"
QT_QPA_PLATFORM=offscreen timeout 10 /usr/lib64/qt6/bin/qml "$chk/t.qml" 2>&1 | tee "$chk/out" | grep -q "PARSE_OK function" \
    || { cat "$chk/out"; echo "ABORT: main.js does not parse in Qt's JS engine; nothing installed"; rm -rf "$chk"; exit 1; }
rm -rf "$chk"
dest="$HOME/.local/share/kwin/scripts/kontinuum"
# keep the files Qt already knows about; only replace their contents
mkdir -p "$dest"
rm -rf "$dest"/contents/v*
cp -r package/. "$dest/"
# Qt caches each directory's file list the first time it looks, so a file added later to a
# known directory "doesn't exist" (reported as "File name case mismatch"). Each build therefore
# goes into a brand-new directory. ui/Main.qml existed at login and is re-read on every load
# by the stub, so it just points at the newest build.
v=$(date +%s)
mkdir "$dest/contents/v$v"
mv "$dest/contents/code/main.js" "$dest/contents/v$v/main.js"
sed "s#../code/@MAINJS@#main.js#" package/contents/ui/kontinuum.qml.in > "$dest/contents/v$v/kontinuum.qml"
rm "$dest/contents/ui/kontinuum.qml.in"
printf 'import QtQuick 6.0\nItem { Loader { source: "../v%s/kontinuum.qml" } }\n' "$v" > "$dest/contents/ui/Main.qml"
grep -c clampScroll "$dest/contents/v$v/main.js"

install -m755 tools/kontinuumd.sh "$HOME/.local/bin/kontinuumd"
printf '[Desktop Entry]\nType=Application\nName=Kontinuum helper\nExec=%s/.local/bin/kontinuumd --login\nX-KDE-autostart-phase=2\nNoDisplay=true\n' "$HOME" > "$HOME/.config/autostart/kontinuumd.desktop"
pkill -x kontinuumd || true
setsid -f "$HOME/.local/bin/kontinuumd" >/dev/null 2>&1 < /dev/null

kwriteconfig6 --file kwinrc --group Plugins --key kontinuumEnabled true
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript kontinuum || true
qdbus6 org.kde.KWin /KWin reconfigure
sleep 1
pgrep -ax kontinuumd
qdbus6 org.kde.KWin /VirtualDesktopManager org.kde.KWin.VirtualDesktopManager.rows
echo "OK: kontinuum reloaded"
