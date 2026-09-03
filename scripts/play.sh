#!/usr/bin/env bash
#
# Play the game — one command from a fresh clone to a running match on macOS and
# Linux. Every step is skipped when it is already done, so this is also the
# everyday "start the game" command, not just a first-run installer.
#
#   ./scripts/play.sh          play
#   ./scripts/play.sh shell    boot the ?shell=1 path, the one the iOS build uses
#
# Windows has its own copy: scripts\play.cmd.
#
# Nothing is installed behind your back: a missing prerequisite is named, with
# the exact command for your system, and installed only if you say yes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# vite is pinned to 4000 with strictPort, so this is not a knob.
PORT=4000
URL="http://localhost:$PORT/"
if [ "${1:-}" = "shell" ]; then URL="http://localhost:$PORT/?shell=1"; fi

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
die()  { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# y/N. A launcher started from a desktop icon may have no terminal to ask in;
# there the answer is no, and the caller reports what to run by hand.
ask() {
    local reply
    if [ ! -t 0 ]; then
        warn "  (no terminal to ask in — skipping)"
        return 1
    fi
    read -r -p "$1 [y/N] " reply
    case "$reply" in [yY] | [yY][eE][sS]) return 0 ;; *) return 1 ;; esac
}

have() { command -v "$1" >/dev/null 2>&1; }

open_url() {
    if have open; then open "$1"
    elif have xdg-open; then xdg-open "$1"
    else warn "Open this in your browser: $1"
    fi
}

# The one install line that works on this machine, or empty when the package
# manager is one we do not know how to drive.
ffmpeg_install_cmd() {
    if have brew; then echo "brew install ffmpeg"
    elif have apt-get; then echo "sudo apt-get install -y ffmpeg"
    elif have dnf; then echo "sudo dnf install -y ffmpeg"
    elif have pacman; then echo "sudo pacman -S --noconfirm ffmpeg"
    elif have zypper; then echo "sudo zypper install -y ffmpeg"
    elif have apk; then echo "sudo apk add ffmpeg"
    fi
}

port_is_open() {
    # bash's own /dev/tcp, so this needs no netstat, lsof or nc.
    (exec 3<>"/dev/tcp/127.0.0.1/$PORT") >/dev/null 2>&1
}

# ------------------------------------------------------------------ bun
if ! have bun; then
    bold "bun is required (it runs the dev server and the asset import)."
    if ask "  Install it now with: curl -fsSL https://bun.sh/install | bash"; then
        curl -fsSL https://bun.sh/install | bash
        export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
        export PATH="$BUN_INSTALL/bin:$PATH"
    fi
    have bun || die "bun not on PATH. Install it (https://bun.sh) and run this again."
fi

# --------------------------------------------------------------- ffmpeg
# Only the soundtrack and the intro clip depend on it, and only during the
# first import — so it is offered, never demanded.
if [ ! -e gameres-export/ra2.mix ] && ! have ffmpeg; then
    bold "ffmpeg is missing. Without it the game plays, but with no music and no intro video."
    cmd="$(ffmpeg_install_cmd)"
    if [ -z "$cmd" ]; then
        warn "  Install ffmpeg with your package manager and re-run to get the music."
    elif ask "  Install it now with: $cmd"; then
        eval "$cmd"
    else
        warn "  Carrying on without music. Run \`$cmd\` and re-run this script to add it."
    fi
fi

# --------------------------------------------------------------- assets
# ra2.mix is the last big file the import copies, so its presence means a run
# that finished rather than one that died halfway.
if [ ! -e gameres-export/ra2.mix ]; then
    bold "First run: importing the game from your own Red Alert 2 install."
    if ! RETAIL="$(bun scripts/detect-retail.ts)"; then
        die "No install found. Set RA2_RETAIL_DIR to the folder that holds ra2.mix and run this again."
    fi
    echo "  found: $RETAIL"
    (cd redalert2 && bun install)
    RA2_RETAIL_DIR="$RETAIL" bun scripts/prepare-gameres.ts
    bold "Import done — everything lives in gameres-export/ and never leaves this machine."
fi

# ----------------------------------------------------------------- deps
if [ ! -e redalert2/node_modules/vite/package.json ]; then
    bold "Installing web dependencies..."
    (cd redalert2 && bun install)
fi

# ---------------------------------------------------------------- serve
if port_is_open; then
    echo "Port $PORT already has a server — opening the browser only."
    open_url "$URL"
    exit 0
fi

# Open the browser as soon as the port answers; vite holds this shell.
(
    for ((i = 0; i < 180; i++)); do
        if port_is_open; then open_url "$URL"; break; fi
        sleep 0.5
    done
) &

bold "Serving $ROOT/redalert2 at $URL"
echo "Press Ctrl+C to stop the server."
cd redalert2
# Plain HTTP: localhost is still a secure context, so SharedArrayBuffer keeps
# working, and the player is not asked to trust a self-signed certificate.
export RA2_HTTP=1
exec bun --bun vite
