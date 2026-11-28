// Stub. KWin caches compiled QML/JS by URL for its whole lifetime, so the real script is
// loaded through a unique URL each time; this makes reloads pick up new code without a relogin.
import QtQuick 6.0
Item {
    Loader { source: Qt.resolvedUrl("Main.qml") + "?v=" + Date.now() }
}
