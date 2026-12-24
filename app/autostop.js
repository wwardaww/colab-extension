// SPDX-License-Identifier: GPL-2.0-or-later
// "Stop all sessions when I log out or shut down": a systemd user unit
// (see autostopUnit in colab.js) that runs `colab stop --all` when the
// graphical session ends. A Colab runtime keeps using compute units until
// it is stopped, and systemd stops the unit while the network and the
// keyring are still up, even if this app is not running.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {AUTOSTOP_UNIT, autostopUnit} from './colab.js';
import {makeDirs} from './runner.js';

const unitPath = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'systemd', 'user', AUTOSTOP_UNIT]);

function systemctl(...args) {
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(['systemctl', '--user', ...args],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [, , stderr] = p.communicate_utf8_finish(res);
                    if (!p.get_successful())
                        console.warn(`systemctl ${args.join(' ')}: ${stderr.trim()}`);
                    resolve(p.get_successful());
                } catch (e) {
                    console.warn(`systemctl ${args.join(' ')}: ${e.message}`);
                    resolve(false);
                }
            });
        } catch (e) {
            console.warn(`cannot run systemctl: ${e.message}`);
            resolve(false);
        }
    });
}

function readUnit() {
    return new Promise(resolve => {
        Gio.File.new_for_path(unitPath()).load_contents_async(null, (f, res) => {
            try {
                resolve(new TextDecoder().decode(f.load_contents_finish(res)[1]));
            } catch {
                resolve(null);
            }
        });
    });
}

async function writeUnit(text) {
    const path = unitPath();
    await makeDirs(GLib.path_get_dirname(path));
    const bytes = new GLib.Bytes(new TextEncoder().encode(text));
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).replace_contents_bytes_async(bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null, (f, res) => {
                try {
                    f.replace_contents_finish(res);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
    });
}

/**
 * Install (or update) and start the unit. Idempotent: only touches systemd
 * when the unit text changed or it is not active.
 *
 * @returns {Promise<boolean>} whether the unit is in place and active
 */
export async function enableAutostop(colab, app) {
    if (!colab)
        return false;
    const text = autostopUnit({colab, app});
    const changed = (await readUnit()) !== text;
    if (changed) {
        await writeUnit(text);
        await systemctl('daemon-reload');
    }
    if (!changed && await systemctl('is-active', '--quiet', AUTOSTOP_UNIT))
        return true;
    return systemctl('enable', '--now', AUTOSTOP_UNIT);
}

/**
 * Remove the unit without stopping any session: first swap its stop
 * command for /bin/true (systemd applies the new text to the running unit
 * on daemon-reload), then stop, disable and delete it.
 */
export async function disableAutostop(app) {
    if ((await readUnit()) === null)
        return;
    await writeUnit(autostopUnit({colab: null, app}));
    await systemctl('daemon-reload');
    await systemctl('disable', '--now', AUTOSTOP_UNIT);
    await new Promise(resolve => {
        Gio.File.new_for_path(unitPath()).delete_async(GLib.PRIORITY_DEFAULT, null, (f, res) => {
            try {
                f.delete_finish(res);
            } catch (e) {
                console.warn(`${e.message}`);
            }
            resolve();
        });
    });
    await systemctl('daemon-reload');
}
