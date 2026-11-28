# KWin patch: give touchpad desktop swipes to kontinuum

KWin 6.7.6 hard-codes touchpad swipes that switch virtual desktops (3 fingers left/right/up/down,
4 fingers left/right; `src/virtualdesktops.cpp`). No setting turns them off, and they run together
with kontinuum's 3-finger scroll, so a sideways swipe half-slides toward another workspace.

This patch removes only the touchpad ones. kontinuum then does 3-finger sideways scroll and 3-finger
up/down workspace switching itself, with an axis lock. Touchscreen swipes, keyboard shortcuts and
Meta+Alt+wheel are unchanged.

Install as root, rebuild KWin, then log out and in:

    mkdir -p /etc/portage/patches/kde-plasma/kwin
    cp kwin-no-touchpad-desktop-swipe.patch /etc/portage/patches/kde-plasma/kwin/
    emerge -1 kde-plasma/kwin

Portage re-applies it on every KWin rebuild. If a KWin update changes that file, emerge fails at
the patch step; the patch then needs refreshing.
