#!/usr/bin/env bash
#
# Put a "play the game" icon on the desktop, pointing at scripts/play.sh in THIS
# clone — so the first click does the whole first run and every click after that
# just starts the game.
#
#   ./scripts/install-desktop-shortcut.sh
#
# macOS gets a small .app bundle: a real icon in Finder and the Dock, whose
# executable opens play.sh in Terminal, because the launcher asks questions and
# the dev server prints to a console. Linux gets a .desktop entry with
# Terminal=true, for the same reason.
#
# Idempotent — re-run it to repoint the icon after moving the clone.
# Windows has its own: scripts\install-desktop-shortcut.ps1.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Kept out of the ${:-} default on purpose: bash quote-processes that word, so
# the apostrophe in "Yuri's" would open a quote that never closes.
DEFAULT_NAME="Red Alert 2 - Yuri's Revenge"
NAME="${SHORTCUT_NAME:-$DEFAULT_NAME}"
# A localised desktop folder is the norm outside en_US, and only xdg-user-dir
# knows its name; $HOME/Desktop is the fallback when it is not installed.
if [ -n "${SHORTCUT_DEST:-}" ]; then
    DESKTOP="$SHORTCUT_DEST"
elif command -v xdg-user-dir >/dev/null 2>&1; then
    DESKTOP="$(xdg-user-dir DESKTOP)"
else
    DESKTOP="$HOME/Desktop"
fi
# The one icon this repo owns; the retail "Y" logo is ripped from gamemd.exe on
# Windows only, where a retail install is the norm.
ICON_SRC="$ROOT/ios/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
LAUNCHER="$ROOT/scripts/play.sh"

die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

[ -f "$LAUNCHER" ] || die "launcher missing: $LAUNCHER"
chmod +x "$LAUNCHER"
[ -d "$DESKTOP" ] || die "no desktop directory at $DESKTOP (set SHORTCUT_DEST)"

# ----------------------------------------------------------------- macOS
if [ "$(uname -s)" = "Darwin" ]; then
    APP="$DESKTOP/$NAME.app"
    rm -rf "$APP"
    mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

    cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>$NAME</string>
	<key>CFBundleIdentifier</key><string>dev.ra2yr.launcher</string>
	<key>CFBundleExecutable</key><string>play</string>
	<key>CFBundleIconFile</key><string>app.icns</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
</dict>
</plist>
PLIST

    # Terminal, not a direct exec: the launcher asks before installing anything
    # and the dev server's log is the only place a failure shows.
    cat > "$APP/Contents/MacOS/play" <<LAUNCH
#!/bin/sh
exec open -a Terminal "$LAUNCHER"
LAUNCH
    chmod +x "$APP/Contents/MacOS/play"

    if have sips && have iconutil && [ -f "$ICON_SRC" ]; then
        iconset="$(mktemp -d)/app.iconset"
        mkdir -p "$iconset"
        # iconutil accepts only these names, and wants both scales of each size.
        for pair in "16 icon_16x16" "32 icon_16x16@2x" "32 icon_32x32" "64 icon_32x32@2x" \
                    "128 icon_128x128" "256 icon_128x128@2x" "256 icon_256x256" \
                    "512 icon_256x256@2x" "512 icon_512x512" "1024 icon_512x512@2x"; do
            px="${pair%% *}"; out="${pair##* }"
            sips -z "$px" "$px" "$ICON_SRC" --out "$iconset/$out.png" >/dev/null
        done
        iconutil -c icns "$iconset" -o "$APP/Contents/Resources/app.icns"
        rm -rf "$(dirname "$iconset")"
    else
        printf '\033[33m%s\033[0m\n' "no sips/iconutil or no $ICON_SRC — the app gets the generic icon"
    fi

    # Finder caches a bundle's icon by mtime; touching it forces a re-read.
    touch "$APP"
    echo "shortcut: $APP"
    echo "  target: $LAUNCHER"
    exit 0
fi

# ----------------------------------------------------------------- Linux
APPS="$HOME/.local/share/applications"
mkdir -p "$APPS"
ENTRY="$APPS/ra2yr.desktop"

# Exec takes a command line, so a path with spaces has to be quoted inside it.
cat > "$ENTRY" <<DESKTOP
[Desktop Entry]
Type=Application
Version=1.0
Name=$NAME
Comment=Red Alert 2 + Yuri's Revenge in the browser, served from this clone
Exec="$LAUNCHER"
Path=$ROOT
Icon=$ICON_SRC
Terminal=true
Categories=Game;StrategyGame;
DESKTOP
chmod +x "$ENTRY"
cp "$ENTRY" "$DESKTOP/ra2yr.desktop"
chmod +x "$DESKTOP/ra2yr.desktop"

# GNOME refuses to run a .desktop file on the desktop until it is marked
# trusted; other desktops ignore the flag.
if have gio; then
    gio set "$DESKTOP/ra2yr.desktop" metadata::trusted true 2>/dev/null || true
fi
if have update-desktop-database; then
    update-desktop-database "$APPS" 2>/dev/null || true
fi

echo "shortcut: $DESKTOP/ra2yr.desktop"
echo "menu:     $ENTRY"
echo "  target: $LAUNCHER"
