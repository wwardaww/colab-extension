# Colab Sessions for GNOME

Your Google Colab runtimes in the GNOME top bar, on Ubuntu 22.04, 24.04 and 26.04 and any distribution with GNOME 42 to 50.

Click the cloud icon in the top bar: you see your running sessions, their hardware and your compute unit balance. Start a new session with one click, stop one or all of them, and let a startup script from your own scripts folder set up every new session. When you log out or shut down, all sessions are stopped, so a forgotten runtime does not burn compute units overnight.

| Menu | Preferences |
|---|---|
| ![Menu](docs/menu.png) | ![Preferences](docs/preferences.png) |

## Install

Colab Sessions has two parts:

- Google's official **colab command line tool** (`google-colab-cli`), which talks to Colab, does the Google sign-in and keeps your login.
- The **GNOME Shell extension**, which runs that tool for you from the top bar.

### 1. The colab tool

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh    # if you do not have uv yet
uv tool install google-colab-cli
colab sessions                                     # first run: sign in with Google in the browser
```

It needs Python 3.12 or later; `uv` downloads one when the system has an older one (Ubuntu 22.04 has 3.10). If you skip the sign-in here, the extension's menu offers **Sign in to Google**.

### 2. The extension

**From a release zip:**

| Ubuntu | GNOME Shell | Zip |
|---|---|---|
| 22.04 LTS | 42 | `colab-sessions-legacy.zip` (GNOME 42–44) |
| 24.04 LTS | 46 | `colab-sessions-modern.zip` (GNOME 45–50) |
| 26.04 LTS | 50 | `colab-sessions-modern.zip` (GNOME 45–50) |

```bash
gnome-extensions install --force colab-sessions-modern.zip   # or -legacy on 22.04
# log out and back in (Wayland), or Alt+F2 → r (X11)
gnome-extensions enable colabsessions@arda.com
```

**Manual install (unzip):** if you unzip instead of using `gnome-extensions install`, the folder name must be the extension id, and you have to compile the settings schema yourself:

```bash
DIR=~/.local/share/gnome-shell/extensions/colabsessions@arda.com
rm -rf "$DIR" && mkdir -p "$DIR"
unzip -q colab-sessions-modern.zip -d "$DIR"   # or -legacy on 22.04
glib-compile-schemas "$DIR/schemas"
# log out and back in (Wayland), or Alt+F2 → r (X11)
gnome-extensions enable colabsessions@arda.com
```

**From source:** `scripts/install-local.sh` builds and installs the right zip for your GNOME version.

## Features

- **Session list** in the top bar menu: name, hardware, and runtimes that have no local record (started elsewhere), with your compute unit balance and current usage per hour. The number of running sessions shows next to the icon (can be turned off).
- **New session** with one click, on the hardware you set in Preferences, or **New session with…** CPU, T4, L4, G4, H100, A100, TPU v5e-1 or TPU v6e-1. Optional high-RAM machine (Pro/Pro+). Sessions are named like `gnome-1210-0415`. A creation that hangs can be cancelled from the menu.
- **Stop** a session from its submenu, or **Stop all sessions**.
- **Scripts folder:** every `.py`, `.ipynb` and `.sh` file in it shows up in each session's submenu as "Run …". Pick one as the **startup script** and it runs on every new session as soon as the session is ready (for example to install LM Studio's llmster and pull a model). The output goes to a log that the menu opens; a notification says when the script finished or failed.
- **Stop all sessions when I log out or shut down** (Preferences, on by default).
- **Open in browser** attaches the Colab web UI to a running session.
- Translations: Turkish. Corrections and new translations are welcome (`po/`).

### What runs what

Colab has no public REST API for personal accounts, so every action goes through the colab tool:

| Menu | Runs |
|---|---|
| session list, count | `colab sessions` (when the menu opens, and every 5 minutes by default) |
| balance | `colab usage` |
| New session | `colab new -s NAME [--gpu X \| --tpu X] [--high-mem]` |
| Run / startup script | `.py`, `.ipynb`: `colab exec -s NAME -f FILE --timeout 0`; `.sh`: sent to `colab exec` as a `%%bash` cell (needs no SSH key) |
| Stop / Stop all | `colab stop -s NAME` / `colab stop --all` (plus unnamed runtimes by endpoint) |
| Open in browser | `colab url -s NAME` |

A notebook runs in the session's kernel, and the results are written next to it as `NAME_output.ipynb`. You can continue by hand afterwards: `colab ssh -s NAME` for a shell (files and background processes are still there), `colab repl -s NAME` for the same Python kernel with its variables.

The notebook has to be on your computer: the colab tool cannot list or run notebooks from Google Drive. Keep them in the scripts folder, or sync a Drive folder to your computer (rclone, GNOME Online Accounts) and pick that as the scripts folder.

### Stop at log out and shut down

GNOME Shell has no reliable hook for extensions at log out or power off, so the extension installs a tiny systemd user unit, `~/.config/systemd/user/colab-sessions-autostop.service`. It is "active" while your desktop session runs (`PartOf=graphical-session.target`). When the session ends (log out, restart, shut down), systemd stops it, which runs `colab stop --all` while the network and the keyring are still up.

- Turning the option off removes the unit without stopping anything.
- If the extension is removed, the unit does nothing.
- It cannot help after a power cut, a crash or a hard reset: Colab then keeps the runtime until its own limit.

## Privacy

- The extension never sees your Google login: the colab tool does the sign-in and keeps the token in your keyring.
- Requests go only to Google Colab, through the colab tool, and only for what you click, plus the session list refresh (turn it off with a refresh interval of 0).
- Your scripts are read only when they run on a session. Script output is saved in `~/.cache/colab-sessions/logs/`.
- No telemetry.

## How it is built

```
extension.js, prefs.js, metadata.json   GNOME 45-50 sources (ESM)
lib/cli.js         pure helpers: colab arguments, output parsers, the systemd unit text
lib/runner.js      runs the colab tool asynchronously (Gio.Subprocess), lists the scripts folder
lib/autostop.js    installs and removes the systemd user unit
ui/indicator.js    the top bar icon and menu
schemas/  po/  data/icons/  docs/
scripts/           build.sh, install-local.sh, make-legacy.py, update-po.sh
```

One source tree, like the AI Assistant extension: for GNOME 42–44 the zip gets the same sources converted to legacy `imports.*` by `scripts/make-legacy.py` when it is built.

## Development

```bash
gjs -m tests/run.js                       # unit tests (no display needed)
npm install && npx eslint .               # lint
python3 scripts/make-legacy.py --check    # the GNOME 42-44 conversion works
scripts/build.sh                          # both zips into dist/
scripts/build.sh ubuntu                   # one zip per Ubuntu release, for extensions.gnome.org
scripts/install-local.sh                  # install the right zip for this machine
scripts/update-po.sh                      # refresh po/colabsessions.pot and the .po files
```

Testing the extension: on GNOME 45–48 use `dbus-run-session -- gnome-shell --nested --wayland`; on 49+ nested mode is gone, use `dbus-run-session -- gnome-shell --devkit --wayland` or a VM. Set the colab path in Preferences to a fake script to try the menu without using compute units.

Releasing to extensions.gnome.org: see [docs/RELEASE.md](docs/RELEASE.md).

## License

GPL-2.0-or-later. See [LICENSE](LICENSE). The colab tool is Google's, under Apache-2.0, and is not bundled.

This project is not affiliated with, funded by, or associated with Google.
