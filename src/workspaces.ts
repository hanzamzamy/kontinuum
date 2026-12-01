/** KWin's hard limit on virtual desktops (VirtualDesktopManager::maximum() in KWin 6.7). */
const MAX_DESKTOPS = 25;

/** Dynamic, vertically stacked workspaces backed by KWin virtual desktops. */
class Workspaces {
    private readonly tidyTimer: QTimer;
    paused = false;

    constructor(private readonly cfg: Cfg, private readonly isOccupied: (d: any) => boolean) {
        // wait until KWin's slide animation is over: inserting/removing desktops mid-slide makes it jump
        this.tidyTimer = new QTimer(900, false, () => this.tidy());
    }

    index(d: any = Workspace.currentDesktop): number {
        return Workspace.desktops.indexOf(d);
    }

    /** Desktop at offset from current; creates one at the bottom when needed. */
    relative(delta: number, create: boolean): any | null {
        const ds = Workspace.desktops;
        const i = this.index() + delta;
        if (i < 0 || i >= ds.length) {
            if (!create || !this.cfg.dynamicWorkspaces || !this.canCreate()) return null;
            const before = ds.length;
            Workspace.createDesktop(i < 0 ? 0 : ds.length, "");
            if (Workspace.desktops.length === before) return null; // KWin refused
            return i < 0 ? Workspace.desktops[0] : Workspace.desktops[Workspace.desktops.length - 1];
        }
        return ds[i];
    }

    canCreate(): boolean {
        return Workspace.desktops.length < MAX_DESKTOPS;
    }

    go(delta: number): boolean {
        const d = this.relative(delta, true);
        if (!d) return false;
        Workspace.currentDesktop = d;
        return true;
    }

    scheduleTidy() {
        if (this.cfg.dynamicWorkspaces) this.tidyTimer.start();
    }

    /**
     * niri-style, both directions: always exactly one empty workspace at the top and one at
     * the bottom. Put a window on either and it becomes real, and a new empty one appears
     * beyond it. Empty workspaces in between vanish once you leave them.
     */
    tidy() {
        if (this.paused || !this.cfg.dynamicWorkspaces) return;
        const cur = Workspace.currentDesktop;
        // at KWin's limit the spare empty edge workspaces are simply not created
        if (this.isOccupied(Workspace.desktops[0]) && this.canCreate()) { if (this.cfg.debug) log("create top"); Workspace.createDesktop(0, ""); }
        const n = Workspace.desktops.length;
        if (this.isOccupied(Workspace.desktops[n - 1]) && this.canCreate()) { if (this.cfg.debug) log("create bottom"); Workspace.createDesktop(n, ""); }
        const ds: any[] = Workspace.desktops.slice();
        const first = ds[0], last = ds[ds.length - 1];
        for (const d of ds) {
            if (d === first || d === last || d === cur) continue;
            if (!this.isOccupied(d)) { if (this.cfg.debug) log("remove", this.index(d)); Workspace.removeDesktop(d); }
        }
        // You may be sitting on an empty one next to the edge one; it goes when you leave.
        // If the edge desktops are themselves redundant (two empties in a row at an end), drop the outer one.
        const now: any[] = Workspace.desktops.slice();
        if (now.length >= 3 && !this.isOccupied(now[0]) && !this.isOccupied(now[1]) && now[0] !== cur) Workspace.removeDesktop(now[0]);
        const m: any[] = Workspace.desktops.slice();
        const L = m.length;
        if (L >= 3 && !this.isOccupied(m[L - 1]) && !this.isOccupied(m[L - 2]) && m[L - 1] !== cur) Workspace.removeDesktop(m[L - 1]);
    }

    destroy() { this.tidyTimer.destroy(); }
}
