// SPDX-License-Identifier: GPL-2.0-or-later
// Runs the colab CLI asynchronously. Every Colab call goes through Google's
// CLI, which does the Google sign-in and keeps its token in the keyring;
// this app never sees it.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const LOCAL_BIN = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin']);

/**
 * The colab CLI: $COLAB_SESSIONS_COLAB (tests use a fake one), else colab
 * from PATH or ~/.local/bin, where `uv tool install` puts it.
 */
export function findColab() {
    const path = GLib.getenv('COLAB_SESSIONS_COLAB');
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

/** Like `mkdir -p`, asynchronously. */
export function makeDirs(path) {
    const dir = Gio.File.new_for_path(path);
    return new Promise(resolve => {
        dir.make_directory_async(GLib.PRIORITY_DEFAULT, null, (d, res) => {
            try {
                d.make_directory_finish(res);
                resolve();
            } catch (e) {
                const parent = d.get_parent();
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) && parent)
                    makeDirs(parent.get_path()).then(() => makeDirs(path)).then(resolve);
                else
                    resolve(); // exists already, or the caller's write reports it
            }
        });
    });
}

/**
 * Run the colab CLI with plain, unbuffered output and the uv tool directory
 * on PATH.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @param {string} [opts.stdin] text written to the CLI's stdin
 * @param {string} [opts.logPath] stdout and stderr go to this file (then
 *   the result has no output)
 * @param {number} [opts.timeout] seconds, then the CLI is killed
 * @param {(proc: Gio.Subprocess) => void} [opts.onStart] e.g. to cancel it
 * @returns {Promise<{ok: boolean, status: number, stdout: string, stderr: string, killed: boolean}>}
 */
export async function runColab(args, {stdin = null, logPath = null, timeout = 0, onStart = null} = {}) {
    const colab = findColab();
    if (!colab)
        throw new ColabNotFoundError('colab not found');
    if (logPath)
        await makeDirs(GLib.path_get_dirname(logPath));

    let flags = stdin !== null ? Gio.SubprocessFlags.STDIN_PIPE : Gio.SubprocessFlags.NONE;
    if (logPath)
        flags |= Gio.SubprocessFlags.STDERR_MERGE;
    else
        flags |= Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
    const launcher = new Gio.SubprocessLauncher({flags});
    launcher.setenv('NO_COLOR', '1', true);
    launcher.setenv('TERM', 'dumb', true);
    launcher.setenv('COLUMNS', '400', true);
    launcher.setenv('PYTHONUNBUFFERED', '1', true);
    const path = GLib.getenv('PATH') ?? '/usr/bin:/bin';
    if (!path.split(':').includes(LOCAL_BIN))
        launcher.setenv('PATH', `${path}:${LOCAL_BIN}`, true);
    if (logPath)
        launcher.set_stdout_file_path(logPath);

    const proc = launcher.spawnv([colab, ...args]);
    onStart?.(proc);

    let killed = false;
    const timeoutId = timeout > 0
        ? GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeout, () => {
            killed = true;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        })
        : 0;

    const [stdout, stderr] = await new Promise((resolve, reject) => {
        proc.communicate_utf8_async(stdin, null, (p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                resolve([out ?? '', err ?? '']);
            } catch (e) {
                reject(e);
            }
        });
    });
    if (timeoutId && !killed)
        GLib.source_remove(timeoutId);
    const status = proc.get_if_exited() ? proc.get_exit_status() : -1;
    return {ok: status === 0 && !killed, status, stdout, stderr, killed};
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
