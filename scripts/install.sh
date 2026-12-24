#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# One-line installer for the Colab Sessions app, published as a release asset:
#
#   curl -fsSL https://github.com/wwardaww/colab-extension/releases/latest/download/install.sh | bash
#
# Installs for the current user into ~/.local (no root). Pass --uninstall to
# remove it again. On Ubuntu the .deb from the same release works as well.
set -euo pipefail
URL="${COLAB_SESSIONS_TARBALL:-https://github.com/wwardaww/colab-extension/releases/latest/download/colab-sessions-app.tar.gz}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo "Downloading $URL"
curl -fsSL "$URL" -o "$tmp/app.tar.gz"
tar -xzf "$tmp/app.tar.gz" -C "$tmp"
"$tmp/colab-sessions-app/scripts/install-app.sh" "$@"
echo "Done. The Colab Sessions extension finds the app by itself; open its top bar menu again."
