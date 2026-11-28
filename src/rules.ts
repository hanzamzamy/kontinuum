/*
 * Per-app rules, read from kwinrc [Script-kontinuum] rules (a JSON array). Each rule:
 *   { "app": "org.kde.konsole", "title": "optional regex", "width": 0.333, "float": true, "full": true }
 * "app" matches the window class or desktop file name (case-insensitive). The first matching
 * rule wins. width/full apply when the window first opens (a restored layout keeps its own).
 */
interface Rule { app: string, title?: string, width?: number, float?: boolean, full?: boolean }

// No built-in rules: nothing app-specific is baked in. Add your own via the setting.
const defaultRules: Rule[] = [];

class Rules {
    private readonly rules: { r: Rule, title: RegExp | null }[] = [];

    constructor(raw: string) {
        let list: Rule[] = defaultRules;
        if (raw && raw.trim()) {
            try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) list = parsed;
                else log("rules: not a JSON array, ignoring");
            } catch (e: any) {
                log("rules: invalid JSON, ignoring:", e);
            }
        }
        for (const r of list) {
            if (!r || typeof r.app !== "string" || !r.app) continue;
            let title: RegExp | null = null;
            if (typeof r.title === "string" && r.title) {
                try { title = new RegExp(r.title); } catch (e: any) { log("rules: bad title regex", r.title); continue; }
            }
            this.rules.push({ r, title });
        }
    }

    match(k: any): Rule | null {
        const cls = String(k.resourceClass || "").toLowerCase();
        const desk = String(k.desktopFileName || "").toLowerCase();
        const cap = String(k.caption || "");
        for (const { r, title } of this.rules) {
            const app = r.app.toLowerCase();
            if (app !== cls && app !== desk) continue;
            if (title && !title.test(cap)) continue;
            return r;
        }
        return null;
    }

    /** Column width for a newly opened window, or null for the default. */
    width(k: any): number | null {
        const w = this.match(k)?.width;
        return typeof w === "number" && w > 0 && w <= 1 ? w : null;
    }
}
