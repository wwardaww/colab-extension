// SPDX-License-Identifier: GPL-2.0-or-later
// The top bar icon and its menu: running sessions, sessions being created,
// startup scripts that run, and the actions on them.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    ACCELERATORS, INSTALL_COMMAND, INSTALL_URL, acceleratorLabel, bashCell, cleanError,
    fmt, isScript, newArgs, parseSessions, parseUsage, scriptArgs, sessionName, stopArgs,
} from '../lib/cli.js';
import {ColabNotFoundError, Runner, listFolder, logDir, readFile} from '../lib/runner.js';

// A failed background refresh (for example while the CLI waits for a
// Google sign-in in the browser) is not retried until the menu opens again.
const REFRESH_TIMEOUT = 60;
const SIGN_IN_TIMEOUT = 300;

function notify(title, body = '') {
    try {
        Main.notify(title, body);
    } catch (e) {
        console.warn(`colab-sessions: ${title}: ${body} (${e.message})`);
    }
}

function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, null);
    } catch (e) {
        notify(_('Colab Sessions'), e.message);
    }
}

const timeLabel = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

const fileStamp = date => date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

// An explicit GTypeName: GJS would otherwise name it after the file path
// (Gjs_ui_indicator_Indicator), which clashes with any other extension that
// also has a ui/indicator.js with an Indicator class.
export const Indicator = GObject.registerClass({
    GTypeName: 'ColabSessions_Indicator',
},
class Indicator extends PanelMenu.Button {
    /**
     * @param {object} params
     * @param {Gio.Settings} params.settings
     * @param {string} params.iconPath
     * @param {Function} params.onPreferences
     */
    constructor({settings, iconPath, onPreferences}) {
        super(0.5, _('Colab Sessions'));
        this._settings = settings;
        this._onPreferences = onPreferences;
        this._runner = new Runner(() => settings.get_string('colab-path'));

        this._sessions = [];      // from `colab sessions`
        this._usage = null;       // from `colab usage`
        this._error = null;       // last refresh error, shown in the menu
        this._missing = false;    // colab CLI not found
        this._loaded = false;
        this._creating = new Map(); // name -> {accelerator, since, proc}
        this._stopping = new Set(); // names or endpoints
        this._scripts = new Map();  // session name -> {script, logPath, running, status}
        this._scriptFiles = [];
        this._refreshing = null;
        this._paused = false;

        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        box.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(iconPath),
            style_class: 'system-status-icon',
        }));
        this._countLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER, visible: false});
        box.add_child(this._countLabel);
        this.add_child(box);

        this._openId = this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._paused = false;
                this._refresh(true);
                this._loadScriptFiles();
            }
        });
        this._settingsIds = [
            settings.connect('changed::refresh-interval', () => this._schedule()),
            settings.connect('changed::show-count', () => this._syncCount()),
            settings.connect('changed::default-accelerator', () => this._buildMenu()),
            settings.connect('changed::colab-path', () => this._refresh(false)),
        ];

        this._buildMenu();
        this._schedule();
        this._refresh(false);
    }

    // --- data --------------------------------------------------------------

    _schedule() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        const seconds = this._settings.get_int('refresh-interval');
        if (seconds > 0) {
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
                if (!this._paused && !this.menu.isOpen)
                    this._refresh(false);
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    /** @param {boolean} withUsage also ask for the compute unit balance */
    _refresh(withUsage) {
        if (this._refreshing)
            return this._refreshing;
        const run = async () => {
            try {
                const res = await this._runner.run(['sessions'], {timeout: REFRESH_TIMEOUT});
                this._missing = false;
                if (res.ok) {
                    this._sessions = parseSessions(res.stdout);
                    this._error = null;
                    this._loaded = true;
                } else {
                    this._error = res.killed
                        ? _('No answer from colab. Not signed in yet? Use “Sign in to Google”.')
                        : cleanError(res.stderr || res.stdout) || _('colab sessions failed');
                    this._paused = true;
                }
                if (withUsage && res.ok) {
                    const usage = await this._runner.run(['usage'], {timeout: REFRESH_TIMEOUT});
                    this._usage = usage.ok ? parseUsage(usage.stdout) : null;
                }
            } catch (e) {
                this._missing = e instanceof ColabNotFoundError;
                this._error = this._missing ? null : e.message;
                this._paused = true;
            }
        };
        this._refreshing = run().finally(() => {
            this._refreshing = null;
            if (!this._runner)
                return;
            this._syncCount();
            this._buildMenu();
        });
        this._buildMenu();
        return this._refreshing;
    }

    async _loadScriptFiles() {
        const names = await listFolder(this._settings.get_string('scripts-folder'));
        if (!this._runner)
            return;
        this._scriptFiles = names.filter(isScript);
        if (this.menu.isOpen)
            this._buildMenu();
    }

    _syncCount() {
        const n = this._sessions.length + this._creating.size;
        this._countLabel.text = String(n);
        this._countLabel.visible = n > 0 && this._settings.get_boolean('show-count');
    }

    // --- actions -----------------------------------------------------------

    async _signIn() {
        // Any colab command starts the Google sign-in in the browser when
        // there is no login yet; give it time.
        notify(_('Colab Sessions'), _('Finish the Google sign-in in your browser.'));
        try {
            const res = await this._runner.run(['sessions'], {timeout: SIGN_IN_TIMEOUT});
            if (!res.ok)
                notify(_('Sign-in did not finish'), cleanError(res.stderr || res.stdout));
        } catch (e) {
            notify(_('Colab Sessions'), e.message);
        }
        this._paused = false;
        this._refresh(true);
    }

    async _newSession(accelerator) {
        const taken = [...this._sessions.map(s => s.name).filter(Boolean), ...this._creating.keys()];
        const name = sessionName(this._settings.get_string('name-prefix'), new Date(), taken);
        const entry = {accelerator, since: new Date(), proc: null, cancelled: false};
        this._creating.set(name, entry);
        this._syncCount();
        this._buildMenu();

        let res;
        try {
            res = await this._runner.run(newArgs({name, accelerator, highMem: this._settings.get_boolean('high-mem')}), {
                keep: true,
                onStart: proc => {
                    entry.proc = proc;
                },
            });
        } catch (e) {
            res = {ok: false, stderr: e.message, stdout: ''};
        }
        if (!this._runner)
            return;
        this._creating.delete(name);
        if (res.ok) {
            notify(_('Colab session ready'), `${name} (${acceleratorLabel(accelerator)})`);
            this._maybeRunStartup(name);
        } else if (!entry.cancelled) {
            notify(_('Could not create the Colab session'), cleanError(res.stderr || res.stdout));
        }
        await this._refresh(true);
    }

    _cancelCreate(name) {
        const entry = this._creating.get(name);
        if (!entry?.proc)
            return;
        entry.cancelled = true;
        entry.proc.force_exit();
        notify(_('Session creation cancelled'),
            _('If Colab already gave out the machine, it shows up as an unnamed session: stop it there.'));
    }

    _maybeRunStartup(name) {
        const script = this._settings.get_string('startup-script');
        const folder = this._settings.get_string('scripts-folder');
        if (!this._settings.get_boolean('run-startup-script') || !script || !folder)
            return;
        this._runScript(name, GLib.build_filenamev([folder, script]));
    }

    async _runScript(name, path) {
        const how = scriptArgs(name, path);
        if (!how)
            return;
        const base = GLib.path_get_basename(path);
        let stdin = null;
        if (how.bash) {
            const content = await readFile(path);
            if (content === null) {
                notify(_('Cannot read the script'), path);
                return;
            }
            stdin = bashCell(content);
        } else if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
            notify(_('Cannot read the script'), path);
            return;
        }
        if (!this._runner)
            return;
        const logPath = GLib.build_filenamev([logDir(), `${name}-${fileStamp(new Date())}-${base}.log`]);
        const job = {script: base, logPath, running: true, status: null};
        this._scripts.set(name, job);
        this._buildMenu();
        let res;
        try {
            res = await this._runner.run(how.args, {stdin, logPath, keep: true});
        } catch (e) {
            res = {ok: false, status: -1};
            console.warn(`colab-sessions: ${e.message}`);
        }
        if (!this._runner)
            return;
        job.running = false;
        job.status = res.status;
        if (res.ok)
            notify(_('Script finished'), `${base} on ${name}`);
        else
            notify(_('Script failed'), `${base} on ${name}: ${_('see the log in the menu')}`);
        this._buildMenu();
    }

    async _stop(session) {
        const key = session.name ?? session.endpoint;
        this._stopping.add(key);
        this._buildMenu();
        try {
            const res = await this._runner.run(stopArgs(session), {keep: true});
            if (!res.ok)
                notify(_('Could not stop the session'), cleanError(res.stderr || res.stdout));
        } catch (e) {
            notify(_('Could not stop the session'), e.message);
        }
        if (!this._runner)
            return;
        this._stopping.delete(key);
        await this._refresh(true);
    }

    async _stopAll() {
        this._sessions.forEach(s => this._stopping.add(s.name ?? s.endpoint));
        this._buildMenu();
        try {
            // --all stops the sessions with a local record; runtimes without
            // one (shown as unnamed) are stopped by endpoint.
            const res = await this._runner.run(['stop', '--all'], {keep: true});
            if (!res.ok)
                notify(_('Could not stop the sessions'), cleanError(res.stderr || res.stdout));
            for (const s of this._sessions.filter(x => !x.name))
                await this._runner.run(stopArgs(s), {keep: true});
        } catch (e) {
            notify(_('Could not stop the sessions'), e.message);
        }
        if (!this._runner)
            return;
        this._stopping.clear();
        await this._refresh(true);
    }

    async _openInBrowser(name) {
        try {
            const res = await this._runner.run(['url', '-s', name], {timeout: REFRESH_TIMEOUT});
            const url = res.stdout.split('\n').map(l => l.trim()).find(l => l.startsWith('https://'));
            if (url)
                openUri(url);
            else
                notify(_('No browser link for this session'), cleanError(res.stderr || res.stdout));
        } catch (e) {
            notify(_('Colab Sessions'), e.message);
        }
    }

    // --- menu --------------------------------------------------------------

    /** A line of text, with a status icon instead of a symbol in the text. */
    _addInfo(text, iconName = null) {
        const params = {reactive: false, can_focus: false};
        const item = iconName
            ? new PopupMenu.PopupImageMenuItem(text, iconName, params)
            : new PopupMenu.PopupMenuItem(text, params);
        item.label.clutter_text.line_wrap = true;
        this.menu.addMenuItem(item);
        return item;
    }

    _buildMenu() {
        if (!this._runner)
            return;
        this.menu.removeAll();

        if (this._missing) {
            this._addInfo(_('The colab command line tool is not installed.'));
            this._addInfo(INSTALL_COMMAND);
            this.menu.addAction(_('Installation instructions'), () => openUri(INSTALL_URL));
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this.menu.addAction(_('Preferences'), () => this._onPreferences());
            return;
        }

        if (this._usage?.balance !== null && this._usage?.balance !== undefined) {
            const rate = this._usage.rate ?? 0;
            this._addInfo(fmt(_('%s compute units · %s per hour now'), this._usage.balance.toFixed(1), rate.toFixed(2)));
        }

        if (this._error) {
            this._addInfo(this._error, 'dialog-warning-symbolic');
            this.menu.addAction(_('Sign in to Google'), () => this._signIn());
        } else if (!this._loaded) {
            this._addInfo(_('Loading sessions'), 'content-loading-symbolic');
        } else if (!this._sessions.length && !this._creating.size) {
            this._addInfo(_('No running sessions'));
        }

        for (const s of this._sessions)
            this._addSession(s);

        for (const [name, entry] of this._creating) {
            const item = new PopupMenu.PopupSubMenuMenuItem(
                fmt(_('Creating %s (%s), started %s'), name, acceleratorLabel(entry.accelerator), timeLabel(entry.since)), true);
            item.icon.icon_name = 'content-loading-symbolic';
            item.menu.addAction(_('Cancel'), () => this._cancelCreate(name));
            this.menu.addMenuItem(item);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const acc = this._settings.get_string('default-accelerator');
        this.menu.addAction(fmt(_('New session (%s)'), acceleratorLabel(acc)), () => this._newSession(acc));
        const other = new PopupMenu.PopupSubMenuMenuItem(_('New session with…'));
        for (const a of ACCELERATORS)
            other.menu.addAction(acceleratorLabel(a), () => this._newSession(a));
        this.menu.addMenuItem(other);
        if (this._sessions.length > 1)
            this.menu.addAction(_('Stop all sessions'), () => this._stopAll());

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const refresh = this.menu.addAction(_('Refresh'), () => {
            this._paused = false;
            this._refresh(true);
        });
        // Keep the menu open while refreshing.
        refresh.activate = () => {
            this._paused = false;
            this._refresh(true);
        };
        this.menu.addAction(_('Open the scripts folder'), () => {
            const folder = this._settings.get_string('scripts-folder');
            if (folder)
                openUri(Gio.File.new_for_path(folder).get_uri());
            else
                this._onPreferences();
        });
        this.menu.addAction(_('Preferences'), () => this._onPreferences());
    }

    _addSession(s) {
        const key = s.name ?? s.endpoint;
        const stopping = this._stopping.has(key);
        const job = s.name ? this._scripts.get(s.name) : null;
        let title = s.name
            ? `${s.name} · ${s.hardware}`
            : fmt(_('Unnamed session · %s'), s.hardware);
        if (stopping)
            title += ` · ${_('stopping')}`;
        else if (job?.running)
            title += ` · ${fmt(_('running %s'), job.script)}`;

        const busy = stopping || job?.running;
        const item = new PopupMenu.PopupSubMenuMenuItem(title, busy);
        if (busy)
            item.icon.icon_name = 'content-loading-symbolic';
        const sub = item.menu;
        if (!s.name)
            this._addSubInfo(sub, fmt(_('Started outside this computer’s colab records (endpoint %s).'), s.endpoint));
        if (s.name && !stopping) {
            sub.addAction(_('Open in browser'), () => this._openInBrowser(s.name));
            for (const file of this._scriptFiles) {
                const folder = this._settings.get_string('scripts-folder');
                sub.addAction(fmt(_('Run %s'), file), () => this._runScript(s.name, GLib.build_filenamev([folder, file])));
            }
        }
        if (job) {
            const state = job.running ? _('running') : job.status === 0 ? _('done') : _('failed');
            sub.addAction(fmt(_('Log of %s (%s)'), job.script, state), () => openUri(Gio.File.new_for_path(job.logPath).get_uri()));
        }
        if (!stopping)
            sub.addAction(_('Stop'), () => this._stop(s));
        this.menu.addMenuItem(item);
    }

    _addSubInfo(menu, text) {
        const info = new PopupMenu.PopupMenuItem(text, {reactive: false, can_focus: false});
        info.label.clutter_text.line_wrap = true;
        menu.addMenuItem(info);
    }

    destroy() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        this._settingsIds.forEach(id => this._settings.disconnect(id));
        this.menu.disconnect(this._openId);
        this._runner.destroy();
        this._runner = null;
        super.destroy();
    }
});
