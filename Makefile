.PHONY: build install reload uninstall logs rows-helper
build:
	tsc -p src
install: build rows-helper
	kpackagetool6 --type=KWin/Script --install=./package 2>/dev/null || kpackagetool6 --type=KWin/Script --upgrade=./package
	kwriteconfig6 --file kwinrc --group Plugins --key kstripEnabled true
	qdbus6 org.kde.KWin /KWin reconfigure
reload:
	./tools/reload.sh
uninstall:
	kwriteconfig6 --file kwinrc --group Plugins --key kstripEnabled false
	qdbus6 org.kde.KWin /KWin reconfigure
	kpackagetool6 --type=KWin/Script --remove=kstrip
logs:
	journalctl --user -f -o cat | grep --line-buffered kstrip
rows-helper:
	install -m755 tools/kstrip-rows.sh ~/.local/bin/kstrip-rows
	printf '[Desktop Entry]\nType=Application\nName=kstrip rows helper\nExec=%s/.local/bin/kstrip-rows --login\nX-KDE-autostart-phase=2\nNoDisplay=true\n' "$$HOME" > ~/.config/autostart/kstrip-rows.desktop
	pkill -x kstrip-rows || true
	nohup ~/.local/bin/kstrip-rows >/dev/null 2>&1 &
