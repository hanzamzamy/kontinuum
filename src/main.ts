let manager: Manager | null = null;
const shortcuts: any[] = [];
let hintRef: any = null;
let cheatRef: any = null;
let overviewRef: any = null;
let settingsFile: any = null;
let settingsSig = "";
let settingsTimer: QTimer | null = null;
let reconfigureCall: any = null;
let shortcutFile: any = null;

// ───────────────────────── engine ─────────────────────────

function startEngine() {
    const cfg = loadCfg();
    manager = new Manager(cfg, hintRef);
    const actions = manager.actions();
    actions["show-overview"] = ["Show overview (all workspaces; click to go, drag to move)", "Meta+O", () => toggleOverview()];
    actions["show-shortcuts"] = ["Show shortcut overview", "Meta+/", () => toggleCheatSheet()];
    for (const [name, [desc, seq, fn]] of Object.entries(actions)) {
        const h = Qt.createQmlObject(
            `import QtQuick 6.0; import org.kde.kwin 3.0; ShortcutHandler { name: "kontinuum-${name}"; text: "Kontinuum: ${desc}"; sequence: "${seq}" }`,
            qmlBase);
        h.activated.connect(guard(fn));
        shortcuts.push(h);
    }
}

function stopEngine() {
    overviewRef?.hide();
    for (const h of shortcuts) h.destroy();
    shortcuts.length = 0;
    manager?.destroy();
    manager = null;
}

function init(hint: any, cheat: any, overview: any) {
    hintRef = hint;
    cheatRef = cheat;
    overviewRef = overview;
    // Popups close when anything else becomes active (a click on another window or the desktop,
    // Alt+Tab, ...). Works even if a popup never got keyboard focus.
    Workspace.windowActivated.connect(guard((k: any) => {
        if (!k || k.internal) return;
        if (manager && manager.cfgPopupsStayOpen()) return;
        if (overviewRef?.shown) overviewRef.hide();
        if (cheatRef?.shown) cheatRef.hide();
    }));
    startEngine();
    startSettingsWatch();
    log("started");
}

function shutdown() {
    settingsTimer?.destroy();
    settingsTimer = null;
    stopEngine();
}

function swipeProgress(dir: string, p: number) { manager?.swipeProgress(dir, p); }
function swipeEnd(dir: string, activated: boolean) { manager?.swipeEnd(dir, activated); }

// ───────────────────────── live settings ─────────────────────────
// KWin never tells a script that its settings changed (its config dialog's reload() is a TODO),
// and readConfig() returns KWin's cached copy. So: watch the [Script-kontinuum] group in kwinrc;
// on a change ask KWin to reparse its config (reconfigure), then restart the engine. The layout
// survives: it is saved on stop and restored by window id on start.


function settingsSignature(): string {
    settingsFile.sync();
    return configDefs.map(d => JSON.stringify(settingsFile.value(d.name, null))).join("|");
}

function startSettingsWatch() {
    try {
        settingsFile = Qt.createQmlObject(
            `import QtCore
Settings {
    location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kwinrc"
    category: "Script-kontinuum"
}`, qmlBase);
        reconfigureCall = Qt.createQmlObject(
            `import QtQuick 6.0; import org.kde.kwin 3.0
DBusCall { service: "org.kde.KWin"; path: "/KWin"; dbusInterface: "org.kde.KWin"; method: "reconfigure" }`, qmlBase);
    } catch (e: any) {
        log("settings changes need a reload (watch unavailable):", e);
        return;
    }
    const restart = guard(() => { stopEngine(); startEngine(); log("settings applied"); });
    reconfigureCall.finished.connect(restart);
    reconfigureCall.failed.connect(restart);
    settingsSig = settingsSignature();
    settingsTimer = new QTimer(1500, true, () => {
        const sig = settingsSignature();
        if (sig === settingsSig) return;
        settingsSig = sig;
        reconfigureCall.call();
    });
    settingsTimer.start();
}

// ───────────────────────── shortcut overview ─────────────────────────
// Shows the keys bound right now, read from kglobalaccel's file each time the overlay opens:
// whatever anyone rebinds in System Settings is what appears here.


// first matching section wins
const sections: [string, RegExp][] = [
    ["Focus", /^focus-/],
    ["Workspaces", /workspace/],
    ["Move", /^move-/],
    ["Columns", /^(consume|switch-preset|maximize-column|center|column-width|reset-window|toggle-column)/],
    ["Window", /^(fullscreen|toggle-floating|close)/],
    ["Overview & help", /^show-/],
];

// KWin's own shortcuts that matter alongside Kontinuum, shown with their current keys.
const kwinBuiltins: [string, string][] = [
    ["Overview", "Overview"],
    ["Walk Through Windows", "Switch windows"],
    ["Window Close", "Close window"],
    ["Window Operations Menu", "Window menu"],
    ["Show Desktop", "Show desktop"],
    ["Kill Window", "Kill a window"],
];

interface CheatRow { kind: string, label: string, keys: string, dim: boolean }

function boundKeys(group: string, action: string): string[] {
    if (!shortcutFile) return [];
    shortcutFile.category = group;
    const v = shortcutFile.value(action, null);
    if (v === null || v === undefined) return [];
    const active = Array.isArray(v) ? String(v[0] ?? "") : String(v).split(",")[0];
    return active.split("\t").map(s => s.trim()).filter(s => s && s !== "none");
}

function pretty(keys: string[]): string {
    return keys.map(k => k.replace(/PgDown/g, "PgDn").replace(/\+/g, " + ")).join("   or   ");
}

function buildCheatRows(): CheatRow[] {
    if (!shortcutFile) {
        try {
            shortcutFile = Qt.createQmlObject(
                `import QtCore
Settings { location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kglobalshortcutsrc" }`, qmlBase);
        } catch (e: any) {
            log("shortcut overview: can't read shortcuts:", e);
        }
    }
    shortcutFile?.sync();
    const rows: CheatRow[] = [];
    const acts = manager ? manager.actions() : {};
    acts["show-overview"] = ["Overview of all workspaces", "Meta+O", () => {}];
    acts["show-shortcuts"] = ["This shortcut list", "Meta+/", () => {}];
    const names = Object.keys(acts);
    const sectionOf = (n: string) => sections.find(([, re]) => re.test(n))?.[0] ?? "Other";
    for (const title of [...sections.map(s => s[0]), "Other"]) {
        const mine = names.filter(n => sectionOf(n) === title);
        if (mine.length === 0) continue;
        rows.push({ kind: "section", label: title, keys: "", dim: false });
        for (const n of mine) {
            const keys = boundKeys("kwin", "kontinuum-" + n);
            rows.push({
                kind: "row", label: acts[n][0],
                keys: keys.length ? pretty(keys) : `not set  (default: ${pretty([acts[n][1]])})`,
                dim: keys.length === 0,
            });
        }
    }
    const builtin = kwinBuiltins.map(([id, label]) => ({ label, keys: boundKeys("kwin", id) })).filter(b => b.keys.length);
    if (builtin.length) {
        rows.push({ kind: "section", label: "KWin", keys: "", dim: false });
        for (const b of builtin) rows.push({ kind: "row", label: b.label, keys: pretty(b.keys), dim: false });
    }
    return rows;
}

function toggleCheatSheet() {
    if (!cheatRef) return;
    if (cheatRef.shown) { cheatRef.hide(); return; }
    const s = Workspace.activeScreen;
    cheatRef.show(buildCheatRows(), s ? s.geometry : { x: 0, y: 0, width: 1280, height: 800 },
        !!manager && manager.cfgPopupsStayOpen());
    focusPopup("kontinuum-shortcuts");
}

// ───────────────────────── overview ─────────────────────────

const overviewApi = {
    model: () => manager ? manager.overviewModel() : { rows: [], areaHeight: 1, maxRows: 4 },
    version: () => manager ? manager.layoutVersion : 0,
    activate: (id: string) => { overviewRef.hide(); guard(() => manager?.overviewActivate(id))(); },
    gotoRow: (row: number) => {
        overviewRef.hide();
        const d = Workspace.desktops[row];
        if (d) Workspace.currentDesktop = d;
    },
    preview: (id: string, row: number, lx: number, ly: number) => {
        try { return manager ? manager.overviewPreview(id, row, lx, ly) : null; } catch (e: any) { log("overview preview:", e); return null; }
    },
    drop: (id: string, row: number, lx: number, ly: number) => guard(() => { manager?.overviewDrop(id, row, lx, ly); })(),
    close: () => overviewRef.hide(),
    stayOpen: () => !!manager && manager.cfgPopupsStayOpen(),
    closed: () => { if (overviewRef) overviewRef.shown = false; },
};

function toggleOverview() {
    if (!overviewRef) return;
    if (overviewRef.shown) { overviewRef.hide(); return; }
    cheatRef?.hide();
    const s = Workspace.activeScreen;
    const g = s ? s.geometry : { x: 0, y: 0, width: 1280, height: 800 };
    // below 100% the overview leaves a margin, so clicking outside it is possible
    const f = (manager ? manager.cfgOverviewSize() : 90) / 100;
    const w = Math.round(g.width * f), h = Math.round(g.height * f);
    overviewRef.show({ x: g.x + Math.round((g.width - w) / 2), y: g.y + Math.round((g.height - h) / 2), width: w, height: h }, overviewApi);
    focusPopup("kontinuum-overview");
}

/**
 * Give a popup keyboard focus. QWindow.requestActivate() does nothing for KWin's internal
 * windows, so find the popup in KWin's window list and activate it like any other window.
 * The window may appear a moment after show(), so retry briefly.
 */
function focusPopup(title: string) {
    let tries = 0;
    const attempt = () => {
        const k = (Workspace.windows as any[]).find(w => w.internal && w.caption === title);
        if (k) { Workspace.activeWindow = k; return; }
        if (++tries < 8) Qt.callLater(() => new QTimer(40, false, attempt).start());
    };
    attempt();
}
