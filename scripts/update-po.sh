#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Refresh po/colabsessions.pot and merge it into every po/*.po.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ --add-comments=Translators \
    --package-name=colabsessions --output=po/colabsessions.pot \
    extension.js prefs.js lib/*.js ui/*.js
for po in po/*.po; do
    [[ -e "$po" ]] || continue
    msgmerge --quiet --update --backup=none "$po" po/colabsessions.pot
done
echo "updated po/colabsessions.pot"
