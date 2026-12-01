/*
 * Layout persistence: remembers which workspace, column, stack position and width each tiled
 * window had, so a script reload or a logout/login puts windows back where they were.
 *
 * Matching: KWin's internalId survives a script reload (exact match). After a relogin ids are
 * new, so we fall back to window class + caption, then class alone.
 *
 * Logout safety: during logout apps close one by one, and saving after each close would wipe
 * the layout. So closed windows are kept in the saved state as long as they closed within
 * `burstMs` of the latest save: the whole logout burst survives, while a window you closed
 * deliberately earlier is dropped at the next save.
 */

interface SavedWin { id: string, cls: string, cap: string, weight: number, pos: number, app?: string }
interface SavedCol {
    key: string, desk: string, deskIdx: number, out: string,
    order: number, prop: number, full: boolean, focused: boolean, wins: SavedWin[], tabbed?: boolean,
}
interface ClosedCol extends SavedCol { closedAt: number }

class Store {
    private settings: any = null;
    private pending: SavedCol[] = [];     // loaded from disk, not yet matched to a window
    private closed: ClosedCol[] = [];     // closed this session (kept only if part of a closing burst)
    private readonly startedAt = Date.now();
    private static readonly pendingTtlMs = 10 * 60 * 1000;
    private static readonly burstMs = 20 * 1000;

    constructor(private readonly debug: boolean, enabled: boolean) {
        if (!enabled) {
            if (this.debug) log("store: layout memory is off");
            return;
        }
        try {
            this.settings = Qt.createQmlObject(
                `import QtCore
Settings {
    location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kontinuum-layout.conf"
    category: "kontinuum"
    property string layout: ""
}`, qmlBase);
            const raw = String(this.settings.layout || "");
            if (raw) {
                const data = JSON.parse(raw);
                if (data && data.v === 1 && Array.isArray(data.cols)) this.pending = data.cols;
            }
            if (this.debug) log("store: loaded", this.pending.length, "columns");
        } catch (e: any) {
            this.settings = null;
            log("store: persistence disabled:", e);
        }
    }

    get enabled() { return this.settings !== null; }

    /** Desktop-file ids of saved windows no app has reopened yet (one entry per window). */
    missingApps(): string[] {
        const apps: string[] = [];
        for (const col of this.pending) for (const w of col.wins) {
            const app = w.app || w.cls;
            if (app && /^[A-Za-z0-9._-]+$/.test(app)) apps.push(app);
        }
        return apps;
    }

    /**
     * Ask the login helper (tools/kontinuumd.sh --login) to start these apps. A KWin script
     * can't launch programs itself; the helper polls this file for a short while after login.
     */
    requestLaunch(apps: string[]) {
        try {
            const req = Qt.createQmlObject(
                `import QtCore
Settings {
    location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kontinuum-launch.conf"
    category: "kontinuum"
    property string request: ""
}`, qmlBase);
            req.request = Date.now() + " " + apps.join(" ");
            req.sync();
            req.destroy();
        } catch (e: any) {
            log("store: launch request failed:", e);
        }
    }

    /** Where did this window live before? Consumes the match so it's used once. */
    claim(k: any): { col: SavedCol, win: SavedWin } | null {
        if (!this.enabled) return null;
        if (Date.now() - this.startedAt > Store.pendingTtlMs) this.pending = [];
        if (this.pending.length === 0) return null;
        const id = String(k.internalId);
        const cls = String(k.resourceClass || "");
        const cap = String(k.caption || "");
        const find = (pred: (w: SavedWin) => boolean) => {
            for (const col of this.pending) {
                const win = col.wins.find(pred);
                if (win) return { col, win };
            }
            return null;
        };
        const hit = find(w => w.id === id)
            ?? (cls ? find(w => w.cls === cls && w.cap === cap) : null)
            ?? (cls ? find(w => w.cls === cls) : null);
        if (!hit) return null;
        hit.col.wins.splice(hit.col.wins.indexOf(hit.win), 1);
        if (hit.col.wins.length === 0) this.pending.splice(this.pending.indexOf(hit.col), 1);
        if (this.debug) log("store: restore", cls, "→ desktop", hit.col.deskIdx + 1, "column", hit.col.order);
        return hit;
    }

    noteClosed(col: SavedCol) {
        if (!this.enabled) return;
        this.closed.push({ ...col, closedAt: Date.now() });
    }

    save(live: SavedCol[]) {
        if (!this.enabled) return;
        const now = Date.now();
        this.closed = this.closed.filter(c => now - c.closedAt <= Store.burstMs);
        if (now - this.startedAt > Store.pendingTtlMs) this.pending = [];
        const cols: SavedCol[] = [...live, ...this.pending, ...this.closed.map(c => {
            const { closedAt, ...rest } = c;
            void closedAt;
            return rest;
        })];
        try {
            this.settings.layout = JSON.stringify({ v: 1, savedAt: now, cols });
            this.settings.sync();
        } catch (e: any) {
            log("store: save failed:", e);
        }
    }
}
