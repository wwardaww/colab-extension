// SPDX-License-Identifier: GPL-2.0-or-later
// Colab Sessions: a top bar menu for Google Colab runtimes, through the
// official colab command line tool.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {disableAutostop, enableAutostop} from './lib/autostop.js';
import {findColab} from './lib/runner.js';
import {Indicator} from './ui/indicator.js';

export default class ColabSessionsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new Indicator({
            settings: this._settings,
            iconPath: GLib.build_filenamev([this.path, 'data', 'icons', 'hicolor', 'scalable', 'apps', 'colab-sessions-symbolic.svg']),
            onPreferences: () => this.openPreferences(),
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        // The extension stays enabled on the lock screen (session-modes in
        // metadata.json), so that a session being created or a startup
        // script being run is still followed after unlocking. Its icon is
        // hidden there.
        this._sessionModeId = Main.sessionMode.connect('updated', () => this._syncVisible());
        this._syncVisible();

        this._autostopIds = [
            this._settings.connect('changed::stop-on-logout', () => this._syncAutostop()),
            this._settings.connect('changed::colab-path', () => this._syncAutostop()),
        ];
        this._syncAutostop();
    }

    disable() {
        // This extension uses the unlock-dialog session mode: it stays
        // enabled while the screen is locked, so that a session being created
        // or a startup script being run is still followed (and its
        // notification shown) after unlocking. The icon is hidden while
        // locked and there are no keybindings. disable() therefore runs only
        // when the user turns the extension off or logs out.
        //
        // The autostop unit is left as it is: it belongs to the preference,
        // not to the extension being enabled (it does nothing once the
        // extension is removed).
        this._autostopIds.forEach(id => this._settings.disconnect(id));
        this._autostopIds = null;
        Main.sessionMode.disconnect(this._sessionModeId);
        this._indicator.destroy();
        this._indicator = null;
        this._settings = null;
    }

    _syncVisible() {
        this._indicator.visible = !Main.sessionMode.isLocked;
    }

    _syncAutostop() {
        const dir = this.path;
        const job = this._settings.get_boolean('stop-on-logout')
            ? enableAutostop(findColab(this._settings.get_string('colab-path')), dir)
            : disableAutostop(dir);
        job.catch(e => console.warn(`colab-sessions: autostop: ${e.message}`));
    }
}
