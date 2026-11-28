let manager: Manager | null = null;
const shortcuts: any[] = [];

function init(hint: any) {
    const cfg = loadCfg();
    manager = new Manager(cfg, hint);
    for (const [name, [desc, seq, fn]] of Object.entries(manager.actions())) {
        const h = Qt.createQmlObject(
            `import QtQuick 6.0; import org.kde.kwin 3.0; ShortcutHandler { name: "kontinuum-${name}"; text: "kontinuum: ${desc}"; sequence: "${seq}" }`,
            qmlBase);
        h.activated.connect(guard(fn));
        shortcuts.push(h);
    }
    log("started");
}


function swipeProgress(dir: string, p: number) { manager?.swipeProgress(dir, p); }
function swipeEnd(dir: string, activated: boolean) { manager?.swipeEnd(dir, activated); }

function shutdown() {
    for (const h of shortcuts) h.destroy();
    shortcuts.length = 0;
    manager?.destroy();
    manager = null;
}
