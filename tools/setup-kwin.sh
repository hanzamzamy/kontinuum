#!/bin/sh
# One-time KWin tweaks for kontinuum. Backs up kwinrc first.
set -e
cp ~/.config/kwinrc ~/.config/kwinrc.bak-kontinuum-$(date +%s)
k() { kwriteconfig6 --file kwinrc "$@"; }
k --group Plugins --key karouselEnabled false            # two tilers would fight
k --group Desktops --key Rows 20                         # desktops stack vertically -> slide animation goes up/down
k --group Windows --key ElectricBorderMaximize false     # dragging to the top edge must not maximize
k --group Windows --key ElectricBorderTiling false        # ...or quick-tile
k --group Windows --key ElectricBorderCornerRatio 0
qdbus6 org.kde.KWin /KWin reconfigure
echo "done. Now clear conflicting KWin shortcuts (see README)."
