class Win {
    col: Column | null = null;
    weight = 1;          // share of column height
    hiddenByUs = false;  // minimized because scrolled off-screen
    placing = false;     // we are setting geometry right now
    savedPos = 0;        // saved stack position, used while restoring
    constructor(public readonly k: any) {} // k === null: drag ghost placeholder
}

class Column {
    wins: Win[] = [];
    focus: Win | null = null;
    full = false;        // "maximized" = full working width, still inside the strip
    tabbed = false;      // show one window at a time (all share the full column height)
    key = Math.random().toString(36).slice(2, 10); // stable id, persisted with the layout
    restoreOrder: number | null = null;           // saved position, used while restoring
    constructor(public prop: number) {}

    add(w: Win, index = this.wins.length) {
        w.col = this;
        this.wins.splice(index, 0, w);
        if (!this.focus) this.focus = w;
    }

    remove(w: Win) {
        const i = this.wins.indexOf(w);
        if (i < 0) return;
        this.wins.splice(i, 1);
        w.col = null;
        if (this.focus === w) this.focus = this.wins[Math.min(i, this.wins.length - 1)] ?? null;
    }
}

/** One horizontal, infinitely scrolling row of columns: one per (workspace, monitor). */
class Strip {
    cols: Column[] = [];
    focus: Column | null = null;
    scroll = 0;       // current (animated) offset
    target = 0;       // where scroll is heading
    private animFrom = 0;
    private animStart = 0;

    constructor(public readonly desktop: any, public readonly output: any, private readonly cfg: Cfg) {}

    area(): Rect {
        return Workspace.clientArea(Area.Maximize, this.output, this.desktop);
    }

    colWidth(c: Column, a = this.area()) {
        const g = this.cfg.gap;
        if (c.full) return a.width - 2 * g;
        return Math.max(50, Math.round(c.prop * (a.width - g) - g));
    }

    /** x of each column in content coordinates (0 = first column's left gap). */
    colXs(a = this.area()) {
        const xs: number[] = [];
        let x = 0;
        for (const c of this.cols) {
            xs.push(x);
            x += this.colWidth(c, a) + this.cfg.gap;
        }
        return xs;
    }

    totalWidth(a = this.area()) {
        let t = this.cfg.gap;
        for (const c of this.cols) t += this.colWidth(c, a) + this.cfg.gap;
        return t;
    }

    insertColumn(c: Column, index: number) {
        index = Math.max(0, Math.min(index, this.cols.length));
        this.cols.splice(index, 0, c);
    }

    removeColumn(c: Column) {
        const i = this.cols.indexOf(c);
        if (i < 0) return;
        this.cols.splice(i, 1);
        if (this.focus === c) this.focus = this.cols[Math.min(i, this.cols.length - 1)] ?? null;
    }

    /** Remove a window; drops its column if it becomes empty. */
    detach(w: Win) {
        const c = w.col;
        if (!c) return;
        c.remove(w);
        if (c.wins.length === 0) this.removeColumn(c);
    }

    indexOf(c: Column | null) { return c ? this.cols.indexOf(c) : -1; }

    /** Compute scroll target so the focused column is visible. */
    ensureVisible(c: Column | null = this.focus, mode: CenterMode = this.cfg.center) {
        if (!c) return;
        const a = this.area();
        const g = this.cfg.gap;
        const total = this.totalWidth(a);
        if (total <= a.width) { this.setTarget(0); return; }
        const i = this.indexOf(c);
        if (i < 0) return;
        const x = this.colXs(a)[i];
        const w = this.colWidth(c, a) + 2 * g;
        const view = a.width;
        const center = x + w / 2 - view / 2;
        let t = this.target;
        if (mode === "always" || w >= view) {
            t = center;
        } else {
            const visible = x >= this.target && x + w <= this.target + view;
            if (!visible) {
                const offscreen = x + w <= this.target || x >= this.target + view;
                if (mode === "overflow" && offscreen) t = center;
                else if (x < this.target) t = x;
                else t = x + w - view;
            }
        }
        this.setTarget(t);
    }

    /** Scroll can't go past the first or last column. */
    clampScroll(t: number, a = this.area()) {
        const max = Math.max(0, this.totalWidth(a) - a.width);
        return Math.round(Math.max(0, Math.min(max, t)));
    }

    private animMs = 0;

    setTarget(t: number, ms = this.cfg.animMs) {
        this.target = this.clampScroll(t);
        this.animFrom = this.scroll;
        this.animStart = Date.now();
        this.animMs = ms;
        if (this.cfg.animMs <= 0) this.scroll = this.target;
    }

    /** Advance animation; returns true while still animating. */
    /** While a swipe is in progress: where the fingers say the row should be (null = not following). */
    follow: number | null = null;

    step(): boolean {
        if (this.follow !== null) {
            // ease toward the finger position every frame: smooths uneven touchpad events
            const d = this.follow - this.scroll;
            this.scroll = Math.abs(d) < 0.5 ? this.follow : this.scroll + d * 0.5;
            this.target = this.follow;
            return true;
        }
        if (this.scroll === this.target) return false;
        const p = Math.min(1, (Date.now() - this.animStart) / Math.max(1, this.animMs));
        const e = 1 - Math.pow(1 - p, 3);
        this.scroll = p >= 1 ? this.target : this.animFrom + (this.target - this.animFrom) * e;
        return this.scroll !== this.target;
    }

    /** Geometry of every window, keyed by Win. */
    geometry(): Map<Win, Rect> {
        const a = this.area();
        const g = this.cfg.gap;
        const out = new Map<Win, Rect>();
        const xs = this.colXs(a);
        this.cols.forEach((c, i) => {
            const w = this.colWidth(c, a);
            const x = a.x + g + xs[i] - Math.round(this.scroll);
            const n = c.wins.length;
            if (c.tabbed) {
                // every tab gets the whole column; the focused one is raised on top
                for (const win of c.wins) out.set(win, { x: Math.round(x), y: a.y + g, width: w, height: a.height - 2 * g });
                return;
            }
            const avail = a.height - 2 * g - (n - 1) * g;
            const sum = c.wins.reduce((s, win) => s + win.weight, 0);
            let y = a.y + g;
            c.wins.forEach((win, j) => {
                const h = j === n - 1 ? a.y + a.height - g - y : Math.round(avail * win.weight / sum);
                out.set(win, { x: Math.round(x), y: Math.round(y), width: w, height: h });
                y += h + g;
            });
        });
        return out;
    }

    /**
     * Where would a window dropped at screen point p go? Hit-tests the layout as it is
     * displayed (with the drag ghost in it); returns "keep" when hovering the ghost itself.
     * Indices are expressed as if the ghost were not there.
     */
    dropTarget(p: { x: number, y: number }, ghost: Win | null): Drop | "keep" {
        const a = this.area();
        const g = this.cfg.gap;
        const cx = p.x - a.x - g + this.scroll;
        const xs = this.colXs(a);
        const geo = this.geometry();
        let real = 0;
        for (let i = 0; i < this.cols.length; i++) {
            const c = this.cols[i];
            const w = this.colWidth(c, a);
            const ghostCol = ghost !== null && c.wins.length === 1 && c.wins[0] === ghost;
            if (cx < xs[i] - g / 2) return { kind: "column", index: real };
            if (cx >= xs[i] + w + g / 2) { if (!ghostCol) real++; continue; }
            if (ghostCol) return "keep";
            const f = (cx - xs[i]) / w;
            // Side bands mean "new column next to this one". Keep them narrow so the middle
            // (stack / reorder) is easy to hit; narrower still on a column that is already a
            // stack, where reordering is the likely intent.
            const others = c.wins.filter(x => x !== ghost).length;
            const band = others >= 2 ? this.cfg.dropBandStacked : this.cfg.dropBand;
            if (f < band) return { kind: "column", index: real };
            if (f > 1 - band) return { kind: "column", index: real + 1 };
            if (ghost && ghost.col === c) {
                const r = geo.get(ghost)!;
                if (p.y >= r.y && p.y < r.y + r.height) return "keep";
            }
            const ws = c.wins.filter(x => x !== ghost);
            let slot = ws.length;
            for (let j = 0; j < ws.length; j++) {
                const r = geo.get(ws[j])!;
                if (p.y < r.y + r.height / 2) { slot = j; break; }
            }
            return { kind: "stack", col: c, index: slot };
        }
        return { kind: "column", index: real };
    }
}

type Drop =
    | { kind: "column", index: number }
    | { kind: "stack", col: Column, index: number };

/** Human-friendly fraction: ½, ⅓, ⅔, ¼, ¾, full, else percent. */
function frac(x: number): string {
    const named: [number, string][] = [[1, "full"], [1 / 2, "½"], [1 / 3, "⅓"], [2 / 3, "⅔"], [1 / 4, "¼"], [3 / 4, "¾"], [1 / 5, "⅕"]];
    for (const [v, s] of named) if (Math.abs(x - v) < 0.025) return s;
    return Math.round(x * 100) + "%";
}
