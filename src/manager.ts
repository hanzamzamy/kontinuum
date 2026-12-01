class Manager {
    private readonly wins = new Map<any, Win>();
    private readonly conns = new Map<any, Conns>();
    private readonly strips = new Map<string, Strip>();
    private readonly userMinimized = new Set<Win>();
    private readonly global = new Conns();
    private readonly ws: Workspaces;
    private readonly ticker: QTimer;
    private readonly animating = new Set<Strip>();
    private selfDesktopChange = 0;

    // drag state
    private drag: { win: Win, wasTiled: boolean } | null = null;
    private readonly edgeTimer: QTimer;
    private edgeDir = 0;
    private edgeX = 0;
    private readonly dragPoll: QTimer;
    private lastDragPos = { x: -1, y: -1 };
    private trail: { x: number, y: number }[] = [];

    // gesture state
    private gesture: { strip: Strip, start: number } | null = null;

    private readonly store: Store;
    private readonly rules: Rules;
    private readonly saveTimer: QTimer;
    private readonly launchTimer: QTimer;

    constructor(private readonly cfg: Cfg, private readonly hint: any) {
        this.store = new Store(cfg.debug, cfg.rememberLayout);
        this.rules = new Rules(cfg.rules);
        this.saveTimer = new QTimer(1500, false, () => this.save());
        // After login, give Plasma's own session restore time, then ask the helper to start
        // apps whose saved windows still haven't appeared (Plasma doesn't restore most Wayland apps).
        this.launchTimer = new QTimer(cfg.relaunchDelayMs, false, () => {
            if (!cfg.relaunchApps) return;
            const apps = this.store.missingApps();
            if (apps.length === 0) return;
            log("relaunch request:", apps.join(" "));
            this.store.requestLaunch(apps);
        });
        this.launchTimer.start();
        this.ws = new Workspaces(cfg, d => this.isOccupied(d));
        // tick twice per display frame so every vsync sees a fresh position (a 16ms timer drifts
        // against 60Hz and drops/duplicates frames, which reads as judder)
        const hz = (Workspace.activeScreen?.refreshRate ?? 60000) / 1000;
        this.ticker = new QTimer(Math.max(4, Math.floor(1000 / hz / 2)), true, () => this.tick());
        this.edgeTimer = new QTimer(cfg.edgeDelayMs, false, () => this.edgeFlip());
        // While dragging, poll the cursor: KWin may stop moving the window (e.g. against a panel)
        // while the cursor keeps going, and then no geometry-changed signal tells us where it is.
        this.dragPoll = new QTimer(30, true, () => {
            const p = Workspace.cursorPos;
            if (!this.drag) return;
            if (this.dragAutoScroll(p) || p.x !== this.lastDragPos.x || p.y !== this.lastDragPos.y) this.updateDrag();
        });

        const W = Workspace;
        this.global.on(W.windowAdded, (k: any) => { this.add(k); this.ws.scheduleTidy(); });
        this.global.on(W.windowRemoved, (k: any) => { this.remove(k); this.ws.scheduleTidy(); });
        this.global.on(W.windowActivated, (k: any) => {
            if (this.cfg.debug) log("activated", k?.caption, "on", k ? k.desktops.map((d: any) => this.ws.index(d) + 1) : "-", "current", this.ws.index() + 1);
            this.onActivated(k);
        });
        this.global.on(W.currentDesktopChanged, () => {
            if (this.cfg.debug) log("desktop ->", this.ws.index() + 1, "/", Workspace.desktops.length, "active:", Workspace.activeWindow?.caption); this.relayoutAll(); this.focusCurrentWorkspace(); this.ws.scheduleTidy(); });
        this.global.on(W.desktopsChanged, () => this.onDesktopsChanged());
        this.global.on(W.screensChanged, () => this.relayoutAll());
        this.global.on(W.virtualScreenSizeChanged, () => this.relayoutAll());

        for (const k of W.windows) this.add(k);
        if (W.activeWindow) this.onActivated(W.activeWindow);
        this.relayoutAll();
        this.ws.scheduleTidy();
    }

    // ───────────────────────── strips ─────────────────────────

    private strip(desktop: any, output: any): Strip {
        const key = desktop.id + "|" + output.name;
        let s = this.strips.get(key);
        if (!s) {
            s = new Strip(desktop, output, this.cfg);
            this.strips.set(key, s);
        }
        return s;
    }

    private currentStrip(output: any = Workspace.activeScreen): Strip {
        return this.strip(Workspace.currentDesktop, output);
    }

    private stripOf(w: Win): Strip | null {
        if (!w.col) return null;
        for (const s of this.strips.values()) if (s.cols.includes(w.col)) return s;
        return null;
    }

    private onDesktopsChanged() {
        this.layoutVersion++;
        const alive = new Set<string>(Workspace.desktops.map((d: any) => d.id));
        for (const [key, s] of this.strips) {
            if (alive.has(s.desktop.id)) continue;
            // desktop vanished: move whatever it still held onto the current one
            const target = this.currentStrip(s.output);
            for (const c of s.cols) target.insertColumn(c, target.cols.length);
            this.strips.delete(key);
            this.animating.delete(s);
        }
        this.relayoutAll();
    }

    // ───────────────────────── windows ─────────────────────────

    private tileable(k: any): boolean {
        return k.normalWindow && !k.transient && !k.popupWindow && !k.dock && !k.specialWindow &&
            !k.internal && !k.skipTaskbar && k.moveable && k.resizeable && k.managed &&
            !this.cfg.floatClasses.includes(String(k.resourceClass).toLowerCase()) &&
            this.rules.match(k)?.float !== true &&
            k.desktops.length === 1;
    }

    private add(k: any) {
        if (this.wins.has(k) || k.internal || k.deleted) return;
        const w = new Win(k);
        this.wins.set(k, w);
        this.connect(w);
        if (this.tileable(k) && !k.minimized) {
            const saved = this.store.claim(k);
            if (saved && this.tileRestored(w, saved.col, saved.win)) return;
            this.tile(w, k.desktops[0], k.output, null, true);
        }
    }

    /** Put a window back where the saved layout had it. */
    private tileRestored(w: Win, sc: SavedCol, sw: SavedWin): boolean {
        let desk = Workspace.desktops.find((d: any) => d.id === sc.desk) ?? null;
        if (!desk) {
            if (sc.deskIdx < 0 || sc.deskIdx > 12) return false;
            while (Workspace.desktops.length <= sc.deskIdx) Workspace.createDesktop(Workspace.desktops.length, "");
            desk = Workspace.desktops[sc.deskIdx];
        }
        const out = Workspace.screens.find((o: any) => o.name === sc.out) ?? w.k.output;
        if (w.k.desktops.length !== 1 || w.k.desktops[0] !== desk) {
            this.selfDesktopChange++;
            try { w.k.desktops = [desk]; } finally { this.selfDesktopChange--; }
        }
        const s = this.strip(desk, out);
        if (w.k.tile) w.k.tile = null;
        if (w.k.maximizeMode) this.unmaximize(w);
        w.weight = sw.weight > 0 ? sw.weight : 1;
        w.savedPos = sw.pos;
        let c = s.cols.find(x => x.key === sc.key);
        if (c) {
            c.add(w, c.wins.filter(x => x.savedPos < sw.pos).length);
        } else {
            c = new Column(sc.prop > 0 ? sc.prop : this.cfg.defaultWidth);
            c.key = sc.key;
            c.full = !!sc.full;
            c.tabbed = !!sc.tabbed;
            c.restoreOrder = sc.order;
            c.add(w);
            let idx = s.cols.findIndex(x => x.restoreOrder !== null && x.restoreOrder > sc.order);
            if (idx < 0) idx = s.cols.length;
            s.insertColumn(c, idx);
        }
        if (sc.focused || !s.focus) s.focus = c;
        s.ensureVisible();
        this.relayout(s);
        return true;
    }

    private snapshotCol(s: Strip, c: Column, order: number): SavedCol {
        return {
            key: c.key, desk: s.desktop.id, deskIdx: this.ws.index(s.desktop), out: String(s.output.name),
            order, prop: c.prop, full: c.full, focused: s.focus === c, tabbed: c.tabbed,
            wins: c.wins.filter(w => w.k).map((w, j) => ({
                id: String(w.k.internalId), cls: String(w.k.resourceClass || ""), cap: String(w.k.caption || ""),
                weight: w.weight, pos: j, app: String(w.k.desktopFileName || ""),
            })),
        };
    }

    private save() {
        const live: SavedCol[] = [];
        for (const s of this.strips.values()) {
            s.cols.forEach((c, i) => {
                const sc = this.snapshotCol(s, c, i);
                if (sc.wins.length) live.push(sc);
            });
        }
        this.store.save(live);
    }

    /** Put w into a strip as a new column (or at an explicit drop target). */
    private tile(w: Win, desktop: any, output: any, drop: Drop | null, opening = false) {
        const s = this.strip(desktop, output);
        if (w.k.tile) w.k.tile = null;
        if (w.k.maximizeMode) this.unmaximize(w);
        w.weight = 1;
        if (drop && drop.kind === "stack" && s.cols.includes(drop.col)) {
            drop.col.add(w, drop.index);
            drop.col.focus = w;
            s.focus = drop.col;
        } else {
            // a newly opened window gets its app rule's width (and maximized state)
            const rule = opening ? this.rules.match(w.k) : null;
            const c = new Column((opening ? this.rules.width(w.k) : null) ?? this.cfg.defaultWidth);
            if (rule?.full) c.full = true;
            c.add(w);
            let idx: number;
            if (drop && drop.kind === "column") idx = drop.index;
            else if (this.cfg.newColumnPlacement === "end" || !s.focus) idx = s.cols.length;
            else idx = s.indexOf(s.focus) + 1;
            s.insertColumn(c, idx);
            s.focus = c;
        }
        s.ensureVisible();
        this.relayout(s);
    }

    private untile(w: Win) {
        const s = this.stripOf(w);
        if (!s) return;
        const i = s.indexOf(w.col);
        s.detach(w);
        if (w.hiddenByUs) this.unhide(w);
        // focus a neighbour so the strip doesn't end up with a stale focus
        s.focus = s.cols[Math.min(Math.max(i, 0), s.cols.length - 1)] ?? null;
        s.ensureVisible();
        this.relayout(s);
    }

    private remove(k: any) {
        const w = this.wins.get(k);
        if (!w) return;
        if (this.drag && this.drag.win === w) this.endDrag(true);
        const s = this.stripOf(w);
        const wasFocused = s && s.focus === w.col && w.col!.focus === w;
        if (s && w.col) {
            // remember it: if this is part of a logout, it must come back next session
            const sc = this.snapshotCol(s, w.col, s.indexOf(w.col));
            sc.wins = sc.wins.filter(x => x.id === String(k.internalId));
            if (sc.wins.length) this.store.noteClosed(sc);
        }
        this.untile(w);
        this.saveTimer.start();
        this.userMinimized.delete(w);
        this.conns.get(k)?.clear();
        this.conns.delete(k);
        this.wins.delete(k);
        if (s && wasFocused && s.desktop === Workspace.currentDesktop) this.activate(s.focus?.focus ?? null);
    }

    private connect(w: Win) {
        const k = w.k;
        const c = new Conns();
        this.conns.set(k, c);
        let resizing = false;

        c.on(k.maximizedAboutToChange, (mode: number) => {
            if (!w.col || w.placing || mode === 0) return;
            // Maximize = make the column full width, never leave the strip.
            const col = w.col;
            Qt.callLater(guard(() => {
                this.unmaximize(w);
                col.full = !col.full;
                const s = this.stripOf(w);
                if (s) { s.ensureVisible(col); this.relayout(s); }
            }));
        });

        c.on(k.fullScreenChanged, () => {
            const s = this.stripOf(w);
            if (s) this.relayout(s);
        });

        c.on(k.desktopsChanged, () => {
            if (this.selfDesktopChange > 0 || this.drag?.win === w) return;
            if (w.col) {
                this.untile(w);
                if (this.tileable(k)) this.tile(w, k.desktops[0], k.output, null);
            } else if (this.tileable(k) && !k.minimized && this.cfg.dragDropFloating === false) {
                // stays floating
            }
            this.ws.scheduleTidy();
        });

        c.on(k.minimizedChanged, () => {
            if (w.placing) return;
            if (k.minimized) {
                if (w.col && !w.hiddenByUs) { this.untile(w); this.userMinimized.add(w); this.ws.scheduleTidy(); }
            } else if (w.hiddenByUs) {
                // something (taskbar, alt-tab) un-hid an off-screen column: scroll to it
                w.hiddenByUs = false;
                this.onActivated(k);
            } else if (this.userMinimized.delete(w) && this.tileable(k)) {
                this.tile(w, k.desktops[0], k.output, null);
                this.activate(w);
            }
        });

        c.on(k.interactiveMoveResizeStarted, () => {
            if (k.move) this.beginDrag(w);
            else if (k.resize && w.col) resizing = true;
        });

        c.on(k.interactiveMoveResizeFinished, () => {
            if (this.drag?.win === w) this.endDrag(false);
            if (resizing) { resizing = false; this.absorbResize(w, true); }
        });

        c.on(k.frameGeometryChanged, () => {
            if (w.placing) return;
            if (this.drag?.win === w) this.updateDrag();
            else if (resizing) this.absorbResize(w, false);
        });
    }

    private unmaximize(w: Win) {
        w.placing = true;
        try { w.k.setMaximize(false, false); } finally { w.placing = false; }
    }

    /** User resized a tiled window by hand: adopt its size as the column width / stack share. */
    private absorbResize(w: Win, done: boolean) {
        const s = this.stripOf(w);
        if (!s || !w.col) return;
        const a = s.area();
        const g = this.cfg.gap;
        const f = w.k.frameGeometry;
        const col = w.col;
        col.full = false;
        col.prop = Math.max(0.05, Math.min(1, (f.width + g) / (a.width - g)));
        if (col.wins.length > 1) {
            const geo = s.geometry();
            const old = geo.get(w)!;
            const others = col.wins.filter(x => x !== w);
            const otherH = others.reduce((t, x) => t + geo.get(x)!.height, 0);
            const newH = Math.max(50, Math.min(f.height, old.height + otherH - 50 * others.length));
            const scale = (otherH + old.height - newH) / Math.max(1, otherH);
            const unit = col.wins.reduce((t, x) => t + x.weight, 0) / (otherH + old.height);
            w.weight = newH * unit;
            for (const x of others) x.weight = geo.get(x)!.height * scale * unit;
        }
        if (done) s.ensureVisible(col);
        this.relayout(s, done ? null : w);
    }

    // ───────────────────────── placement ─────────────────────────

    private relayoutAll() {
        for (const s of this.strips.values()) {
            s.scroll = s.target = s.clampScroll(s.target);
            this.relayout(s);
        }
    }

    private relayout(s: Strip, skip: Win | null = null) {
        this.saveTimer.start();
        this.layoutVersion++;
        if (s.scroll !== s.target && this.cfg.animMs > 0) {
            this.animating.add(s);
            if (!this.ticker.running) this.ticker.start();
        }
        this.apply(s, skip);
    }

    private tick() {
        for (const s of Array.from(this.animating)) {
            const more = s.step();
            this.apply(s, null);
            if (!more) this.animating.delete(s);
        }
        if (this.animating.size === 0) this.ticker.stop();
    }

    private shouldHide(): boolean {
        if (this.cfg.hideOffscreen === "always") return true;
        if (this.cfg.hideOffscreen === "never") return false;
        return Workspace.screens.length > 1;
    }

    private apply(s: Strip, skip: Win | null) {
        const geo = s.geometry();
        const a = s.area();
        const hide = this.shouldHide() && s.desktop === Workspace.currentDesktop && !this.animating.has(s);
        for (const [w, r] of geo) {
            if (!w.k || w === skip || w === this.drag?.win || w.k.fullScreen) continue;
            if (hide && !rectIntersects(r, a)) { this.hideWin(w); continue; }
            if (w.hiddenByUs) this.unhide(w);
            const f = w.k.frameGeometry;
            if (f.x === r.x && f.y === r.y && f.width === r.width && f.height === r.height) continue;
            w.placing = true;
            try {
                if (w.k.tile) w.k.tile = null;
                w.k.frameGeometry = Qt.rect(r.x, r.y, r.width, r.height);
            } finally { w.placing = false; }
        }
    }

    private hideWin(w: Win) {
        if (w.hiddenByUs || w.k.minimized) return;
        w.placing = true;
        try { w.hiddenByUs = true; w.k.minimized = true; } finally { w.placing = false; }
    }

    private unhide(w: Win) {
        w.placing = true;
        try { w.hiddenByUs = false; w.k.minimized = false; } finally { w.placing = false; }
    }

    // ───────────────────────── focus ─────────────────────────

    private onActivated(k: any) {
        if (!k) return;
        const w = this.wins.get(k);
        if (!w || !w.col) return;
        const s = this.stripOf(w);
        if (!s || this.drag) return;
        s.focus = w.col;
        w.col.focus = w;
        if (this.settling || s.follow !== null) { return; }
        s.ensureVisible();
        this.relayout(s);
    }

    private onCurrentDesktop(k: any) {
        return k.desktops.length === 0 || k.desktops.includes(Workspace.currentDesktop);
    }

    private activate(w: Win | null) {
        if (!w || !w.k || !this.onCurrentDesktop(w.k)) return;
        if (w.hiddenByUs) this.unhide(w);
        Workspace.activeWindow = w.k;
    }

    private focused(): { s: Strip, c: Column, w: Win } | null {
        const k = Workspace.activeWindow;
        const w = k ? this.wins.get(k) : undefined;
        if (w && w.col) {
            const s = this.stripOf(w);
            if (s) return { s, c: w.col, w };
        }
        return null;
    }

    // ───────────────────────── drag & drop ─────────────────────────
    // While dragging, a ghost (placeholder Win) sits in the strip where the window would land,
    // so the other windows already move aside and the hint shows the real resulting size.

    private readonly ghost = new Win(null);
    private ghostAt: { s: Strip, d: Drop } | null = null;

    private beginDrag(w: Win) {
        const wasTiled = w.col !== null;
        if (!wasTiled && !(this.cfg.dragDropFloating && this.tileable(w.k))) return;
        this.drag = { win: w, wasTiled };
        this.trail = [];
        this.dragPoll.start();
        this.ws.paused = true;
        if (wasTiled) {
            const s = this.stripOf(w)!;
            s.detach(w);
            this.relayout(s);
        }
        this.updateDrag();
    }

    /**
     * Dragging against the screen's physical left/right edge scrolls the row, so a window can be
     * carried to columns that are off-screen. Same edge rule as workspaces: no pixel margins.
     */
    private dragAutoScroll(p: { x: number, y: number }): boolean {
        const s = this.cursorStrip();
        const og = s.output.geometry;
        const dir = p.x <= og.x ? -1 : p.x >= og.x + og.width - 1 ? 1 : 0;
        if (dir === 0) return false;
        // don't scroll toward a neighbouring monitor that continues past this edge
        const beyond = { x: dir < 0 ? og.x - 1 : og.x + og.width, y: p.y };
        if (Workspace.screens.some((o: any) => o !== s.output && rectContains(o.geometry, beyond))) return false;
        const a = s.area();
        const before = s.scroll;
        s.scroll = s.target = s.clampScroll(s.scroll + dir * a.width * 0.035);
        if (s.scroll === before) return false;
        this.animating.delete(s);
        this.apply(s, null);
        return true;
    }

    private removeGhost() {
        const s = this.stripOf(this.ghost);
        if (s) { s.detach(this.ghost); this.relayout(s); }
        this.ghostAt = null;
    }

    private placeGhost(s: Strip, d: Drop) {
        const focus = s.focus;
        this.removeGhost();
        this.ghost.weight = 1;
        // Only a stack drop opens a gap (it doesn't move columns). A new-column drop shows just
        // a marker: inserting a placeholder column would shove the column you're aiming at away.
        if (d.kind === "stack" && s.cols.includes(d.col)) d.col.add(this.ghost, d.index);
        s.focus = focus;
        this.ghostAt = { s, d };
        this.relayout(s);
    }

    private sameDrop(s: Strip, d: Drop) {
        const g = this.ghostAt;
        if (!g || g.s !== s || g.d.kind !== d.kind || g.d.index !== d.index) return false;
        return d.kind !== "stack" || (g.d.kind === "stack" && g.d.col === d.col);
    }

    private cursorStrip(): Strip {
        const p = Workspace.cursorPos;
        const out = Workspace.screens.find((o: any) => rectContains(o.geometry, p)) ?? Workspace.activeScreen;
        return this.strip(Workspace.currentDesktop, out);
    }

    private updateDrag() {
        if (!this.drag) return;
        const p = Workspace.cursorPos;
        this.lastDragPos = { x: p.x, y: p.y };
        const s = this.cursorStrip();
        const d = s.dropTarget(p, this.stripOf(this.ghost) === s ? this.ghost : null);
        if (d !== "keep" && !this.sameDrop(s, d)) this.placeGhost(s, d);

        // Edge = the screen's physical top/bottom row (works with any panel layout).
        // Rule: hold still at the edge for edgeDelayMs → switch. Sliding along the edge restarts
        // the wait, so sideways wobble never flips; how you arrived doesn't matter.
        const og = s.output.geometry;
        const dir = p.y <= og.y ? -1 : p.y >= og.y + og.height - 1 ? 1 : 0;
        if (dir === 0) {
            if (this.edgeDir !== 0) { this.edgeDir = 0; this.edgeTimer.stop(); }
        } else if (dir !== this.edgeDir || Math.abs(p.x - this.edgeX) > 30) {
            this.edgeDir = dir;
            this.edgeX = p.x;
            this.edgeTimer.start(this.cfg.edgeDelayMs);
            if (this.cfg.debug) log("edge", dir < 0 ? "top" : "bottom", "armed at x", p.x);
        }
        this.showHint();
    }

    private showHint() {
        const at = this.ghostAt;
        if (!at) { this.hint.hide(); return; }
        const s = at.s;
        const a = s.area();
        const g = this.cfg.gap;
        const name = (w: Win | null | undefined) => w && w.k ? String(w.k.resourceClass || w.k.caption).replace(/^org\.kde\./, "") : "";
        let rect: Rect, title: string, detail: string;
        if (at.d.kind === "column") {
            const i = at.d.index;
            const xs = s.colXs(a);
            const bx = i < s.cols.length ? xs[i] : s.totalWidth(a) - g;
            const sx = a.x + g + bx - Math.round(s.scroll) - g / 2;
            const w = Math.min(260, a.width);
            rect = { x: Math.round(sx - w / 2), y: a.y + g, width: w, height: a.height - 2 * g };
            const left = name(s.cols[i - 1]?.focus), right = name(s.cols[i]?.focus);
            title = `New column · ${frac(this.cfg.defaultWidth)} width`;
            detail = left && right ? `between ${left} and ${right}` : left ? `right of ${left}` : right ? `left of ${right}` : "first window here";
        } else {
            const r = s.geometry().get(this.ghost);
            const col = this.ghost.col;
            if (!r || !col) { this.hint.hide(); return; }
            rect = r;
            const n = col.wins.length, j = col.wins.indexOf(this.ghost);
            title = col.tabbed ? `Tab ${j + 1} of ${n} · ${frac((r.width + g) / (a.width - g))} width` : `Stack ${j + 1} of ${n} · ${frac((r.width + g) / (a.width - g))} width × ${frac((r.height + g) / (a.height - g))} height`;
            detail = `with ${col.wins.filter(w => w !== this.ghost).map(name).join(", ")}`;
        }
        const wsNum = this.ws.index(s.desktop) + 1;
        let edge = "";
        if (this.edgeDir !== 0) {
            const target = this.ws.index() + this.edgeDir;
            const exists = target >= 0 && target < Workspace.desktops.length;
            edge = this.edgeDir < 0
                ? (target >= 0 ? `hold: ↑ workspace ${target + 1}` : "top workspace")
                : (exists ? `hold: ↓ workspace ${target + 1}` : "hold: ↓ new workspace");
        }
        // clamp the preview into view (a drop at the far end may sit off-screen)
        const x = Math.max(a.x, Math.min(rect.x, a.x + a.width - rect.width));
        this.hint.show({ x, y: rect.y, width: Math.min(rect.width, a.width), height: rect.height },
            title, `${detail} · workspace ${wsNum}/${Workspace.desktops.length}`, edge);
    }

    private edgeFlip() {
        if (!this.drag || this.edgeDir === 0) return;
        const d = this.ws.relative(this.edgeDir, true);
        if (!d) return;
        this.removeGhost();
        this.selfDesktopChange++;
        try {
            this.drag.win.k.desktops = [d];
            Workspace.currentDesktop = d;
        } finally { this.selfDesktopChange--; }
        this.edgeTimer.start(this.cfg.edgeDelayMs * 2); // keep flipping while held at the edge
        this.edgeX = Workspace.cursorPos.x;
        this.updateDrag();
    }

    private endDrag(cancelled: boolean) {
        const drag = this.drag;
        if (!drag) return;
        this.drag = null;
        this.dragPoll.stop();
        this.edgeTimer.stop();
        this.edgeDir = 0;
        this.hint.hide();
        this.ws.paused = false;
        const at = this.ghostAt;
        this.removeGhost();
        if (cancelled || !at) return;
        const w = drag.win;
        this.selfDesktopChange++;
        try {
            if (w.k.desktops.length !== 1 || w.k.desktops[0] !== at.s.desktop) w.k.desktops = [at.s.desktop];
        } finally { this.selfDesktopChange--; }
        this.tile(w, at.s.desktop, at.s.output, at.d);
        this.activate(w);
        this.ws.scheduleTidy();
    }

    // ───────────────────────── workspaces ─────────────────────────

    private isOccupied(d: any): boolean {
        for (const k of Workspace.windows) {
            if (k.normalWindow && !k.skipTaskbar && !k.internal && k.desktops.length === 1 && k.desktops[0] === d) return true;
        }
        return false;
    }

    private goWorkspace(delta: number) {
        this.ws.go(delta); // currentDesktopChanged → focusCurrentWorkspace
    }

    /** After a workspace switch, focus belongs to that workspace, never to the one we left. */
    private focusCurrentWorkspace() {
        if (this.drag) return; // the dragged window travels with us
        const k = Workspace.activeWindow;
        if (k && this.onCurrentDesktop(k)) return;
        const s = this.currentStrip();
        const w = s.focus?.focus ?? s.cols[0]?.focus ?? null;
        if (w) this.activate(w);
        else if (k) Workspace.activeWindow = null;
    }

    private moveColumnToWorkspace(delta: number) {
        const f = this.focused();
        if (!f) return;
        const d = this.ws.relative(delta, true);
        if (!d) return;
        f.s.removeColumn(f.c);
        this.relayout(f.s);
        const t = this.strip(d, f.s.output);
        t.insertColumn(f.c, t.focus ? t.indexOf(t.focus) + 1 : t.cols.length);
        t.focus = f.c;
        this.selfDesktopChange++;
        try {
            for (const w of f.c.wins) w.k.desktops = [d];
            Workspace.currentDesktop = d;
        } finally { this.selfDesktopChange--; }
        t.ensureVisible();
        this.relayout(t);
        this.activate(f.w);
        this.ws.scheduleTidy();
    }

    private moveWindowToWorkspace(delta: number) {
        const f = this.focused();
        if (!f) return;
        const d = this.ws.relative(delta, true);
        if (!d) return;
        this.untile(f.w);
        this.selfDesktopChange++;
        try {
            f.w.k.desktops = [d];
            Workspace.currentDesktop = d;
        } finally { this.selfDesktopChange--; }
        this.tile(f.w, d, f.s.output, null);
        this.activate(f.w);
        this.ws.scheduleTidy();
    }

    // ───────────────────────── actions ─────────────────────────

    // ───────────────────────── overview ─────────────────────────
    // The overview draws every workspace from this model (layout units = real pixels, relative to
    // the work area) and sends drops back in the same units; dropOverview() reuses the on-screen
    // drag logic (Strip.dropTarget) with the moved window treated as absent.

    cfgPopupsStayOpen(): boolean { return this.cfg.popupsStayOpen; }
    cfgOverviewSize(): number { return this.cfg.overviewSize; }

    /** Bumped on every layout change; the overview polls it to know when to redraw. */
    layoutVersion = 0;

    private winById(id: string): Win | null {
        for (const w of this.wins.values()) if (w.k && String(w.k.internalId) === id) return w;
        return null;
    }

    overviewModel(): any {
        const out = Workspace.activeScreen;
        const active = Workspace.activeWindow;
        const g = this.cfg.gap;
        const rows = Workspace.desktops.map((d: any, i: number) => {
            const s = this.strips.get(d.id + "|" + out.name) ?? null;
            const a = Workspace.clientArea(Area.Maximize, out, d);
            const cols: any[] = [];
            if (s) {
                const geo = s.geometry();
                const xs = s.colXs(a);
                s.cols.forEach((c, ci) => {
                    const wins = c.wins.filter(w => w.k);
                    if (!wins.length) return;
                    cols.push({
                        key: c.key, x: xs[ci] + g, width: s.colWidth(c, a), tabbed: c.tabbed, full: c.full,
                        wins: wins.map(w => {
                            const r = geo.get(w)!;
                            return {
                                id: String(w.k.internalId), win: w.k, caption: String(w.k.caption || ""),
                                y: r.y - a.y, height: r.height, focused: w.k === active, front: c.focus === w,
                            };
                        }),
                    });
                });
            }
            return {
                index: i, current: d === Workspace.currentDesktop, cols,
                total: s ? s.totalWidth(a) : a.width, scroll: s ? s.target : 0,
                viewWidth: a.width, viewHeight: a.height,
            };
        });
        return {
            rows, areaHeight: Workspace.clientArea(Area.Maximize, out, Workspace.currentDesktop).height,
            maxRows: this.cfg.overviewRows, canCreate: this.ws.canCreate(),
        };
    }

    overviewActivate(id: string) {
        const w = this.winById(id);
        if (!w) return;
        const d = w.k.desktops[0];
        if (d && d !== Workspace.currentDesktop) Workspace.currentDesktop = d;
        this.activate(w);
    }

    /** Where would a drop at (lx, ly) in row `row` land? For the overview's insertion marker. */
    overviewPreview(id: string, row: number, lx: number, ly: number): any {
        const t = this.overviewTarget(id, row, lx, ly);
        if (!t || t.d === "keep") return null;
        const { s, a, d, ghost } = t;
        const g = this.cfg.gap;
        const xs = s.colXs(a);
        const real = s.cols.filter(c => !(ghost && c.wins.length === 1 && c.wins[0] === ghost));
        if (d.kind === "column") {
            let bx: number;
            if (d.index < real.length) bx = xs[s.cols.indexOf(real[d.index])] + g / 2;
            else if (real.length) { const last = real[real.length - 1]; bx = xs[s.cols.indexOf(last)] + s.colWidth(last, a) + g * 1.5; }
            else bx = g / 2;
            return { kind: "column", x: bx, y: 0, width: 0, height: a.height };
        }
        const geo = s.geometry();
        const ws = d.col.wins.filter(w => w !== ghost && w.k);
        const ci = s.cols.indexOf(d.col);
        let y: number;
        if (d.index < ws.length) y = geo.get(ws[d.index])!.y - a.y - g / 2;
        else { const r = geo.get(ws[ws.length - 1])!; y = r.y - a.y + r.height + g / 2; }
        return { kind: "stack", x: xs[ci] + g, y, width: s.colWidth(d.col, a), height: 0 };
    }

    private overviewTarget(id: string, row: number, lx: number, ly: number) {
        const w = this.winById(id);
        const desk = Workspace.desktops[row];
        if (!w || !desk) return null;
        const out = Workspace.activeScreen;
        const s = this.strip(desk, out);
        const a = s.area();
        const ghost = this.stripOf(w) === s ? w : null;
        // layout units → the screen coordinates dropTarget() expects
        const p = { x: a.x + lx - Math.round(s.scroll), y: a.y + ly };
        return { w, desk, out, s, a, ghost, d: s.dropTarget(p, ghost) };
    }

    /** Move a window to where it was dropped in the overview. */
    overviewDrop(id: string, row: number, lx: number, ly: number): boolean {
        const t = this.overviewTarget(id, row, lx, ly);
        if (!t || t.d === "keep") return false;
        const { w, desk, out, s, d } = t;
        if (w.col) this.untile(w);
        this.selfDesktopChange++;
        try {
            if (w.k.desktops.length !== 1 || w.k.desktops[0] !== desk) w.k.desktops = [desk];
        } finally { this.selfDesktopChange--; }
        this.tile(w, desk, out, d.kind === "stack" && !s.cols.includes(d.col) ? null : d);
        this.ws.scheduleTidy();
        return true;
    }

    actions(): { [name: string]: [string, string, () => void] } {
        const step = (dx: number) => () => {
            const f = this.focused();
            if (!f) { const s = this.currentStrip(); this.activate((dx < 0 ? s.cols[s.cols.length - 1] : s.cols[0])?.focus ?? null); return; }
            const c = f.s.cols[f.s.indexOf(f.c) + dx];
            if (c) this.activate(c.focus);
        };
        const vstep = (dy: number) => () => {
            const f = this.focused();
            if (!f) { this.goWorkspace(dy); return; }
            const w = f.c.wins[f.c.wins.indexOf(f.w) + dy];
            if (w) this.activate(w);
            else this.goWorkspace(dy);
        };
        const moveCol = (dx: number) => () => {
            const f = this.focused();
            if (!f) return;
            const i = f.s.indexOf(f.c), j = i + dx;
            if (j < 0 || j >= f.s.cols.length) return;
            f.s.cols.splice(i, 1);
            f.s.cols.splice(j, 0, f.c);
            f.s.ensureVisible();
            this.relayout(f.s);
        };
        const moveWinV = (dy: number) => () => {
            const f = this.focused();
            if (!f) return;
            const i = f.c.wins.indexOf(f.w), j = i + dy;
            if (j < 0 || j >= f.c.wins.length) { this.moveWindowToWorkspace(dy); return; }
            f.c.wins.splice(i, 1);
            f.c.wins.splice(j, 0, f.w);
            this.relayout(f.s);
        };
        const consumeOrExpel = (dx: number) => () => {
            const f = this.focused();
            if (!f) return;
            const i = f.s.indexOf(f.c);
            if (f.c.wins.length > 1) {
                f.c.remove(f.w);
                const c = new Column(f.c.prop);
                c.add(f.w);
                f.s.insertColumn(c, dx < 0 ? i : i + 1);
                f.s.focus = c;
            } else {
                const n = f.s.cols[i + dx];
                if (!n) return;
                f.s.removeColumn(f.c);
                n.add(f.w);
                n.focus = f.w;
                f.s.focus = n;
            }
            f.w.weight = 1;
            for (const x of (f.w.col?.wins ?? [])) x.weight = 1;
            f.s.ensureVisible();
            this.relayout(f.s);
        };
        const width = (d: number) => () => {
            const f = this.focused();
            if (!f) return;
            f.c.full = false;
            f.c.prop = Math.max(0.1, Math.min(1, Math.round((f.c.prop + d) * 20) / 20));
            f.s.ensureVisible();
            this.relayout(f.s);
        };
        const edge = (end: boolean) => () => {
            const f = this.focused();
            const s = f ? f.s : this.currentStrip();
            this.activate((end ? s.cols[s.cols.length - 1] : s.cols[0])?.focus ?? null);
        };
        return {
            "focus-column-left": ["Focus column left", "Meta+Left", step(-1)],
            "focus-column-right": ["Focus column right", "Meta+Right", step(1)],
            "focus-window-or-workspace-up": ["Focus window up (or workspace above)", "Meta+Up", vstep(-1)],
            "focus-window-or-workspace-down": ["Focus window down (or workspace below)", "Meta+Down", vstep(1)],
            "focus-column-first": ["Focus first column", "Meta+Home", edge(false)],
            "focus-column-last": ["Focus last column", "Meta+End", edge(true)],
            "move-column-left": ["Move column left", "Meta+Ctrl+Left", moveCol(-1)],
            "move-column-right": ["Move column right", "Meta+Ctrl+Right", moveCol(1)],
            "move-window-up-in-stack": ["Move window up in stack (or to workspace above)", "Meta+Shift+Up", moveWinV(-1)],
            "move-window-down-in-stack": ["Move window down in stack (or to workspace below)", "Meta+Shift+Down", moveWinV(1)],
            "consume-or-expel-left": ["Consume into / expel from column, left", "Meta+[", consumeOrExpel(-1)],
            "consume-or-expel-right": ["Consume into / expel from column, right", "Meta+]", consumeOrExpel(1)],
            "focus-workspace-up": ["Focus workspace above", "Meta+Page Up", () => this.goWorkspace(-1)],
            "focus-workspace-down": ["Focus workspace below", "Meta+Page Down", () => this.goWorkspace(1)],
            "move-column-to-workspace-up": ["Move column to workspace above", "Meta+Ctrl+Page Up", () => this.moveColumnToWorkspace(-1)],
            "move-column-to-workspace-down": ["Move column to workspace below", "Meta+Ctrl+Page Down", () => this.moveColumnToWorkspace(1)],
            "move-window-to-workspace-up": ["Move window to workspace above", "Meta+Shift+Page Up", () => this.moveWindowToWorkspace(-1)],
            "move-window-to-workspace-down": ["Move window to workspace below", "Meta+Shift+Page Down", () => this.moveWindowToWorkspace(1)],
            "switch-preset-column-width": ["Cycle preset column widths", "Meta+R", () => {
                const f = this.focused();
                if (!f) return;
                const next = this.cfg.presetWidths.find(p => p > f.c.prop + 0.01) ?? this.cfg.presetWidths[0];
                f.c.full = false;
                f.c.prop = next;
                f.s.ensureVisible();
                this.relayout(f.s);
            }],
            "toggle-column-tabbed": ["Toggle tabbed column (one window at a time)", "Meta+T", () => {
                const f = this.focused();
                if (!f) return;
                f.c.tabbed = !f.c.tabbed;
                this.relayout(f.s);
                if (f.c.tabbed) Workspace.raiseWindow(f.w.k);
            }],
            "maximize-column": ["Maximize column (full width, stays in strip)", "Meta+F", () => {
                const f = this.focused();
                if (!f) return;
                f.c.full = !f.c.full;
                f.s.ensureVisible();
                this.relayout(f.s);
            }],
            "fullscreen-window": ["Toggle fullscreen", "Meta+Shift+F", () => {
                const k = Workspace.activeWindow;
                if (k && k.fullScreenable) k.fullScreen = !k.fullScreen;
            }],
            "center-column": ["Center column", "Meta+C", () => {
                const f = this.focused();
                if (!f) return;
                f.s.ensureVisible(f.c, "always");
                this.relayout(f.s);
            }],
            "column-width-decrease": ["Decrease column width", "Meta+Ctrl+-", width(-0.1)],
            "column-width-increase": ["Increase column width", "Meta+Ctrl+=", width(0.1)],
            "reset-window-height": ["Reset window heights in column", "Meta+Ctrl+R", () => {
                const f = this.focused();
                if (!f) return;
                for (const w of f.c.wins) w.weight = 1;
                this.relayout(f.s);
            }],
            "toggle-floating": ["Toggle floating", "Meta+Shift+V", () => {
                const k = Workspace.activeWindow;
                const w = k ? this.wins.get(k) : undefined;
                if (!w) return;
                if (w.col) {
                    this.untile(w);
                    const a = Workspace.clientArea(Area.Placement, k.output, Workspace.currentDesktop);
                    const fw = Math.round(a.width * 0.5), fh = Math.round(a.height * 0.6);
                    k.frameGeometry = Qt.rect(a.x + (a.width - fw) / 2, a.y + (a.height - fh) / 2, fw, fh);
                    k.keepAbove = true;
                } else if (k.normalWindow && k.moveable && k.resizeable) {
                    k.keepAbove = false;
                    if (k.desktops.length !== 1) k.desktops = [Workspace.currentDesktop];
                    this.tile(w, k.desktops[0], k.output, null);
                    this.activate(w);
                }
            }],
            "close-window": ["Close window", "Meta+Q", () => {
                const k = Workspace.activeWindow;
                if (k && k.closeable) k.closeWindow();
            }],
        };
    }

    // ───────────────────────── touchpad gestures ─────────────────────────

    // ───────────────────────── 3-finger swipes ─────────────────────────
    // KWin reports a swipe to four handlers (L, R, U, D), each with its own progress.
    // Per swipe (not globally): the first axis past the dead zone owns it; the other axis is
    // ignored until the fingers lift. Each direction's progress is kept separately so a 0 from
    // the unused direction can never overwrite the real one.

    private sw = { axis: null as "h" | "v" | null, p: { L: 0, R: 0, U: 0, D: 0 } as { [d: string]: number },
        strip: null as Strip | null, start: 0, last: 0, switched: false, samples: [] as { t: number, x: number }[] };

    private swipeReset() {
        if (this.sw.strip && this.sw.strip.follow !== null) this.glide(this.sw.strip); // never leave a row stuck following
        this.sw.axis = null;
        this.sw.p = { L: 0, R: 0, U: 0, D: 0 };
        this.sw.strip = null;
        this.sw.switched = false;
        this.sw.samples = [];
    }

    swipeProgress(dir: string, progress: number) {
        const now = Date.now();
        if (now - this.sw.last > 400) this.swipeReset(); // safety: a new swipe, whatever happened before
        this.sw.last = now;
        const axis = dir === "L" || dir === "R" ? "h" : "v";
        if (this.sw.axis === null) {
            if (progress < 0.04) return;
            this.sw.axis = axis;
            if (this.cfg.debug) log("swipe axis", axis, "via", dir);
        }
        if (this.sw.axis !== axis) return;
        this.sw.p[dir] = progress;
        if (axis === "h") {
            if (!this.sw.strip) {
                this.sw.strip = this.currentStrip();
                this.sw.start = this.sw.strip.scroll;
                this.animating.delete(this.sw.strip);
            }
            const s = this.sw.strip;
            const net = this.sw.p.L - this.sw.p.R;
            const pos = this.sw.start + net * s.area().width;
            // remember recent samples for release velocity
            this.sw.samples.push({ t: now, x: pos });
            while (this.sw.samples.length > 2 && now - this.sw.samples[0].t > 100) this.sw.samples.shift();
            s.follow = s.clampScroll(pos);
            this.animating.add(s);
            if (!this.ticker.running) this.ticker.start();
        } else if (!this.sw.switched && this.cfg.gestureWorkspaces && progress >= this.cfg.swipeThreshold) {
            // switch right away on a short flick, once per swipe; no need to sweep and release
            this.sw.switched = true;
            this.goWorkspace(dir === "U" ? 1 : -1);
        }
    }

    swipeEnd(dir: string, activated: boolean) {
        const axis = dir === "L" || dir === "R" ? "h" : "v";
        if (this.sw.axis !== axis) return;
        const p = this.sw.p;
        const dom = axis === "h" ? (p.L >= p.R ? "L" : "R") : (p.U >= p.D ? "U" : "D");
        if (dir !== dom) return; // KWin dropping the opposite direction early: swipe still going
        if (this.cfg.debug) log("swipe end", dir, p[dir].toFixed(2), activated ? "activated" : "cancelled");
        if (axis === "h") {
            const s = this.sw.strip;
            if (s) this.glide(s);
        }
        // vertical: already switched during the swipe (fingers up → workspace below, down → above)
        this.swipeReset();
    }

    /** After the fingers lift: keep the momentum, then settle on the column nearest where it would coast to. */
    private glide(s: Strip) {
        s.follow = null;
        const sm = this.sw.samples;
        let v = 0; // px per ms
        if (sm.length >= 2) {
            const a = sm[0], b = sm[sm.length - 1];
            if (b.t > a.t) v = (b.x - a.x) / (b.t - a.t);
        }
        const coast = 280; // ms of momentum
        const projected = s.clampScroll(s.scroll + v * coast);
        const a = s.area();
        const xs = s.colXs(a);
        const mid = projected + a.width / 2;
        let best: Column | null = null, dist = Infinity;
        s.cols.forEach((c, i) => {
            const d = Math.abs(xs[i] + s.colWidth(c, a) / 2 - mid);
            if (d < dist) { dist = d; best = c; }
        });
        if (!best) return;
        const col = best as Column;
        s.focus = col;
        // settle so the chosen column is fully visible, as close to the coast point as possible
        const i = s.indexOf(col);
        const g = this.cfg.gap;
        const left = xs[i], right = xs[i] + s.colWidth(col, a) + 2 * g;
        let t = projected;
        if (left < t) t = left;
        else if (right > t + a.width) t = right - a.width;
        const ms = Math.min(450, Math.max(this.cfg.animMs, Math.abs(t - s.scroll) / Math.max(0.5, Math.abs(v))));
        s.setTarget(t, ms);
        this.animating.add(s);
        if (!this.ticker.running) this.ticker.start();
        if (col.focus) { this.settling = true; this.activate(col.focus); this.settling = false; }
    }

    private settling = false;

    private snapToNearestColumn(s: Strip) {
        const a = s.area();
        const xs = s.colXs(a);
        const mid = s.scroll + a.width / 2;
        let best: Column | null = null, dist = Infinity;
        s.cols.forEach((c, i) => {
            const d = Math.abs(xs[i] + s.colWidth(c, a) / 2 - mid);
            if (d < dist) { dist = d; best = c; }
        });
        if (best) this.activate((best as Column).focus);
    }

    destroy() {
        try { this.save(); } catch (e: any) { log("save on exit failed:", e); }
        this.saveTimer.destroy();
        this.launchTimer.destroy();
        this.global.clear();
        for (const c of this.conns.values()) c.clear();
        for (const w of this.wins.values()) if (w.hiddenByUs) this.unhide(w);
        this.ticker.destroy();
        this.edgeTimer.destroy();
        this.dragPoll.destroy();
        this.ws.destroy();
        this.hint.hide();
    }
}
