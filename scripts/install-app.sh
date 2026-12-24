#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Install the Colab Sessions app, the D-Bus service the extension talks to.
#
#   scripts/install-app.sh                    for this user, into ~/.local
#   sudo scripts/install-app.sh --prefix /usr system wide
#   scripts/install-app.sh --uninstall        remove the user install
#   --destdir DIR                             stage into DIR (packaging)
#
# Layout under PREFIX:
#   share/colab-sessions/app/   the app (GJS sources and the D-Bus interface)
#   bin/colab-sessions          launcher
#   share/dbus-1/services/      D-Bus service, so the extension can start it
set -euo pipefail
command -v gjs >/dev/null || { echo "Colab Sessions needs gjs (package gjs on Ubuntu)." >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_ID=io.github.wwardaww.ColabSessions
UNIT=colab-sessions-autostop.service
PREFIX="$HOME/.local"
DESTDIR=""
UNINSTALL=0
while (( $# )); do
    case "$1" in
        --prefix) PREFIX="$2"; shift 2 ;;
        --destdir) DESTDIR="$2"; shift 2 ;;
        --uninstall) UNINSTALL=1; shift ;;
        *) echo "unknown option: $1" >&2; exit 1 ;;
    esac
done

BASE="$DESTDIR$PREFIX"
SHARE="$BASE/share/colab-sessions"
LAUNCHER="$BASE/bin/colab-sessions"
SERVICE="$BASE/share/dbus-1/services/$APP_ID.service"

if (( UNINSTALL )); then
    # Remove the log out unit without running its stop command: first make
    # the stop a no-op, then stop and delete it.
    unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$UNIT"
    if [[ -f "$unit" ]]; then
        sed -i 's|^ExecStop=.*|ExecStop=/bin/true|' "$unit"
        systemctl --user daemon-reload || true
        systemctl --user disable --now "$UNIT" || true
        rm -f "$unit"
        systemctl --user daemon-reload || true
    fi
    gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.GetNameOwner "$APP_ID" >/dev/null 2>&1 \
        && pkill -f "$SHARE/app/main.js" || true
    rm -rf "$SHARE"
    rm -f "$LAUNCHER" "$SERVICE"
    echo "Removed Colab Sessions from $PREFIX"
    exit 0
fi

rm -rf "$SHARE"
mkdir -p "$SHARE/app" "$BASE/bin" "$BASE/share/dbus-1/services"
cp "$ROOT"/app/*.js "$ROOT"/app/*.xml "$SHARE/app/"
cp "$ROOT/LICENSE" "$SHARE/"

cat > "$LAUNCHER" <<SH
#!/bin/sh
export COLAB_SESSIONS_LAUNCHER="$PREFIX/bin/colab-sessions"
exec gjs -m "$PREFIX/share/colab-sessions/app/main.js" "\$@"
SH
chmod 755 "$LAUNCHER"

cat > "$SERVICE" <<SVC
[D-BUS Service]
Name=$APP_ID
Exec=$PREFIX/bin/colab-sessions --gapplication-service
SVC

echo "Installed Colab Sessions into $PREFIX"
if ! command -v colab >/dev/null && [[ ! -x "$HOME/.local/bin/colab" ]]; then
    echo "It needs Google's colab tool too: uv tool install google-colab-cli"
fi
