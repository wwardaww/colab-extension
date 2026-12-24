// SPDX-License-Identifier: GPL-2.0-or-later
// Colab Sessions: a top bar menu for Google Colab

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Indicator} from './ui/indicator.js';

export default class ColabSessionsExtension extends Extension {
    enable() {
        this._indicator = new Indicator({
            iconPath: GLib.build_filenamev([this.path, 'data', 'icons', 'hicolor', 'scalable', 'apps', 'colab-sessions-symbolic.svg']),
            onPreferences: () => this.openPreferences(),
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator.destroy();
        this._indicator = null;
    }
}
