// SPDX-License-Identifier: GPL-2.0-or-later
// The io.github.wwardaww.ColabSessions1 D-Bus object: keeps the list of
// Colab sessions up to date, creates and stops them, runs scripts on them,
// and owns the "stop all sessions at log out" unit.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {disableAutostop, enableAutostop} from './autostop.js';
import {
    ACCELERATORS, INSTALL_COMMAND, acceleratorLabel, bashCell, cleanError, isScript,
    newArgs, parseSessions, parseUsage, scriptArgs, sessionName,
} from './colab.js';
import {VERSION} from './config.js';
import {ColabNotFoundError, findColab, listFolder, logDir, readFile, runColab} from './runner.js';
import {DEFAULTS, Settings} from './settings.js';

// A command that waits longer than this is most likely waiting for the
// Google sign-in in the browser.
const COMMAND_TIMEOUT = 60;
const SIGN_IN_TIMEOUT = 300;

const fileStamp = date => date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export class ColabService {
    /**
     * @param {object} params
     * @param {string} params.interfaceXml
     * @param {string} params.launcher path checked by the autostop unit
     * @param {Settings} [params.settings]
     */
    constructor({interfaceXml, launcher, settings = new Settings()}) {
        this._launcher = launcher;
        this._settings = settings;
        this._impl = Gio.DBusExportedObject.wrapJSObject(interfaceXml, this);

        this._status = 'loading';
        this._statusMessage = '';
        this._remote = [];             // parsed `colab sessions`
        this._creating = new Map();    // name -> {accelerator, proc, cancelled}
        this._stopping = new Set();    // names and endpoints
        this._scriptJobs = new Map();  // session name -> {script, log, running}
        this._balance = -1;
        this._rate = -1;
        this._scripts = [];
        this._refreshing = null;
        this._timerId = 0;
    }

    export(connection, path) {
        this._impl.export(connection, path);
        this._schedule();
        this._syncAutostop();
        this._scanScripts();
        this.Refresh();
    }

    unexport() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        this._impl.unexport();
    }

    // --- properties ----------------------------------------------------------

    get Version() {
        return VERSION;
    }

    get Status() {
        return this._status;
    }

    get StatusMessage() {
        return this._statusMessage;
    }

    get Sessions() {
        const s = v => new GLib.Variant('s', v);
        const list = this._remote.map(r => {
            const job = r.name ? this._scriptJobs.get(r.name) : null;
            let state = 'running';
            if (this._stopping.has(r.name ?? r.endpoint))
                state = 'stopping';
            return {
                name: s(r.name ?? ''),
                endpoint: s(r.endpoint),
                hardware: s(r.hardware),
                state: s(state),
                script: s(job?.running ? job.script : ''),
                log: s(job?.log ?? ''),
            };
        });
        for (const [name, entry] of this._creating) {
            list.push({
                name: s(name), endpoint: s(''), hardware: s(acceleratorLabel(entry.accelerator)),
                state: s('creating'), script: s(''), log: s(''),
            });
        }
        return list;
    }

    get Balance() {
        return this._balance;
    }

    get UsageRate() {
        return this._rate;
    }

    get Scripts() {
        return this._scripts;
    }

    get Accelerators() {
        return ACCELERATORS;
    }

    // --- settings ------------------------------------------------------------

    _setSetting(key, value) {
        if (!this._settings.set(key, value))
            return;
        this._changed(key);
        if (key === 'StopOnLogout')
            this._syncAutostop();
        else if (key === 'RefreshInterval')
            this._schedule();
        else if (key === 'ScriptsFolder')
            this._scanScripts();
    }

    // --- methods -------------------------------------------------------------

    Refresh() {
        // Only SignIn() runs colab again after a sign-in timeout, so that a
        // refresh never opens the sign-in page in the browser by itself.
        if (this._status !== 'signed-out')
            this._refresh(COMMAND_TIMEOUT);
        this._scanScripts();
    }

    SignIn() {
        this._status = 'loading';
        this._statusMessage = '';
        this._changed('Status', 'StatusMessage');
        this._refresh(SIGN_IN_TIMEOUT);
    }

    NewSession(accelerator) {
        const acc = (accelerator || this._settings.get('DefaultAccelerator')).toUpperCase();
        if (!ACCELERATORS.includes(acc))
            throw new Error(`unknown accelerator ${accelerator}`);
        const taken = [...this._remote.map(r => r.name).filter(Boolean), ...this._creating.keys()];
        const name = sessionName(this._settings.get('NamePrefix'), new Date(), taken);
        this._create(name, acc);
        return name;
    }

    CancelNewSession(name) {
        const entry = this._creating.get(name);
        if (!entry)
            throw new Error(`no session ${name} is being created`);
        entry.cancelled = true;
        entry.proc?.force_exit();
    }

    StopSession(session) {
        const known = this._remote.some(r => r.name === session || r.endpoint === session);
        if (!known)
            throw new Error(`no session ${session}`);
        this._stop([session]);
    }

    StopAllSessions() {
        this._stop(this._remote.map(r => r.name ?? r.endpoint));
    }

    RunScript(session, script) {
        if (!this._remote.some(r => r.name === session))
            throw new Error(`no session ${session}`);
        const folder = this._settings.get('ScriptsFolder');
        if (!folder || !isScript(script) || script.includes('/'))
            throw new Error(`${script} is not a script in the scripts folder`);
        return this._runScript(session, script);
    }

    async GetBrowserUrlAsync([session], invocation) {
        try {
            const res = await runColab(['url', '-s', session], {timeout: COMMAND_TIMEOUT});
            const url = res.stdout.split('\n').map(l => l.trim()).find(l => l.startsWith('https://'));
            if (!url)
                throw new Error(cleanError(res.stderr || res.stdout) || `no link for ${session}`);
            invocation.return_value(new GLib.Variant('(s)', [url]));
        } catch (e) {
            invocation.return_error_literal(Gio.DBusError, Gio.DBusError.FAILED, e.message);
        }
    }

    // --- work ----------------------------------------------------------------

    _refresh(timeout) {
        this._refreshing ??= this._doRefresh(timeout).finally(() => {
            this._refreshing = null;
        });
        return this._refreshing;
    }

    async _doRefresh(timeout) {
        let status = 'ready';
        let message = '';
        try {
            const res = await runColab(['sessions'], {timeout});
            if (res.ok) {
                this._remote = parseSessions(res.stdout);
                const usage = await runColab(['usage'], {timeout: COMMAND_TIMEOUT});
                const {balance, rate} = usage.ok ? parseUsage(usage.stdout) : {};
                this._balance = balance ?? -1;
                this._rate = rate ?? -1;
            } else if (res.killed) {
                status = 'signed-out';
                message = 'No answer from colab. If you are not signed in yet, sign in to Google.';
            } else {
                status = 'error';
                message = cleanError(res.stderr || res.stdout) || 'colab sessions failed';
            }
        } catch (e) {
            if (e instanceof ColabNotFoundError) {
                status = 'no-cli';
                message = `The colab command line tool is not installed: ${INSTALL_COMMAND}`;
            } else {
                status = 'error';
                message = e.message;
            }
        }
        this._status = status;
        this._statusMessage = message;
        this._changed('Status', 'StatusMessage', 'Sessions', 'Balance', 'UsageRate');
    }

    async _create(name, accelerator) {
        const entry = {accelerator, proc: null, cancelled: false};
        this._creating.set(name, entry);
        this._changed('Sessions');
        let res;
        try {
            res = await runColab(newArgs({name, accelerator, highMem: this._settings.get('HighMem')}), {
                onStart: proc => {
                    entry.proc = proc;
                },
            });
        } catch (e) {
            res = {ok: false, stderr: e.message, stdout: ''};
        }
        this._creating.delete(name);
        if (res.ok) {
            this._emit('session-ready', name, `${name} (${acceleratorLabel(accelerator)}) is ready`);
            await this._refresh(COMMAND_TIMEOUT);
            this._runStartupScript(name);
        } else {
            const why = entry.cancelled
                ? 'Cancelled. If Colab already gave out the machine, it shows up as an unnamed session.'
                : cleanError(res.stderr || res.stdout);
            this._emit('session-failed', name, why);
            await this._refresh(COMMAND_TIMEOUT);
        }
    }

    _runStartupScript(name) {
        const script = this._settings.get('StartupScript');
        if (this._settings.get('RunStartupScript') && script && this._settings.get('ScriptsFolder'))
            this._runScript(name, script);
    }

    /** @returns {string} the log file */
    _runScript(name, script) {
        const path = GLib.build_filenamev([this._settings.get('ScriptsFolder'), script]);
        const log = GLib.build_filenamev([logDir(), `${name}-${fileStamp(new Date())}-${script}.log`]);
        const job = {script, log, running: true};
        this._scriptJobs.set(name, job);
        this._changed('Sessions');
        this._doRunScript(name, path, job);
        return log;
    }

    async _doRunScript(name, path, job) {
        let ok = false;
        try {
            const how = scriptArgs(name, path);
            let stdin = null;
            if (how.bash) {
                const content = await readFile(path);
                if (content === null)
                    throw new Error(`cannot read ${path}`);
                stdin = bashCell(content);
            } else if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
                throw new Error(`cannot read ${path}`);
            }
            ok = (await runColab(how.args, {stdin, logPath: job.log})).ok;
        } catch (e) {
            console.warn(`${job.script} on ${name}: ${e.message}`);
        }
        job.running = false;
        this._emit(ok ? 'script-finished' : 'script-failed', name, job.script);
        this._changed('Sessions');
    }

    async _stop(keys) {
        keys.forEach(k => this._stopping.add(k));
        this._changed('Sessions');
        // One at a time: the colab CLI locks its state file anyway.
        for (const key of keys) {
            try {
                const res = await runColab(['stop', '-s', key]);
                if (!res.ok)
                    this._emit('stop-failed', key, cleanError(res.stderr || res.stdout));
            } catch (e) {
                this._emit('stop-failed', key, e.message);
            }
            this._stopping.delete(key);
        }
        await this._refresh(COMMAND_TIMEOUT);
    }

    async _scanScripts() {
        const names = (await listFolder(this._settings.get('ScriptsFolder'))).filter(isScript);
        if (names.join('\n') !== this._scripts.join('\n')) {
            this._scripts = names;
            this._changed('Scripts');
        }
    }

    _schedule() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        const seconds = this._settings.get('RefreshInterval');
        if (seconds > 0) {
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
                this.Refresh();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _syncAutostop() {
        const job = this._settings.get('StopOnLogout')
            ? enableAutostop(findColab(), this._launcher)
            : disableAutostop(this._launcher);
        job.catch(e => console.warn(`autostop: ${e.message}`));
    }

    _emit(kind, session, message) {
        this._impl.emit_signal('Event', new GLib.Variant('(sss)', [kind, session, message]));
    }

    _changed(...names) {
        const info = this._impl.get_info();
        for (const name of names)
            this._impl.emit_property_changed(name, new GLib.Variant(info.lookup_property(name).signature, this[name]));
    }
}

// The settings are plain read/write properties backed by Settings.
for (const key of Object.keys(DEFAULTS)) {
    Object.defineProperty(ColabService.prototype, key, {
        get() {
            return this._settings.get(key);
        },
        set(value) {
            this._setSetting(key, value);
        },
    });
}
