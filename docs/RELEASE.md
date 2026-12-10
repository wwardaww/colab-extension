# Releasing to extensions.gnome.org (EGO)

## Identity (do not change after the first upload)

| What | Value |
|---|---|
| UUID | `colabsessions@arda.com` |
| Settings schema | `org.gnome.shell.extensions.colabsessions` |
| Gettext domain | `colabsessions` |

**Logo on the extension page:** upload `docs/logo/colab-sessions-logo-256.png` as the extension icon on extensions.gnome.org (SVG master: `docs/logo/colab-sessions-logo.svg`, 512 px: `docs/logo/colab-sessions-logo-512.png`). The name and logo use no Google marks.

## Build

```sh
scripts/build.sh ubuntu
```

Upload these one after another, in this order, as separate versions; EGO serves each user the one whose `shell-version` matches:

1. `dist/colab-sessions-ubuntu-24.04-gnome-45-49.zip` (version-name `1.0.0 u24`)
2. `dist/colab-sessions-ubuntu-26.04-gnome-50.zip` (`1.0.0 u26`)

GNOME 44 and older (Ubuntu 22.04) are not supported.

The 24.04 and 26.04 zips contain the same code; only `shell-version` differs. `version-name` comes from `metadata.json`; bump it and add a section to `CHANGES.md` for a new version.

## Before uploading

1. `npx eslint .` and `gjs -m tests/run.js` (CI runs these).
2. Install each zip on a real session and click through: the list, a CPU session started and stopped, a startup script, Preferences, the autostop toggle (`systemctl --user status colab-sessions-autostop.service` appears and disappears), lock and unlock, disable.
3. `journalctl -f -o cat /usr/bin/gnome-shell` shows no errors from the extension.

## Notes for the reviewer

Paste this into the upload's notes field:

> The extension is a front end for Google's official `colab` command line tool (google-colab-cli, Apache-2.0, installed separately by the user; not bundled). Every action runs that tool with `Gio.Subprocess` (async, never blocking the shell): `colab sessions` when the menu opens and on a timer the user can turn off, and `new`, `stop`, `exec`, `url`, `usage` when the user clicks. The tool does the Google sign-in and keeps the token in the keyring; the extension never reads it.
>
> "Stop all sessions when I log out or shut down" (a preference, on by default, explained in the description) writes `~/.config/systemd/user/colab-sessions-autostop.service` and enables it with `systemctl --user`. The unit runs `colab stop --all` when `graphical-session.target` stops, because GNOME Shell offers no reliable hook at log out or power off and an idle Colab runtime keeps costing the user money. Turning the preference off, or disabling the extension, removes the unit (its stop command is first replaced with /bin/true so that removing it stops nothing). If the extension folder is deleted without disabling, the unit's stop command checks for the folder and does nothing.
>
> `session-modes` includes `unlock-dialog` so that a session being created or a script being run is still followed after unlocking; the top bar icon is hidden while the screen is locked, and the extension has no keybindings.
>
> On disable it removes the indicator, its timers and signal handlers, the autostop unit, and kills the read-only colab commands it started. A running `colab new` or script is left to finish, because killing `colab new` halfway can leave a billed runtime with no local record.
