#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Build the extension zips.
#   scripts/build.sh            -> dist/colab-sessions.zip (GNOME 45-50)
#   scripts/build.sh ubuntu     -> one zip per Ubuntu release, for uploading
#                                  to extensions.gnome.org one after another:
#        dist/colab-sessions-ubuntu-24.04-gnome-45-49.zip
#        dist/colab-sessions-ubuntu-26.04-gnome-50.zip
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
DOMAIN=colabsessions
TARGETS=("${@:-modern}")
read -r -a TARGETS <<< "${TARGETS[*]}"

stage() {
    local target="$1" versions suffix="" name="colab-sessions" out
    case "$target" in
        modern) versions='["45", "46", "47", "48", "49", "50"]' ;;
        ubuntu24) versions='["45", "46", "47", "48", "49"]'; suffix=u24; name=colab-sessions-ubuntu-24.04-gnome-45-49 ;;
        ubuntu26) versions='["50"]'; suffix=u26; name=colab-sessions-ubuntu-26.04-gnome-50 ;;
        *) echo "unknown target: $target" >&2; exit 1 ;;
    esac
    out="$DIST/stage-$target"
    rm -rf "$out"
    mkdir -p "$out/schemas" "$out/data/icons/hicolor/scalable/apps" "$out/locale"

    cp "$ROOT/extension.js" "$ROOT/prefs.js" "$out/"
    cp -r "$ROOT/lib" "$ROOT/ui" "$out/"
    # shell-version per target; each Ubuntu upload gets its own version-name
    # ("1.0.0 u24"). EGO allows only letters, digits, dots and spaces there.
    python3 - "$ROOT/metadata.json" "$out/metadata.json" "$versions" "$suffix" <<'PY'
import json, re, sys
src, dest, versions, suffix = sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), sys.argv[4]
meta = json.load(open(src))
meta['shell-version'] = versions
if suffix:
    meta['version-name'] = f"{meta['version-name']} {suffix}"
assert re.fullmatch(r'[a-zA-Z0-9 .]{1,16}', meta['version-name']), meta['version-name']
open(dest, 'w').write(json.dumps(meta, indent=2, ensure_ascii=False) + '\n')
PY
    cp "$ROOT/LICENSE" "$out/"
    cp "$ROOT/data/icons/hicolor/scalable/apps/colab-sessions-symbolic.svg" "$out/data/icons/hicolor/scalable/apps/"
    cp "$ROOT"/schemas/*.gschema.xml "$out/schemas/"
    for po in "$ROOT"/po/*.po; do
        [[ -e "$po" ]] || continue
        local lang
        lang="$(basename "$po" .po)"
        mkdir -p "$out/locale/$lang/LC_MESSAGES"
        msgfmt --check -o "$out/locale/$lang/LC_MESSAGES/$DOMAIN.mo" "$po"
    done

    mkdir -p "$DIST"
    rm -f "$DIST/$name.zip"
    (cd "$out" && zip -qr "$DIST/$name.zip" .)
    echo "built dist/$name.zip"
}

for t in "${TARGETS[@]}"; do
    if [[ "$t" == ubuntu ]]; then
        stage ubuntu24; stage ubuntu26
    else
        stage "$t"
    fi
done
