// SPDX-License-Identifier: GPL-2.0-or-later
// Pure helpers around the official `colab` command line tool
// (google-colab-cli): argument lists, parsers for its text output and the
// text of the autostop unit. No GNOME imports, so the tests run in plain gjs.

/** What "New session with" offers, in the order of the menu. */
export const ACCELERATORS = ['CPU', 'T4', 'L4', 'G4', 'H100', 'A100', 'V5E1', 'V6E1'];
const TPUS = ['V5E1', 'V6E1'];

/** Files in the scripts folder that can run on a session. */
export const SCRIPT_EXTENSIONS = ['.py', '.ipynb', '.sh'];

/**
 * Fill the %s placeholders of a (translated) string in order. Used instead
 * of String.prototype.format, which is a GNOME Shell addition.
 */
export function fmt(template, ...args) {
    let i = 0;
    return template.replace(/%s/g, () => String(args[i++] ?? ''));
}

export const INSTALL_URL = 'https://github.com/googlecolab/google-colab-cli';
export const INSTALL_COMMAND = 'uv tool install google-colab-cli';

// `colab sessions` / `colab status` print one line per session:
// [name] endpoint | Hardware: X | Shape: Y | Variant: Z[ | Status: W]
// The name is "?" for a runtime that has no local record (an orphan).
const SESSION_LINE = /^\[(.*)\] (\S+) \| Hardware: (.+?) \| Shape: (.+?) \| Variant: (.+?)(?: \| Status: (.+))?$/;

/**
 * @param {string} text stdout of `colab sessions`
 * @returns {{name: ?string, endpoint: string, hardware: string, shape: string, variant: string, status: ?string}[]}
 */
export function parseSessions(text) {
    const sessions = [];
    for (const line of text.split('\n')) {
        const m = SESSION_LINE.exec(line.trim());
        if (!m)
            continue;
        sessions.push({
            name: m[1] === '?' ? null : m[1],
            endpoint: m[2],
            hardware: m[3],
            shape: m[4],
            variant: m[5],
            status: m[6] ?? null,
        });
    }
    return sessions;
}

/**
 * @param {string} text stdout of `colab usage`
 * @returns {{balance: ?number, rate: ?number, active: ?number}}
 */
export function parseUsage(text) {
    const num = re => {
        const m = re.exec(text);
        return m ? Number(m[1].replace(/,/g, '')) : null;
    };
    return {
        balance: num(/Current balance:\s*([\d.,]+)/),
        rate: num(/Usage rate:\s*([\d.,]+)/),
        active: num(/Active assignments:\s*(\d+)/),
    };
}

export function acceleratorArgs(accelerator) {
    const acc = (accelerator || 'CPU').toUpperCase();
    if (acc === 'CPU')
        return [];
    if (TPUS.includes(acc))
        return ['--tpu', acc.toLowerCase()];
    return ['--gpu', acc];
}

/** A readable label: "TPU v6e-1" instead of "V6E1". */
export function acceleratorLabel(accelerator) {
    const acc = (accelerator || 'CPU').toUpperCase();
    if (TPUS.includes(acc))
        return `TPU ${acc.slice(0, 3).toLowerCase()}-${acc.slice(3)}`;
    return acc;
}

export function newArgs({name, accelerator, highMem}) {
    return ['new', '-s', name, ...acceleratorArgs(accelerator), ...(highMem ? ['--high-mem'] : [])];
}

/** Stop by name, or by endpoint for a runtime with no local record. */
export function stopArgs(session) {
    return ['stop', '-s', session.name ?? session.endpoint];
}

/**
 * How to run a local script on a session. Python files and notebooks go
 * through `colab exec -f`; shell scripts are sent as a `%%bash` cell on
 * stdin, which needs no SSH key (see `colab skill`).
 *
 * @returns {?{args: string[], bash: boolean}} null for other files
 */
export function scriptArgs(sessionName, path) {
    const lower = path.toLowerCase();
    const base = ['exec', '-s', sessionName, '--timeout', '0'];
    if (lower.endsWith('.py') || lower.endsWith('.ipynb'))
        return {args: [...base, '-f', path], bash: false};
    if (lower.endsWith('.sh'))
        return {args: base, bash: true};
    return null;
}

export function bashCell(content) {
    return `%%bash\n${content}${content.endsWith('\n') ? '' : '\n'}`;
}

export function isScript(fileName) {
    const lower = fileName.toLowerCase();
    return !fileName.startsWith('.') && SCRIPT_EXTENSIONS.some(ext => lower.endsWith(ext));
}

/**
 * A session name like "gnome-1210-0415", unique among `taken`.
 *
 * @param {string} prefix
 * @param {Date} date
 * @param {string[]} taken
 */
export function sessionName(prefix, date, taken = []) {
    const clean = (prefix || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'colab';
    const pad = n => String(n).padStart(2, '0');
    const base = `${clean}-${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
    let name = base;
    for (let i = 2; taken.includes(name); i++)
        name = `${base}-${i}`;
    return name;
}

/**
 * The useful part of an error: drops the box drawing of rich/typer error
 * panels and progress lines, keeps the last few lines.
 */
export function cleanError(text, maxLines = 3) {
    const lines = text.split('\n')
        .map(l => l.replace(/[╭╮╰╯│─]/g, '').replace(/\s+/g, ' ').trim())
        .filter(l => l && l !== 'Error' && !/^\[colab\] (Creating|Stopping) /.test(l));
    return lines.slice(-maxLines).join('\n');
}

// systemd unescapes "\\" and "\"" inside double quotes, and expands "$" and "%".
function systemdQuote(value) {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '$$$$').replace(/%/g, '%%')}"`;
}

export const AUTOSTOP_UNIT = 'colab-sessions-autostop.service';

/**
 * A user unit that is "active" for as long as the graphical session runs.
 * When the session ends (log out, reboot, shut down) systemd stops it, and
 * stopping it runs `colab stop --all`, while the network and the keyring
 * (where the colab CLI keeps its login) are still up. If the extension has
 * been removed, the stop does nothing.
 *
 * @param {object} p
 * @param {?string} p.colab absolute path of the colab CLI, null for a unit
 *   that stops nothing (used while removing it)
 * @param {string} p.extensionDir
 */
export function autostopUnit({colab, extensionDir}) {
    const stop = colab
        ? "/bin/sh -c '[ -d \"$${EXTDIR}\" ] || exit 0; exec \"$${COLAB}\" stop --all'"
        : '/bin/true';
    return `# Written by the "Colab Sessions" GNOME Shell extension. Turn it off in
# the extension's preferences ("Stop all sessions when I log out or shut
# down") instead of editing this file.
[Unit]
Description=Stop all Google Colab sessions at the end of the desktop session
PartOf=graphical-session.target
After=graphical-session.target gnome-keyring-daemon.service dbus.socket

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=${systemdQuote(`COLAB=${colab ?? ''}`)} ${systemdQuote(`EXTDIR=${extensionDir}`)} NO_COLOR=1 TERM=dumb
ExecStart=/bin/true
ExecStop=${stop}
TimeoutStopSec=90

[Install]
WantedBy=graphical-session.target
`;
}
