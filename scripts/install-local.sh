#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Build and install the right zip for this machine's GNOME Shell.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
major="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
target=modern
if (( major < 45 )); then target=legacy; fi
"$ROOT/scripts/build.sh" "$target"
gnome-extensions install --force "$ROOT/dist/colab-sessions-$target.zip"
echo "Installed for GNOME $major ($target). Log out and back in (Wayland) or press Alt+F2, r (X11), then:"
echo "  gnome-extensions enable colabsessions@arda.com"
