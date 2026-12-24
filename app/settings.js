// SPDX-License-Identifier: GPL-2.0-or-later
// The app's settings, in ~/.config/colab-sessions/settings.json. The
// extension reads and writes them as D-Bus properties.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {ACCELERATORS} from './colab.js';

export const DEFAULTS = {
    ScriptsFolder: '',
    StartupScript: '',
    RunStartupScript: true,
    StopOnLogout: true,
    DefaultAccelerator: 'CPU',
    HighMem: false,
    NamePrefix: 'gnome',
    RefreshInterval: 300,
};

/** The value to keep for a setting, or throws if it is not acceptable. */
export function validate(key, value) {
    if (!(key in DEFAULTS))
        throw new Error(`unknown setting ${key}`);
    if (typeof value !== typeof DEFAULTS[key])
        throw new Error(`${key} must be a ${typeof DEFAULTS[key]}`);
    if (key === 'DefaultAccelerator' && !ACCELERATORS.includes(value.toUpperCase()))
        throw new Error(`unknown accelerator ${value}`);
    if (key === 'DefaultAccelerator')
        return value.toUpperCase();
    if (key === 'RefreshInterval')
        return Math.min(Math.max(Math.trunc(value), 0), 3600);
    if (key === 'StartupScript' && value.includes('/'))
        throw new Error('StartupScript is a file name in ScriptsFolder');
    return value;
}

export class Settings {
    constructor(path = GLib.build_filenamev([GLib.get_user_config_dir(), 'colab-sessions', 'settings.json'])) {
        this._path = path;
        this._values = {...DEFAULTS};
        try {
            const [, bytes] = GLib.file_get_contents(path);
            const saved = JSON.parse(new TextDecoder().decode(bytes));
            for (const [key, value] of Object.entries(saved)) {
                try {
                    this._values[key] = validate(key, value);
                } catch (e) {
                    console.warn(`settings.json: ${e.message}`);
                }
            }
        } catch (e) {
            if (!e.matches?.(GLib.FileError, GLib.FileError.NOENT))
                console.warn(`cannot read ${path}: ${e.message}`);
        }
    }

    get(key) {
        return this._values[key];
    }

    /** @returns {boolean} whether the value changed */
    set(key, value) {
        const valid = validate(key, value);
        if (this._values[key] === valid)
            return false;
        this._values[key] = valid;
        this._save();
        return true;
    }

    _save() {
        GLib.mkdir_with_parents(GLib.path_get_dirname(this._path), 0o700);
        const bytes = new GLib.Bytes(new TextEncoder().encode(`${JSON.stringify(this._values, null, 2)}\n`));
        Gio.File.new_for_path(this._path).replace_contents_bytes_async(bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                try {
                    file.replace_contents_finish(res);
                } catch (e) {
                    console.warn(`cannot save ${this._path}: ${e.message}`);
                }
            });
    }
}
