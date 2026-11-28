// Globals provided by the QML side (org.kde.kwin 3.0 + main.qml).
declare const Workspace: any;
declare const KWin: any;
declare const Qt: any;
declare const qmlBase: any;
declare const console: { log(...a: any[]): void };

type Rect = { x: number, y: number, width: number, height: number };

function log(...args: any[]) {
    console.log("kontinuum:", ...args);
}

function guard<A extends any[]>(f: (...a: A) => void): (...a: A) => void {
    return (...a: A) => {
        try {
            f(...a);
        } catch (e: any) {
            log("error:", e, e && e.stack);
        }
    };
}

function rectContains(r: Rect, p: { x: number, y: number }) {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

function rectIntersects(a: Rect, b: Rect) {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** A QML Timer wrapper. */
class QTimer {
    private readonly t: any;
    constructor(interval: number, repeat: boolean, fn: () => void) {
        this.t = Qt.createQmlObject("import QtQuick 6.0; Timer {}", qmlBase);
        this.t.interval = interval;
        this.t.repeat = repeat;
        this.t.triggered.connect(guard(fn));
    }
    start(interval?: number) {
        if (interval !== undefined) this.t.interval = interval;
        this.t.restart();
    }
    stop() { this.t.stop(); }
    get running(): boolean { return this.t.running; }
    destroy() { this.t.stop(); this.t.destroy(); }
}

/** Tracks signal connections so they can all be dropped at once. */
class Conns {
    private list: [any, any][] = [];
    on(signal: any, fn: (...a: any[]) => void) {
        const g = guard(fn);
        signal.connect(g);
        this.list.push([signal, g]);
    }
    clear() {
        for (const [s, f] of this.list) {
            try { s.disconnect(f); } catch (_) { /* object already gone */ }
        }
        this.list = [];
    }
}

const enum Area { Placement, Movement, Maximize, MaximizeFull, FullScreen, Work, Full, Screen }
