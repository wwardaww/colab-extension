// SPDX-License-Identifier: GPL-2.0-or-later
// Preferences. Uses only widgets that libadwaita 1.1 (Ubuntu 22.04) has:
// no EntryRow, SwitchRow or SpinRow.

import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {ACCELERATORS, INSTALL_COMMAND, INSTALL_URL, acceleratorLabel, isScript} from './lib/cli.js';
import {findColab, listFolder, logDir} from './lib/runner.js';

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.ActionRow({title, subtitle});
    const toggle = new Gtk.Switch({valign: Gtk.Align.CENTER});
    settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(toggle);
    row.activatable_widget = toggle;
    return row;
}

function entryRow(settings, key, title, subtitle = '', placeholder = '') {
    const row = new Adw.ActionRow({title, subtitle});
    const entry = new Gtk.Entry({valign: Gtk.Align.CENTER, hexpand: true, placeholder_text: placeholder});
    settings.bind(key, entry, 'text', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(entry);
    return row;
}

// Gtk.FileDialog is GTK 4.10+ (Ubuntu 24.04); 22.04 has GTK 4.6.
function chooseFolder(window, current, done) {
    if (Gtk.FileDialog) {
        const dialog = new Gtk.FileDialog({title: _('Scripts folder'), modal: true});
        if (current)
            dialog.initial_folder = Gio.File.new_for_path(current);
        dialog.select_folder(window, null, (d, res) => {
            try {
                done(d.select_folder_finish(res)?.get_path() ?? null);
            } catch {
                // cancelled
            }
        });
        return;
    }
    const chooser = new Gtk.FileChooserNative({
        title: _('Scripts folder'),
        action: Gtk.FileChooserAction.SELECT_FOLDER,
        transient_for: window,
        modal: true,
    });
    if (current)
        chooser.set_current_folder(Gio.File.new_for_path(current));
    chooser.connect('response', (c, response) => {
        if (response === Gtk.ResponseType.ACCEPT)
            done(c.get_file()?.get_path() ?? null);
        c.destroy();
    });
    chooser.show();
}

function cliGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Colab command line tool'),
        description: _('Everything goes through Google’s official colab tool, which also does the sign-in. Install it with: %s').format(INSTALL_COMMAND),
    });
    const status = new Adw.ActionRow({title: _('Status')});
    const link = new Gtk.LinkButton({uri: INSTALL_URL, label: _('Instructions'), valign: Gtk.Align.CENTER});
    status.add_suffix(link);
    const sync = () => {
        const path = findColab(settings.get_string('colab-path'));
        status.subtitle = path ? _('Found: %s').format(path) : _('Not found');
        link.visible = !path;
    };
    settings.connect('changed::colab-path', sync);
    sync();
    group.add(status);
    group.add(entryRow(settings, 'colab-path', _('Path'), _('Leave empty to find it automatically.'), '~/.local/bin/colab'));
    return group;
}

function newSessionGroup(settings) {
    const group = new Adw.PreferencesGroup({title: _('New sessions')});

    const model = new Gtk.StringList();
    ACCELERATORS.forEach(a => model.append(a === 'CPU' ? _('CPU (no accelerator)') : acceleratorLabel(a)));
    const accel = new Adw.ComboRow({
        title: _('Hardware for one-click sessions'),
        subtitle: _('“New session with…” in the menu offers the others. Availability depends on your Colab plan.'),
        model,
    });
    accel.selected = Math.max(0, ACCELERATORS.indexOf(settings.get_string('default-accelerator')));
    accel.connect('notify::selected', () => settings.set_string('default-accelerator', ACCELERATORS[accel.selected]));
    group.add(accel);

    group.add(switchRow(settings, 'high-mem', _('High-RAM machine'), _('Needs Colab Pro or Pro+.')));
    group.add(entryRow(settings, 'name-prefix', _('Name prefix'), _('Sessions are named like prefix-MMDD-HHMM.'), 'gnome'));
    return group;
}

function scriptsGroup(settings, window) {
    const group = new Adw.PreferencesGroup({
        title: _('Scripts'),
        description: _('.py and .ipynb files run with “colab exec”, .sh files as a %s cell. The output is saved in %s and opened from the menu.').format('%%bash', logDir()),
    });

    const folderRow = new Adw.ActionRow({title: _('Scripts folder')});
    const choose = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
    choose.connect('clicked', () => chooseFolder(window, settings.get_string('scripts-folder'), path => {
        if (path)
            settings.set_string('scripts-folder', path);
    }));
    folderRow.add_suffix(choose);
    group.add(folderRow);

    // The startup script: "None" and the scripts in the folder.
    const model = new Gtk.StringList();
    const scriptRow = new Adw.ComboRow({
        title: _('Startup script'),
        subtitle: _('Runs on every new session as soon as it is ready.'),
        model,
    });
    let files = [];
    let filling = false;
    const fill = async () => {
        const folder = settings.get_string('scripts-folder');
        folderRow.subtitle = folder || _('Not set');
        files = (await listFolder(folder)).filter(isScript);
        const current = settings.get_string('startup-script');
        if (current && !files.includes(current))
            files.push(current); // keep a script that is not there right now
        filling = true;
        model.splice(0, model.get_n_items(), [_('None'), ...files]);
        scriptRow.selected = current ? files.indexOf(current) + 1 : 0;
        filling = false;
    };
    scriptRow.connect('notify::selected', () => {
        if (!filling)
            settings.set_string('startup-script', scriptRow.selected > 0 ? files[scriptRow.selected - 1] : '');
    });
    settings.connect('changed::scripts-folder', () => fill());
    fill();
    group.add(scriptRow);

    group.add(switchRow(settings, 'run-startup-script', _('Run the startup script automatically')));
    return group;
}

function safetyGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Compute units'),
        description: _('A Colab runtime uses compute units until it is stopped, even when idle.'),
    });
    group.add(switchRow(settings, 'stop-on-logout', _('Stop all sessions when I log out or shut down'),
        _('Runs “colab stop --all” through a small systemd user service when the desktop session ends. Not possible after a power cut or a crash.')));
    group.add(switchRow(settings, 'show-count', _('Show the number of sessions in the top bar')));

    const refresh = new Adw.ActionRow({
        title: _('Refresh every (seconds)'),
        subtitle: _('0: only when the menu opens.'),
    });
    const spin = Gtk.SpinButton.new_with_range(0, 3600, 30);
    spin.valign = Gtk.Align.CENTER;
    settings.bind('refresh-interval', spin, 'value', Gio.SettingsBindFlags.DEFAULT);
    refresh.add_suffix(spin);
    group.add(refresh);
    return group;
}

function fillWindow(window, settings) {
    const page = new Adw.PreferencesPage({title: _('General'), icon_name: 'preferences-system-symbolic'});
    page.add(cliGroup(settings));
    page.add(newSessionGroup(settings));
    page.add(scriptsGroup(settings, window));
    page.add(safetyGroup(settings));
    window.add(page);
    window.set_default_size(640, 760);
}

export default class ColabSessionsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        fillWindow(window, this.getSettings());
    }
}
