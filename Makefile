.PHONY: build install reload uninstall logs
build:
	tsc -p src
	node tools/gen-config.js
install reload:
	./tools/reload.sh
uninstall:
	kwriteconfig6 --file kwinrc --group Plugins --key kontinuumEnabled false
	qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript kontinuum || true
	pkill -x kontinuumd || true
	rm -rf ~/.local/share/kwin/scripts/kontinuum ~/.local/bin/kontinuumd ~/.config/autostart/kontinuumd.desktop
logs:
	journalctl --user -f -o cat | grep --line-buffered kontinuum
