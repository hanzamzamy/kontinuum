#!/usr/bin/env python3
"""Tidy global shortcuts for kstrip.

  1. Removes leftover entries: every karousel-* action, and kstrip-* actions that no longer exist.
  2. Unbinds other actions (KWin/Plasma defaults) that use one of kstrip's keys, so kstrip's
     binding actually works.

Dry run by default (prints what it would do). Pass --apply to do it. A backup of
kglobalshortcutsrc is written first. Uses the kglobalaccel D-Bus API, so changes apply live.
"""
import os
import re
import shutil
import subprocess
import sys
import time

RC = os.path.expanduser("~/.config/kglobalshortcutsrc")
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "manager.ts")


def parse_rc(path):
    """-> list of (group, action, active_keys[list], default, friendly, component_friendly)"""
    out, group, comp_friendly = [], None, {}
    with open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    for line in lines:
        m = re.match(r"^\[(.+)\]$", line)
        if m:
            group = m.group(1)
            continue
        if group is None or "=" not in line or line.startswith("#"):
            continue
        key, val = line.split("=", 1)
        if key == "_k_friendly_name":
            comp_friendly[group] = val
            continue
        parts = val.split(",")
        if len(parts) < 3:
            continue
        active, default, friendly = parts[0], parts[1], ",".join(parts[2:])
        keys = [] if active in ("", "none") else [k for k in active.split("\t") if k and k != "none"]
        out.append([group, key, keys, default, friendly])
    for e in out:
        e.append(comp_friendly.get(e[0], e[0]))
    return out


def current_kstrip_actions():
    with open(SRC, encoding="utf-8") as f:
        src = f.read()
    return {"kstrip-" + n for n in re.findall(r'^\s*"([a-z0-9-]+)": \["', src, re.M)}


def gdbus(method, *args):
    cmd = ["gdbus", "call", "--session", "--dest", "org.kde.kglobalaccel",
           "--object-path", "/kglobalaccel", "--method", "org.kde.KGlobalAccel." + method, *args]
    return subprocess.run(cmd, capture_output=True, text=True)


def gv_strlist(items):
    return "[" + ", ".join("'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'" for s in items) + "]"


def main():
    apply = "--apply" in sys.argv
    entries = parse_rc(RC)
    live = current_kstrip_actions()

    stale = [e for e in entries if e[0] == "kwin" and (e[1].startswith("karousel-")
             or (e[1].startswith("kstrip-") and e[1] not in live))]

    kstrip_keys = {}
    for e in entries:
        if e[0] == "kwin" and e[1] in live:
            for k in e[2]:
                kstrip_keys[k] = e[1]
    conflicts = []
    for e in entries:
        if e[0] == "kwin" and (e[1].startswith("kstrip-") or e[1].startswith("karousel-")):
            continue
        hit = [k for k in e[2] if k in kstrip_keys]
        if hit:
            conflicts.append((e, hit))

    print(f"Leftover entries to remove: {len(stale)}")
    for e in stale[:8]:
        print("   ", e[1])
    if len(stale) > 8:
        print(f"    ... and {len(stale) - 8} more")
    print(f"\nShortcuts that clash with kstrip keys: {len(conflicts)}")
    for e, hit in conflicts:
        print(f"    [{e[0]}] {e[4]}: {' '.join(hit)}  (kstrip: {', '.join(kstrip_keys[k] for k in hit)})")

    if not apply:
        print("\nDry run. Re-run with --apply to make these changes.")
        return

    backup = RC + ".bak-kstrip-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(RC, backup)
    print(f"\nBackup: {backup}")

    failed = 0
    for e in stale:
        r = gdbus("unregister", e[0], e[1])
        if r.returncode != 0 or "true" not in r.stdout:
            failed += 1
            print("  could not remove", e[1], r.stderr.strip() or r.stdout.strip())
    for e, hit in conflicts:
        remaining = [k for k in e[2] if k not in kstrip_keys]
        action_id = gv_strlist([e[0], e[1], e[5], e[4]])
        # keep the action's other keys, drop only the clashing ones
        keys = "@a(ai) []" if not remaining else None
        if keys is None:
            # keys other than the clashing ones can't be re-expressed safely here; unbind fully
            print(f"  note: {e[4]} also had {' '.join(remaining)}; unbinding all of its keys")
            keys = "@a(ai) []"
        r = gdbus("setForeignShortcutKeys", action_id, keys)
        if r.returncode != 0:
            failed += 1
            print("  could not unbind", e[4], r.stderr.strip())
    print(f"\nDone. {len(stale) + len(conflicts) - failed} changed, {failed} failed.")
    print("Reload kstrip so its keys take over: ~/src/kstrip/tools/reload.sh")


if __name__ == "__main__":
    main()
