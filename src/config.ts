type CenterMode = "never" | "always" | "overflow";

interface Cfg {
    gap: number;
    presetWidths: number[];      // column width proportions cycled by Meta+R
    defaultWidth: number;        // proportion for new columns
    center: CenterMode;
    hideOffscreen: "auto" | "always" | "never"; // minimize columns scrolled off-screen (auto = only with >1 monitor)
    animMs: number;              // scroll animation length, 0 = instant
    edgeDelayMs: number;         // drag: how long to hover at the edge before flipping
    dynamicWorkspaces: boolean;  // keep exactly one empty workspace at the bottom, drop empty ones
    newColumnPlacement: "after-focused" | "end";
    floatClasses: string[];      // resourceClass values that always float
    dragDropFloating: boolean;   // dragging a floating window into the strip tiles it
    gestureWorkspaces: boolean; // 3-finger up/down switches workspace (enable after the KWin patch)
    swipeThreshold: number;      // how far (0..1 of a full swipe) a 3-finger up/down flick must go to switch
    dropBand: number;            // drag: fraction of a column's width on each side that means "new column"
    dropBandStacked: number;     // same, for a column that already holds 2+ windows
    relaunchApps: boolean;       // after login, start apps from the saved layout that Plasma didn't restore
    relaunchDelayMs: number;
    rules: string;               // per-app rules, JSON (see rules.ts); empty = built-in defaults
    debug: boolean;
}

function loadCfg(): Cfg {
    const r = (k: string, d: any) => KWin.readConfig(k, d);
    const nums = (s: string) => String(s).split(",").map(x => parseFloat(x.trim())).filter(x => x > 0 && x <= 1);
    const presets = nums(r("presetWidths", "0.333333,0.5,0.666667"));
    return {
        gap: r("gap", 12),
        presetWidths: presets.length ? presets : [1 / 3, 1 / 2, 2 / 3],
        defaultWidth: parseFloat(r("defaultWidth", "0.5")) || 0.5,
        center: r("center", "overflow"),
        hideOffscreen: r("hideOffscreen", "auto"),
        animMs: r("animMs", 160),
        edgeDelayMs: r("edgeDelayMs", 350),
        dynamicWorkspaces: r("dynamicWorkspaces", true),
        newColumnPlacement: r("newColumnPlacement", "after-focused"),
        floatClasses: String(r("floatClasses", "org.kde.plasmashell,org.kde.polkit-kde-authentication-agent-1,org.kde.krunner,pinentry-qt,org.kde.spectacle"))
            .split(",").map(s => s.trim().toLowerCase()).filter(s => s),
        dragDropFloating: r("dragDropFloating", true),
        gestureWorkspaces: r("gestureWorkspaces", false),
        swipeThreshold: parseFloat(r("swipeThreshold", "0.1")) || 0.1,
        dropBand: parseFloat(r("dropBand", "0.15")) || 0.15,
        dropBandStacked: parseFloat(r("dropBandStacked", "0.08")) || 0.08,
        relaunchApps: r("relaunchApps", true),
        relaunchDelayMs: r("relaunchDelayMs", 12000),
        rules: String(r("rules", "")),
        debug: r("debug", false),
    };
}
