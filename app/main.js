#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-2.0-or-later
// Colab Sessions: a small background service for the "Colab Sessions"
// GNOME Shell extension. It has no window; the extension starts it over
// D-Bus (io.github.wwardaww.ColabSessions) and shows what it exports.
//
//   colab-sessions                 run the service (D-Bus activation adds
//                                  --gapplication-service)
//   colab-sessions --version

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import System from 'system';

import {APP_ID, OBJECT_PATH, VERSION} from './config.js';
import {ColabService} from './service.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);

function interfaceXml() {
    const path = GLib.build_filenamev([here, `${APP_ID}1.xml`]);
    return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
}

const ColabSessionsApp = GObject.registerClass(
class ColabSessionsApp extends Gio.Application {
    constructor() {
        super({application_id: APP_ID, flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE});
        this.add_main_option('version', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Print the version', null);
    }

    vfunc_handle_local_options(options) {
        if (options.contains('version')) {
            print(VERSION);
            return 0;
        }
        return -1;
    }

    vfunc_dbus_register(connection, path) {
        super.vfunc_dbus_register(connection, path);
        this._service = new ColabService({
            interfaceXml: interfaceXml(),
            // The launcher installed by scripts/install-app.sh, if any.
            launcher: GLib.getenv('COLAB_SESSIONS_LAUNCHER') || GLib.build_filenamev([here, 'main.js']),
        });
        this._service.export(connection, OBJECT_PATH);
        return true;
    }

    vfunc_dbus_unregister(connection, path) {
        this._service?.unexport();
        this._service = null;
        super.vfunc_dbus_unregister(connection, path);
    }

    vfunc_startup() {
        super.vfunc_startup();
        // A background service: it lives until the desktop session ends.
        this.hold();
    }

    vfunc_activate() {
    }

    vfunc_command_line() {
        return 0;
    }
});

GLib.set_prgname(APP_ID);
const app = new ColabSessionsApp();
System.exit(app.run([System.programInvocationName, ...ARGV]));
