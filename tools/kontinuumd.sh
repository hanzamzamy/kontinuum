#!/bin/sh
# Keeps KWin's desktop grid one-column (rows = desktop count) so workspaces stack vertically
# and switching slides up/down. KWin scripts can't set this themselves.
set_rows() {
    c=$(qdbus6 org.kde.KWin /VirtualDesktopManager org.kde.KWin.VirtualDesktopManager.count 2>/dev/null) || return
    r=$(qdbus6 org.kde.KWin /VirtualDesktopManager org.kde.KWin.VirtualDesktopManager.rows 2>/dev/null)
    [ "$c" = "$r" ] || qdbus6 org.kde.KWin /VirtualDesktopManager org.freedesktop.DBus.Properties.Set \
        org.kde.KWin.VirtualDesktopManager rows "$c" >/dev/null
}
set_rows

# --login (autostart only): for the first 3 minutes, start apps kontinuum asks for. kontinuum writes
# "<epoch-ms> app.id app.id ..." to kontinuum-launch.conf ~12s after login for saved windows that
# Plasma's session restore didn't bring back. A script reload never triggers this: the helper
# started by reload.sh has no --login.
if [ "${1:-}" = "--login" ]; then
    (
        req="${XDG_CONFIG_HOME:-$HOME/.config}/kontinuum-launch.conf"
        start_ms=$(($(date +%s) * 1000))
        i=0
        while [ $i -lt 90 ]; do
            line=$(grep '^request=' "$req" 2>/dev/null | head -n1 | cut -d= -f2-)
            at=${line%% *}
            case "$at" in ''|*[!0-9]*) at=0 ;; esac
            if [ "$at" -gt "$start_ms" ]; then
                for app in ${line#* }; do
                    case "$app" in *[!A-Za-z0-9._-]*|'') continue ;; esac
                    kstart --application "$app" >/dev/null 2>&1 || gtk-launch "$app" >/dev/null 2>&1 &
                    sleep 0.3
                done
                break
            fi
            sleep 2
            i=$((i + 1))
        done
    ) &
fi
dbus-monitor --session "type='signal',path='/VirtualDesktopManager',interface='org.kde.KWin.VirtualDesktopManager'" 2>/dev/null |
while read -r line; do
    case "$line" in *countChanged*|*rowsChanged*) set_rows ;; esac
done
