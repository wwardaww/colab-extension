# The Colab Sessions D-Bus interface

The app (`app/`) does all the work: it runs Google's `colab` tool, keeps the session list, creates and stops sessions, runs scripts, keeps the settings and owns the "stop all sessions at log out" unit. The extension only shows this and calls methods.

| | |
|---|---|
| Bus | session bus |
| Name | `io.github.wwardaww.ColabSessions` |
| Object path | `/io/github/wwardaww/ColabSessions` |
| Interface | `io.github.wwardaww.ColabSessions1` |
| Definition | [`app/io.github.wwardaww.ColabSessions1.xml`](../app/io.github.wwardaww.ColabSessions1.xml) |

The app is D-Bus activatable: the first call (or creating a proxy without `DO_NOT_AUTO_START`) starts it. When it is not installed, the call fails with `org.freedesktop.DBus.Error.ServiceUnknown`.

## Properties

Every change is announced with `org.freedesktop.DBus.Properties.PropertiesChanged`, so a proxy's `g-properties-changed` signal is enough; no polling.

| Property | Type | |
|---|---|---|
| `Version` | `s` | the app's version, e.g. `2.0.0` |
| `Status` | `s` | `loading`, `ready`, `no-cli` (colab tool not installed), `signed-out` (colab did not answer, most likely waiting for the Google sign-in), `error` |
| `StatusMessage` | `s` | a sentence for the user when `Status` is not `ready` |
| `Sessions` | `aa{sv}` | see below |
| `Balance` | `d` | compute units, `-1` while unknown |
| `UsageRate` | `d` | compute units per hour, `-1` while unknown |
| `Scripts` | `as` | `.py`, `.ipynb` and `.sh` files in `ScriptsFolder` |
| `Accelerators` | `as` | `CPU`, `T4`, `L4`, `G4`, `H100`, `A100`, `V5E1`, `V6E1` |

Settings (read and write; the app saves them in `~/.config/colab-sessions/settings.json`):

| Property | Type | Default | |
|---|---|---|---|
| `ScriptsFolder` | `s` | `''` | absolute path |
| `StartupScript` | `s` | `''` | a file name from `Scripts` |
| `RunStartupScript` | `b` | `true` | run it on every new session |
| `StopOnLogout` | `b` | `true` | stop all sessions at log out / shut down |
| `DefaultAccelerator` | `s` | `CPU` | for `NewSession('')` |
| `HighMem` | `b` | `false` | high-RAM machines (Pro/Pro+) |
| `NamePrefix` | `s` | `gnome` | new sessions are `prefix-MMDD-HHMM` |
| `RefreshInterval` | `u` | `300` | seconds between background refreshes, `0` = only on `Refresh()` |

A wrong value (an unknown accelerator, a path in `StartupScript`) is refused with a D-Bus error.

### One session (`Sessions` item)

| Key | Type | |
|---|---|---|
| `name` | `s` | `''` for a runtime started elsewhere (no local record) |
| `endpoint` | `s` | `''` while creating |
| `hardware` | `s` | `CPU`, `G4`, `TPU v6e-1` … |
| `state` | `s` | `running`, `creating` or `stopping` |
| `script` | `s` | the script running on it now, or `''` |
| `log` | `s` | log file of the last script run on it, or `''` |

## Methods

| Method | | |
|---|---|---|
| `Refresh()` | | ask colab again. Does nothing while `Status` is `signed-out` (so the sign-in page never opens by itself); use `SignIn()` |
| `SignIn()` | | run colab with a long timeout, which opens the Google sign-in in the browser if needed |
| `NewSession(s accelerator)` | `→ s name` | `''` = `DefaultAccelerator`. Returns at once; the session shows up as `creating`, then an `Event` says how it went |
| `CancelNewSession(s name)` | | |
| `StopSession(s session)` | | a name, or the endpoint of an unnamed session |
| `StopAllSessions()` | | |
| `RunScript(s session, s script)` | `→ s log` | `script` is a file name from `Scripts` |
| `GetBrowserUrl(s session)` | `→ s url` | a link that attaches the Colab web page to the session; open it with `Gio.AppInfo.launch_default_for_uri` |

## Signal

`Event(s kind, s session, s message)`, for a notification:

| kind | message |
|---|---|
| `session-ready` | e.g. `gnome-1224-1416 (G4) is ready` |
| `session-failed` | why (colab's error, or that it was cancelled) |
| `script-finished` | the script's file name |
| `script-failed` | the script's file name |
| `stop-failed` | why |

## Trying it without Colab

`tests/fake-colab` stands in for the colab tool, without sign-in or compute units:

```bash
COLAB_SESSIONS_COLAB=$PWD/tests/fake-colab gjs -m app/main.js
gdbus introspect --session --dest io.github.wwardaww.ColabSessions --object-path /io/github/wwardaww/ColabSessions
gdbus call --session --dest io.github.wwardaww.ColabSessions --object-path /io/github/wwardaww/ColabSessions --method io.github.wwardaww.ColabSessions1.NewSession "'G4'"
```

`tests/service-test.sh` checks the whole interface this way on a private bus.
