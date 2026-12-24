#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Build and install the right zip for this machine's GNOME Shell.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
major="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
if (( major < 45 )); then echo "GNOME $major is not supported (45 or later: Ubuntu 24.04, 26.04)." >&2; exit 1; fi
"$ROOT/scripts/build.sh"
gnome-extensions install --force "$ROOT/dist/colab-sessions.zip"
echo "Installed for GNOME $major. Log out and back in (Wayland) or press Alt+F2, r (X11), then:"
echo "  gnome-extensions enable colabsessions@arda.com"
