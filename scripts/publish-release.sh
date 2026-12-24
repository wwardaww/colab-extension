#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Publish the GitHub release for the current app version. CI runs this on
# every push to main, after scripts/build-app.sh and scripts/build.sh ubuntu.
#
#   scripts/publish-release.sh            publish (needs gh and GH_TOKEN)
#   scripts/publish-release.sh --dry-run  only print what it would do
#
# The version is VERSION in app/config.js; the tag drops a trailing ".0"
# (2.0.0 -> 2.0). A new version gets a new release with its CHANGES.md
# section; the same version refreshes the existing release (tag moved,
# assets replaced, text kept). install.sh downloads
# releases/latest/download/colab-sessions-app.tar.gz, so the asset names
# must not change.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
DRY_RUN=0
[[ "${1:-}" == --dry-run ]] && DRY_RUN=1

run() {
    if (( DRY_RUN )); then
        printf 'would run:'; printf ' %q' "$@"; printf '\n'
    else
        "$@"
    fi
}

VERSION="$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" "$ROOT/app/config.js")"
[[ -n "$VERSION" ]] || { echo "no VERSION in app/config.js" >&2; exit 1; }
TAG="${VERSION%.0}"

ASSETS=(
    "$DIST/install.sh"
    "$DIST/colab-sessions-app.tar.gz"
    "$DIST/colab-sessions_${VERSION}_all.deb"
)
for f in "${ASSETS[@]}"; do
    [[ -f "$f" ]] || { echo "missing ${f#"$ROOT/"}; run scripts/build-app.sh first" >&2; exit 1; }
done
for f in "$DIST"/colab-sessions-ubuntu-*.zip; do
    [[ -f "$f" ]] && ASSETS+=("$f")
done

REPO="${GITHUB_REPOSITORY:-wwardaww/colab-extension}"
SHA="${GITHUB_SHA:-$(git -C "$ROOT" rev-parse HEAD)}"
echo "version $VERSION, tag $TAG, commit $SHA"

notes() {
    local section
    section="$(awk -v v="$VERSION" '
        /^## / { if (found) exit; split($0, w, " "); if (w[2] == v) { found = 1; next } }
        found' "$ROOT/CHANGES.md" | sed '/./,$!d')"
    if [[ -n "${section//[[:space:]]/}" ]]; then
        printf '%s\n' "$section"
    else
        printf 'See [CHANGES.md](https://github.com/%s/blob/main/CHANGES.md).\n' "$REPO"
    fi
    cat <<NOTES

## Install

You need the extension and the app it talks to.

**Extension:** from extensions.gnome.org, or the \`colab-sessions-ubuntu-*.zip\` files below with \`gnome-extensions install --force <zip>\`.

**App, one line, any distribution, no root:**
\`\`\`bash
curl -fsSL https://github.com/$REPO/releases/latest/download/install.sh | bash
\`\`\`

**App on Ubuntu 24.04 and 26.04 (.deb):** download \`colab-sessions_${VERSION}_all.deb\` below, then run:
\`\`\`bash
sudo apt install ./colab-sessions_${VERSION}_all.deb
\`\`\`

The app uses Google's colab tool: \`uv tool install google-colab-cli\`.
NOTES
}

if gh api "repos/$REPO/releases/tags/$TAG" >/dev/null 2>&1; then
    echo "release $TAG exists: moving the tag to $SHA and replacing the assets"
    run gh api -X PATCH "repos/$REPO/git/refs/tags/$TAG" -f sha="$SHA" -F force=true --silent
    run gh release upload "$TAG" "${ASSETS[@]}" --repo "$REPO" --clobber
    run gh release edit "$TAG" --repo "$REPO" --draft=false --prerelease=false --latest
else
    echo "new release $TAG"
    notes_file="$(mktemp)"
    notes > "$notes_file"
    if (( DRY_RUN )); then
        echo "--- release notes ---"; cat "$notes_file"; echo "---"
    fi
    if gh api "repos/$REPO/git/ref/tags/$TAG" >/dev/null 2>&1; then
        run gh api -X PATCH "repos/$REPO/git/refs/tags/$TAG" -f sha="$SHA" -F force=true --silent
    fi
    run gh release create "$TAG" "${ASSETS[@]}" --repo "$REPO" --target "$SHA" \
        --title "Colab Sessions $VERSION" --notes-file "$notes_file" --latest
    rm -f "$notes_file"
fi
