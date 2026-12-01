type CenterMode = "never" | "always" | "overflow";

/*
 * Single source of truth for settings. tools/gen-config.js turns this table into
 * package/contents/config/main.xml (the schema System Settings uses) and checks that
 * package/contents/ui/config.ui has exactly one kcfg_<name> widget per entry.
 * Defaults are meant to be safe on a stock Plasma install.
 */
interface CfgDef {
    name: string;
    type: "Int" | "Double" | "Bool" | "String" | "Enum";
    default: number | boolean | string;
    choices?: string[];   // Enum only; stored by name
    min?: number;
    max?: number;
}

const configDefs: CfgDef[] = [
    { name: "gap", type: "Int", default: 12, min: 0, max: 100 },
    { name: "defaultWidth", type: "Double", default: 0.5, min: 0.1, max: 1 },
    { name: "presetWidths", type: "String", default: "0.333333,0.5,0.666667" },
    { name: "center", type: "Enum", default: "overflow", choices: ["never", "always", "overflow"] },
    { name: "newColumnPlacement", type: "Enum", default: "after-focused", choices: ["after-focused", "end"] },
    { name: "animMs", type: "Int", default: 160, min: 0, max: 1000 },
    { name: "gestureWorkspaces", type: "Bool", default: false },
    { name: "swipeThreshold", type: "Double", default: 0.1, min: 0.02, max: 0.9 },
    { name: "dragDropFloating", type: "Bool", default: true },
    { name: "edgeDelayMs", type: "Int", default: 350, min: 50, max: 3000 },
    { name: "dropBand", type: "Double", default: 0.15, min: 0, max: 0.45 },
    { name: "dropBandStacked", type: "Double", default: 0.08, min: 0, max: 0.45 },
    { name: "dynamicWorkspaces", type: "Bool", default: true },
    { name: "hideOffscreen", type: "Enum", default: "auto", choices: ["auto", "always", "never"] },
    { name: "rememberLayout", type: "Bool", default: true },
    { name: "relaunchApps", type: "Bool", default: true },
    { name: "relaunchDelayMs", type: "Int", default: 12000, min: 0, max: 120000 },
    { name: "overviewRows", type: "Int", default: 4, min: 1, max: 10 },
    { name: "popupsStayOpen", type: "Bool", default: false },
    { name: "overviewSize", type: "Int", default: 90, min: 50, max: 100 },
    { name: "floatClasses", type: "String",
        default: "org.kde.plasmashell,org.kde.polkit-kde-authentication-agent-1,org.kde.krunner,pinentry-qt,org.kde.spectacle" },
    { name: "rules", type: "String", default: "" },
    { name: "debug", type: "Bool", default: false },
];

interface Cfg {
    gap: number;
    presetWidths: number[];      // column width proportions cycled by the preset-width shortcut
    defaultWidth: number;        // proportion for new columns
    center: CenterMode;
    hideOffscreen: "auto" | "always" | "never"; // minimize columns scrolled off-screen (auto = only with >1 monitor)
    animMs: number;              // scroll animation length, 0 = instant
    edgeDelayMs: number;         // drag: how long to hold at the top/bottom edge before switching workspace
    dynamicWorkspaces: boolean;  // one empty workspace at top and bottom, empty ones in between removed
    newColumnPlacement: "after-focused" | "end";
    floatClasses: string[];      // resourceClass values that always float
    dragDropFloating: boolean;   // dragging a floating window into the strip tiles it
    gestureWorkspaces: boolean;  // 3-finger up/down switches workspace (off on stock KWin, which owns that swipe)
    swipeThreshold: number;      // how far (0..1 of a full swipe) a 3-finger up/down flick must go to switch
    dropBand: number;            // drag: fraction of a column's width on each side that means "new column"
    dropBandStacked: number;     // same, for a column that already holds 2+ windows
    rememberLayout: boolean;     // save the layout and restore it after reload/login (off = nothing saved)
    overviewRows: number;        // workspaces visible at once in the overview (more scroll)
    popupsStayOpen: boolean;     // overview/shortcut list stay until closed explicitly (default: close like popups)
    overviewSize: number;        // overview size, % of the screen (below 100 leaves room to click outside)
    relaunchApps: boolean;       // after login, start apps from the saved layout that Plasma didn't restore
    relaunchDelayMs: number;
    rules: string;               // per-app rules, JSON (see rules.ts); empty = none
    debug: boolean;
}

/** Read one setting, coerced to its declared type and clamped to its range. */
function readSetting(def: CfgDef): any {
    const raw = KWin.readConfig(def.name, def.default);
    switch (def.type) {
    case "Bool":
        return raw === true || raw === "true" || raw === 1;
    case "Int":
    case "Double": {
        let n = def.type === "Int" ? parseInt(String(raw), 10) : parseFloat(String(raw));
        if (!isFinite(n)) n = def.default as number;
        if (def.min !== undefined) n = Math.max(def.min, n);
        if (def.max !== undefined) n = Math.min(def.max, n);
        return n;
    }
    case "Enum": {
        const choices = def.choices!;
        const s = String(raw);
        if (choices.includes(s)) return s;
        const i = parseInt(s, 10);  // tolerate an index, in case it was stored as one
        return isFinite(i) && i >= 0 && i < choices.length ? choices[i] : def.default;
    }
    default:
        return String(raw ?? "");
    }
}

function loadCfg(): Cfg {
    const v: { [k: string]: any } = {};
    for (const def of configDefs) v[def.name] = readSetting(def);
    const nums = (s: string) => String(s).split(",").map(x => parseFloat(x.trim())).filter(x => x > 0 && x <= 1);
    const presets = nums(v.presetWidths);
    return {
        gap: v.gap,
        presetWidths: presets.length ? presets : [1 / 3, 1 / 2, 2 / 3],
        defaultWidth: v.defaultWidth,
        center: v.center,
        hideOffscreen: v.hideOffscreen,
        animMs: v.animMs,
        edgeDelayMs: v.edgeDelayMs,
        dynamicWorkspaces: v.dynamicWorkspaces,
        newColumnPlacement: v.newColumnPlacement,
        floatClasses: String(v.floatClasses).split(",").map(s => s.trim().toLowerCase()).filter(s => s),
        dragDropFloating: v.dragDropFloating,
        gestureWorkspaces: v.gestureWorkspaces,
        swipeThreshold: v.swipeThreshold,
        dropBand: v.dropBand,
        dropBandStacked: v.dropBandStacked,
        rememberLayout: v.rememberLayout,
        overviewRows: v.overviewRows,
        popupsStayOpen: v.popupsStayOpen,
        overviewSize: v.overviewSize,
        relaunchApps: v.relaunchApps && v.rememberLayout,
        relaunchDelayMs: v.relaunchDelayMs,
        rules: v.rules,
        debug: v.debug,
    };
}
