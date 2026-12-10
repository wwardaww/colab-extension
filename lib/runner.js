// SPDX-License-Identifier: GPL-2.0-or-later
// Runs the colab CLI asynchronously. Every Colab call goes through the
// official CLI, which does the Google sign-in and keeps its token in the
// keyring; this extension never sees it.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const LOCAL_BIN = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin']);

/** The colab CLI: the path from the settings, else from PATH or ~/.local/bin. */
export function findColab(configured = '') {
    const path = configured.trim();
    if (path)
        return GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE) ? path : null;
    const found = GLib.find_program_in_path('colab');
    if (found)
        return found;
    const local = GLib.build_filenamev([LOCAL_BIN, 'colab']);
    return GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE) ? local : null;
}

export function logDir() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'colab-sessions', 'logs']);
}

export class ColabNotFoundError extends Error {}

export class Runner {
    /** @param {() => string} configuredPath */
    constructor(configuredPath) {
        this._configuredPath = configuredPath;
        this._procs = new Map(); // proc -> kill it on destroy()
        this._destroyed = false;
    }

    get colab() {
        return findColab(this._configuredPath());
    }

    /**
     * @param {string[]} args
     * @param {object} [opts]
     * @param {string} [opts.stdin] text written to the CLI's stdin
     * @param {string} [opts.logPath] stdout and stderr go to this file
     *   (then the result has no output)
     * @param {number} [opts.timeout] seconds, then the CLI is killed
     * @param {(proc: Gio.Subprocess) => void} [opts.onStart] e.g. to cancel it
     * @param {boolean} [opts.keep] keep running when the extension is disabled
     * @returns {Promise<{ok: boolean, status: number, stdout: string, stderr: string, killed: boolean}>}
     */
    run(args, {stdin = null, logPath = null, timeout = 0, onStart = null, keep = false} = {}) {
        const colab = this.colab;
        if (!colab)
            return Promise.reject(new ColabNotFoundError('colab not found'));

        let flags = stdin !== null ? Gio.SubprocessFlags.STDIN_PIPE : Gio.SubprocessFlags.NONE;
        if (!logPath)
            flags |= Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
        else
            flags |= Gio.SubprocessFlags.STDERR_MERGE;
        const launcher = new Gio.SubprocessLauncher({flags});
        // Plain output for parsing, unbuffered for live logs, and the uv
        // tool's directory on PATH even if the session did not add it.
        launcher.setenv('NO_COLOR', '1', true);
        launcher.setenv('TERM', 'dumb', true);
        launcher.setenv('COLUMNS', '400', true);
        launcher.setenv('PYTHONUNBUFFERED', '1', true);
        const path = GLib.getenv('PATH') ?? '/usr/bin:/bin';
        if (!path.split(':').includes(LOCAL_BIN))
            launcher.setenv('PATH', `${path}:${LOCAL_BIN}`, true);
        if (logPath) {
            GLib.mkdir_with_parents(GLib.path_get_dirname(logPath), 0o700);
            launcher.set_stdout_file_path(logPath);
        }

        const proc = launcher.spawnv([colab, ...args]);
        this._procs.set(proc, !keep);
        onStart?.(proc);

        let killed = false;
        let timeoutId = 0;
        if (timeout > 0) {
            timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeout, () => {
                timeoutId = 0;
                killed = true;
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
        }

        return new Promise((resolve, reject) => {
            const finish = (stdout, stderr) => {
                if (timeoutId)
                    GLib.source_remove(timeoutId);
                this._procs.delete(proc);
                if (this._destroyed)
                    return; // never settles: callers are gone
                const status = proc.get_if_exited() ? proc.get_exit_status() : -1;
                resolve({ok: status === 0 && !killed, status, stdout: stdout ?? '', stderr: stderr ?? '', killed});
            };
            if (!logPath || stdin !== null) {
                proc.communicate_utf8_async(stdin, null, (p, res) => {
                    try {
                        const [, stdout, stderr] = p.communicate_utf8_finish(res);
                        finish(stdout, stderr);
                    } catch (e) {
                        this._procs.delete(proc);
                        if (!this._destroyed)
                            reject(e);
                    }
                });
            } else {
                proc.wait_async(null, (p, res) => {
                    try {
                        p.wait_finish(res);
                        finish('', '');
                    } catch (e) {
                        this._procs.delete(proc);
                        if (!this._destroyed)
                            reject(e);
                    }
                });
            }
        });
    }

    /**
     * Read-only commands (sessions, usage, url) are killed when the
     * extension is disabled. Session creation and scripts are left to
     * finish: killing `colab new` halfway can leave a billed runtime behind
     * that no local record knows about.
     */
    destroy() {
        this._destroyed = true;
        for (const [proc, kill] of this._procs) {
            if (kill)
                proc.force_exit();
        }
        this._procs.clear();
    }
}

/** Text of a local file, or null. */
export function readFile(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(null, (file, res) => {
            try {
                const [, bytes] = file.load_contents_finish(res);
                resolve(new TextDecoder().decode(bytes));
            } catch {
                resolve(null);
            }
        });
    });
}

/** File names in a folder (not hidden), sorted; [] if it cannot be read. */
export function listFolder(path) {
    return new Promise(resolve => {
        if (!path) {
            resolve([]);
            return;
        }
        const dir = Gio.File.new_for_path(path);
        dir.enumerate_children_async('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, null, (d, res) => {
                let enumerator;
                try {
                    enumerator = d.enumerate_children_finish(res);
                } catch {
                    resolve([]);
                    return;
                }
                const names = [];
                const next = () => {
                    enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, null, (e, r) => {
                        let infos = [];
                        try {
                            infos = e.next_files_finish(r);
                        } catch {
                            infos = [];
                        }
                        if (!infos.length) {
                            enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
                            resolve(names.sort((a, b) => a.localeCompare(b)));
                            return;
                        }
                        for (const info of infos) {
                            if (info.get_file_type() === Gio.FileType.REGULAR)
                                names.push(info.get_name());
                        }
                        next();
                    });
                };
                next();
            });
    });
}
