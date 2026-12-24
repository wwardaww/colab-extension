// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for the app's pure helpers: gjs -m tests/run.js  (no display needed)
import System from 'system';
import {
    acceleratorArgs, acceleratorLabel, autostopUnit, bashCell, cleanError, isScript,
    newArgs, parseSessions, parseUsage, scriptArgs, sessionName, stopArgs,
} from '../app/colab.js';
import {validate} from '../app/settings.js';

let failed = 0;
let passed = 0;
function eq(actual, expected, name) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        passed++;
    } else {
        failed++;
        print(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`);
    }
}

function throws(fn, name) {
    try {
        fn();
        eq('no error', 'an error', name);
    } catch {
        passed++;
    }
}

// `colab sessions`, format from colab_cli/commands/session.py (0.8.1)
const sessions = parseSessions([
    '[colab] A newer version is available.',
    '[qwen] m-s-ase1a10-gahkg2pcgvvy | Hardware: G4 | Shape: Standard | Variant: GPU',
    '[?] m-s-orphan-1 | Hardware: CPU | Shape: High-RAM | Variant: DEFAULT',
    '[t] m-s-x | Hardware: A100 | Shape: Standard | Variant: GPU | Status: BUSY (train.py)',
].join('\n'));
eq(sessions.length, 3, 'three sessions, notices skipped');
eq(sessions[0], {name: 'qwen', endpoint: 'm-s-ase1a10-gahkg2pcgvvy', hardware: 'G4', shape: 'Standard', variant: 'GPU', status: null}, 'named session');
eq(sessions[1].name, null, 'orphan has no name');
eq(sessions[2].status, 'BUSY (train.py)', 'status column');
eq(parseSessions('[colab] No active sessions found on server.\n'), [], 'no sessions');

eq(parseUsage('Current balance: 3000.00 compute units\nUsage rate: 0.00/hr\nActive assignments: 0\n'),
    {balance: 3000, rate: 0, active: 0}, 'usage');
eq(parseUsage('Current balance: 1,234.50 compute units\n').balance, 1234.5, 'usage with comma');
eq(parseUsage('nothing').balance, null, 'usage unparsable');

eq(acceleratorArgs('CPU'), [], 'cpu');
eq(acceleratorArgs('g4'), ['--gpu', 'G4'], 'gpu');
eq(acceleratorArgs('V6E1'), ['--tpu', 'v6e1'], 'tpu');
eq(acceleratorLabel('V5E1'), 'TPU v5e-1', 'tpu label');
eq(newArgs({name: 'a', accelerator: 'A100', highMem: true}), ['new', '-s', 'a', '--gpu', 'A100', '--high-mem'], 'new args');
eq(stopArgs({name: 'a', endpoint: 'e'}), ['stop', '-s', 'a'], 'stop by name');
eq(stopArgs({name: null, endpoint: 'e'}), ['stop', '-s', 'e'], 'stop orphan by endpoint');

eq(scriptArgs('s', '/x/setup.py'), {args: ['exec', '-s', 's', '--timeout', '0', '-f', '/x/setup.py'], bash: false}, 'py script');
eq(scriptArgs('s', '/x/nb.IPYNB').bash, false, 'notebook');
eq(scriptArgs('s', '/x/setup.sh'), {args: ['exec', '-s', 's', '--timeout', '0'], bash: true}, 'sh script');
eq(scriptArgs('s', '/x/readme.md'), null, 'not a script');
eq(bashCell('#!/bin/bash\necho hi'), '%%bash\n#!/bin/bash\necho hi\n', 'bash cell');
eq([isScript('a.py'), isScript('.hidden.sh'), isScript('b.txt')], [true, false, false], 'isScript');

const d = new Date(2026, 11, 10, 4, 5);
eq(sessionName('gnome', d), 'gnome-1210-0405', 'session name');
eq(sessionName('My Box!', d), 'my-box-1210-0405', 'session name sanitized');
eq(sessionName('', d, ['colab-1210-0405']), 'colab-1210-0405-2', 'session name unique');

eq(cleanError('╭─ Error ─╮\n│ Session \'x\' not found. │\n╰──────╯'), "Session 'x' not found.", 'clean error box');
eq(cleanError("[colab] Creating session 'a'...\nHTTP 400: quota"), 'HTTP 400: quota', 'clean error progress');

const unit = autostopUnit({colab: '/home/u/.local/bin/colab', app: '/home/u/my apps/colab-sessions'});
eq(unit.includes('Environment="COLAB=/home/u/.local/bin/colab" "APP=/home/u/my apps/colab-sessions"'), true, 'unit env quoted');
eq(unit.includes('ExecStop=/bin/sh -c \'[ -e "$${APP}" ] || exit 0; exec "$${COLAB}" stop --all\''), true, 'unit stop');
eq(unit.includes('WantedBy=graphical-session.target'), true, 'unit target');
eq(autostopUnit({colab: null, app: '/e'}).includes('ExecStop=/bin/true'), true, 'neutral unit');
eq(autostopUnit({colab: '/a$b%c', app: '/e'}).includes('"COLAB=/a$$b%%c"'), true, 'unit escapes $ and %');

eq(validate('DefaultAccelerator', 'g4'), 'G4', 'accelerator upper case');
eq(validate('RefreshInterval', 99999), 3600, 'refresh capped');
throws(() => validate('StartupScript', '../x.sh'), 'startup script must be a file name');
throws(() => validate('HighMem', 'yes'), 'type checked');
throws(() => validate('DefaultAccelerator', 'B200'), 'unknown accelerator');

print(`${passed} passed, ${failed} failed`);
if (failed)
    System.exit(1);
