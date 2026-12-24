#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# End-to-end test of the app's D-Bus interface with the fake colab CLI, on
# a private session bus and with private config/cache folders, so it
# touches nothing of the user's: dbus-run-session -- tests/service-test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${COLAB_SESSIONS_TEST_INNER:-}" ]]; then
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    mkdir -m 700 "$tmp/runtime"
    exec env -u DBUS_SESSION_BUS_ADDRESS COLAB_SESSIONS_TEST_INNER=1 \
        XDG_CONFIG_HOME="$tmp/config" XDG_CACHE_HOME="$tmp/cache" XDG_RUNTIME_DIR="$tmp/runtime" \
        FAKE_COLAB_STATE="$tmp/fake" FAKE_COLAB_DELAY=1 COLAB_SESSIONS_COLAB="$ROOT/tests/fake-colab" \
        TEST_TMP="$tmp" dbus-run-session -- "$0"
fi

NAME=io.github.wwardaww.ColabSessions
OPATH=/io/github/wwardaww/ColabSessions
IFACE=io.github.wwardaww.ColabSessions1
call() { gdbus call --session --dest $NAME --object-path $OPATH --method "$@"; }
get() { call org.freedesktop.DBus.Properties.Get $IFACE "$1"; }
set_() { call org.freedesktop.DBus.Properties.Set $IFACE "$1" "$2" >/dev/null; }
fail() { echo "FAIL: $*"; exit 1; }
check() { [[ "$2" == *"$3"* ]] || fail "$1: expected '$3' in '$2'"; echo "ok $1"; }

gjs -m "$ROOT/app/main.js" &
APP=$!
trap 'kill $APP 2>/dev/null' EXIT
for _ in $(seq 50); do get Version >/dev/null 2>&1 && break; sleep 0.1; done
sleep 1

check version "$(get Version)" "2.0.0"
check status "$(get Status)" "'ready'"
check balance "$(get Balance)" "2987.5"
check empty "$(get Sessions)" "@aa{sv} []"

mkdir -p "$TEST_TMP/scripts"
echo 'echo hello from setup' > "$TEST_TMP/scripts/setup.sh"
echo 'print(1)' > "$TEST_TMP/scripts/train.py"
set_ ScriptsFolder "<'$TEST_TMP/scripts'>"
set_ StartupScript "<'setup.sh'>"
set_ DefaultAccelerator "<'g4'>"
sleep 0.5
check scripts "$(get Scripts)" "['setup.sh', 'train.py']"
check accelerator "$(get DefaultAccelerator)" "'G4'"
check saved "$(cat "$XDG_CONFIG_HOME/colab-sessions/settings.json")" '"StartupScript": "setup.sh"'
check autostop-unit "$(cat "$XDG_CONFIG_HOME/systemd/user/colab-sessions-autostop.service")" "stop --all"

name="$(call $IFACE.NewSession "''" | sed "s/^('\(.*\)',)$/\1/")"
check creating "$(get Sessions)" "'state': <'creating'>"
sleep 3
sessions="$(get Sessions)"
check created "$sessions" "'name': <'$name'>"
check hardware "$sessions" "'hardware': <'G4'>"
log="$(ls "$XDG_CACHE_HOME"/colab-sessions/logs/*setup.sh.log)"
check startup-script "$(cat "$log")" "hello from setup"

log="$(call $IFACE.RunScript "$name" "train.py")"
sleep 1
check run-script "$(cat "$(echo "$log" | sed "s/^('\(.*\)',)$/\1/")")" "print(1)"
check url "$(call $IFACE.GetBrowserUrl "$name")" "fake=$name"
check bad-session "$(call $IFACE.StopSession nope 2>&1 || true)" "no session nope"

call $IFACE.StopAllSessions >/dev/null
sleep 1.5
check stopped "$(get Sessions)" "@aa{sv} []"

set_ StopOnLogout "<false>"
sleep 0.5
[[ ! -e "$XDG_CONFIG_HOME/systemd/user/colab-sessions-autostop.service" ]] || fail "autostop unit not removed"
echo "ok autostop-removed"
echo "all passed"
