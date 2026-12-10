# Colab Sessions for GNOME

Your Google Colab runtimes in the GNOME top bar, on Ubuntu 22.04, 24.04 and 26.04 and any distribution with GNOME 42 to 50.

- See your running sessions, their hardware, and your compute unit balance and current usage rate.
- **New session** with one click (hardware set in Preferences), or **New session with…** CPU, T4, L4, G4, H100, A100, TPU v5e-1 or TPU v6e-1.
- **Stop** a session, or **Stop all sessions**.
- A **scripts folder**: pick a **startup script** that runs on every new session as soon as it is ready (for example installing LM Studio's llmster), and run any script in the folder on any session from its submenu. The output is saved to a log that the menu opens.
- **Stop all sessions when I log out or shut down** (on by default, a toggle in Preferences), so a forgotten runtime does not burn compute units overnight.
- **Open in browser** attaches the Colab web UI to a running session.

![Menu](docs/menu.png)

## How it works

Colab has no public REST API for personal accounts. Google's official [colab command line tool](https://github.com/googlecolab/google-colab-cli) (`google-colab-cli`) talks to the same backend as the web UI, does the Google sign-in in your browser and keeps the login in your keyring. This extension runs that tool for every action and reads its output:

| Menu | Runs |
|---|---|
| list, count | `colab sessions` (when the menu opens, and every 5 minutes by default) |
| balance | `colab usage` |
| New session | `colab new -s gnome-MMDD-HHMM [--gpu X \| --tpu X] [--high-mem]` |
| startup script / Run | `.py`, `.ipynb`: `colab exec -s NAME -f FILE --timeout 0`; `.sh`: sent to `colab exec` as a `%%bash` cell (needs no SSH key) |
| Stop / Stop all | `colab stop -s NAME` / `colab stop --all` (plus unnamed runtimes by endpoint) |
| Open in browser | `colab url -s NAME` |

The extension never sees your Google login. Script logs are in `~/.cache/colab-sessions/logs/`.

**Stop at log out / shut down:** GNOME Shell has no reliable hook for extensions at log out or power off, so the extension installs a tiny systemd user unit, `~/.config/systemd/user/colab-sessions-autostop.service`. It is "active" while the desktop session runs (`PartOf=graphical-session.target`); when the session ends (log out, restart, shut down) systemd stops it, which runs `colab stop --all` while the network and the keyring are still up. Turning the option off removes the unit without stopping anything. If the extension is removed, the unit does nothing. It cannot help after a power cut, a crash or a hard reset: Colab then keeps the runtime until its own idle limit.

## Install

### 1. The colab tool

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh    # if you do not have uv yet
uv tool install google-colab-cli
colab sessions                                     # first run: sign in with Google in the browser
```

It needs Python 3.12 or later; `uv` downloads one if the system has an older one (Ubuntu 22.04 has 3.10). On first use the menu also offers **Sign in to Google**.

### 2. The extension

| Ubuntu | GNOME Shell | Zip |
|---|---|---|
| 22.04 LTS | 42 | `colab-sessions-legacy.zip` (GNOME 42–44) |
| 24.04 LTS | 46 | `colab-sessions-modern.zip` (GNOME 45–50) |
| 26.04 LTS | 50 | `colab-sessions-modern.zip` (GNOME 45–50) |

```bash
scripts/build.sh                    # builds both zips into dist/
gnome-extensions install --force dist/colab-sessions-modern.zip   # or -legacy on 22.04
# log out and back in (Wayland), or Alt+F2 → r (X11)
gnome-extensions enable colabsessions@arda.com
```

Or `scripts/install-local.sh`, which picks the right zip for this machine. If `gnome-extensions install` fails with "Can't recursively copy directory", unzip by hand:

```bash
DIR=~/.local/share/gnome-shell/extensions/colabsessions@arda.com
rm -rf "$DIR" && mkdir -p "$DIR"
unzip -q dist/colab-sessions-modern.zip -d "$DIR"
glib-compile-schemas "$DIR/schemas"
```

## Preferences

- **Colab command line tool:** found automatically on `PATH` or in `~/.local/bin`; or set the path.
- **New sessions:** hardware for one-click sessions, high-RAM machine (Pro/Pro+), name prefix.
- **Scripts:** the folder, the startup script, and whether it runs automatically.
- **Compute units:** stop all sessions at log out / shut down (default on), the session count in the top bar, the background refresh interval.

## How it is built

```
extension.js, prefs.js, metadata.json   GNOME 45-50 sources (ESM)
lib/cli.js         pure helpers: CLI arguments, output parsers, the systemd unit text
lib/runner.js      runs the colab CLI asynchronously (Gio.Subprocess)
lib/autostop.js    installs / removes the systemd user unit
ui/indicator.js    the top bar icon and menu
scripts/make-legacy.py   converts the sources to legacy imports for GNOME 42-44 at build time
scripts/build.sh   builds the zips (legacy, modern, or one per Ubuntu release)
```

Same approach as the AI Assistant extension: one source tree; GNOME 42–44 gets it converted to `imports.*` when the zip is built. `scripts/build.sh ubuntu` writes one zip per Ubuntu release for extensions.gnome.org (`1.0.0 u22`, `1.0.0 u24`, `1.0.0 u26`).

## Development

```bash
gjs -m tests/run.js                 # unit tests (no display needed)
npm install && npx eslint .         # lint
python3 scripts/make-legacy.py --check
scripts/build.sh ubuntu             # the three per-Ubuntu zips
scripts/update-po.sh                # refresh po/colabsessions.pot and po/*.po
```

Testing: on GNOME 45–48 `dbus-run-session -- gnome-shell --nested --wayland`; on 49+ `dbus-run-session -- gnome-shell --devkit --wayland` or a VM.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE). The colab tool is Google's, under Apache-2.0, and is not bundled.

Not affiliated with, funded by, or associated with Google.
