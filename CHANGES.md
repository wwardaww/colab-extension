# Changes

## 2.0.0

- New: the Colab Sessions app (`app/`), a small D-Bus service that does the work the extension did before: running Google's colab tool, the session list, creating and stopping sessions, scripts, settings and the stop at log out. Installed with `install.sh` or the .deb from the GitHub release.
- The extension only shows the app's state and calls it over D-Bus.

## 1.0.0

First version.

- Top bar menu with the running Colab sessions (hardware, orphaned runtimes) and the compute unit balance.
- New session with one click (hardware from the preferences), or with any accelerator from "New session with…".
- Stop one session, or all of them.
- Scripts folder: a startup script runs on every new session; any script in the folder runs on a session from its submenu. Output goes to a log opened from the menu.
- "Stop all sessions when I log out or shut down", on by default, through a systemd user unit.
- GNOME 45–50 (Ubuntu 24.04 and 26.04).
- Turkish translation.
