#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Build the release assets of the Colab Sessions app into dist/:
#   colab-sessions-app.tar.gz        used by install.sh
#   install.sh                       the curl | bash installer
#   colab-sessions_<version>_all.deb Ubuntu 24.04 and 26.04
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
VERSION="$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" "$ROOT/app/config.js")"
mkdir -p "$DIST"

stage="$DIST/stage-tar/colab-sessions-app"
rm -rf "$DIST/stage-tar"
mkdir -p "$stage/scripts"
cp -r "$ROOT/app" "$stage/"
cp "$ROOT/scripts/install-app.sh" "$stage/scripts/"
cp "$ROOT/LICENSE" "$stage/"
tar -czf "$DIST/colab-sessions-app.tar.gz" -C "$DIST/stage-tar" colab-sessions-app
cp "$ROOT/scripts/install.sh" "$DIST/install.sh"
echo "built dist/colab-sessions-app.tar.gz and dist/install.sh"

stage="$DIST/stage-deb"
deb="$DIST/colab-sessions_${VERSION}_all.deb"
rm -rf "$stage"
"$ROOT/scripts/install-app.sh" --prefix /usr --destdir "$stage" >/dev/null
mkdir -p "$stage/DEBIAN" "$stage/usr/share/doc/colab-sessions"
cp "$ROOT/LICENSE" "$stage/usr/share/doc/colab-sessions/copyright"
cat > "$stage/DEBIAN/control" <<CONTROL
Package: colab-sessions
Version: $VERSION
Architecture: all
Maintainer: wwardaww <https://github.com/wwardaww>
Section: gnome
Priority: optional
Homepage: https://github.com/wwardaww/colab-extension
Depends: gjs (>= 1.80)
Installed-Size: $(du -sk "$stage/usr" | cut -f1)
Description: Google Colab sessions for the GNOME top bar
 A small D-Bus service for the "Colab Sessions" GNOME Shell extension. It
 lists, creates and stops Google Colab sessions through Google's colab
 command line tool (google-colab-cli, installed separately), runs scripts
 on them and can stop them all when the desktop session ends.
CONTROL
find "$stage" -type d -exec chmod 755 {} +
find "$stage/usr" -type f -exec chmod 644 {} +
chmod 755 "$stage/usr/bin/colab-sessions"
dpkg-deb --root-owner-group --build "$stage" "$deb" >/dev/null
echo "built ${deb#"$ROOT/"}"
