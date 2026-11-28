.PHONY: build install reload uninstall logs rows-helper
build:
	tsc -p src
install: build rows-helper
	kpackagetool6 --type=KWin/Script --install=./package 2>/dev/null || kpackagetool6 --type=KWin/Script --upgrade=./package
	kwriteconfig6 --file kwinrc --group Plugins --key kontinuumEnabled true
	qdbus6 org.kde.KWin /KWin reconfigure
reload:
	./tools/reload.sh
uninstall:
	kwriteconfig6 --file kwinrc --group Plugins --key kontinuumEnabled false
	qdbus6 org.kde.KWin /KWin reconfigure
	kpackagetool6 --type=KWin/Script --remove=kontinuum
logs:
	journalctl --user -f -o cat | grep --line-buffered kontinuum
rows-helper:
	install -m755 tools/kontinuumd.sh ~/.local/bin/kontinuumd
	printf '[Desktop Entry]\nType=Application\nName=Kontinuum helper\nExec=%s/.local/bin/kontinuumd --login\nX-KDE-autostart-phase=2\nNoDisplay=true\n' "$$HOME" > ~/.config/autostart/kontinuumd.desktop
	pkill -x kontinuumd || true
	nohup ~/.local/bin/kontinuumd >/dev/null 2>&1 &
