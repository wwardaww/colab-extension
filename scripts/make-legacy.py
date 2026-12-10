#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Convert the ESM sources (GNOME 45-50) to legacy imports (GNOME 42-44),
so there is one source tree. Only the import/export boilerplate differs.

    scripts/make-legacy.py OUTDIR    write extension.js, prefs.js, lib/, ui/
    scripts/make-legacy.py --check   convert into a temporary folder (CI)
"""
import posixpath
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ['extension.js', 'prefs.js', *sorted(p.relative_to(ROOT).as_posix()
                                              for d in ('lib', 'ui') for p in (ROOT / d).rglob('*.js'))]

GENERATED = ('// GENERATED for GNOME 42-44 from {src} by scripts/make-legacy.py.\n')

SHELL_UI = re.compile(r"import (?:\* as (\w+)|\{(\w+)\}) from 'resource:///org/gnome/shell/ui/(\w+)\.js';")
EXT_API = re.compile(r"import \{([^}]*)\} from 'resource:///org/gnome/(?:shell/extensions/extension|Shell/Extensions/js/extensions/prefs)\.js';")
GI = re.compile(r"import (\w+) from 'gi://(\w+)';")
LOCAL = re.compile(r"import \{([^}]*)\} from '(\.\.?/[^']+)\.js';")


def module_path(spec, here):
    """'../lib/cli' seen from 'ui/indicator.js' -> 'lib.cli'."""
    path = posixpath.normpath(posixpath.join(posixpath.dirname(here), spec))
    assert not path.startswith('..'), (spec, here)
    return path.replace('/', '.')


def join_imports(lines):
    """Put multi-line `import {\\n a,\\n} from '...';` on one line."""
    out, buf = [], None
    for line in lines:
        if buf is not None:
            buf += ' ' + line.strip()
            if line.rstrip().endswith(';'):
                out.append(re.sub(r'\{\s*', '{', re.sub(r',?\s*\}', '}', buf)))
                buf = None
            continue
        if line.startswith('import ') and not line.rstrip().endswith(';'):
            buf = line
        else:
            out.append(line)
    return out


def convert(src, here):
    gi, head, body, wants_gettext = [], [], [], False
    for line in join_imports(src.splitlines()):
        if (m := GI.fullmatch(line)):
            assert m.group(1) == m.group(2), line
            gi.append(m.group(1))
        elif (m := SHELL_UI.fullmatch(line)):
            name = m.group(1) or m.group(2)
            head.append(f'const {name} = imports.ui.{m.group(3)};' if m.group(1)
                        else f'const {{{name}}} = imports.ui.{m.group(3)};')
        elif (m := EXT_API.fullmatch(line)):
            wants_gettext = 'gettext as _' in m.group(1)
        elif (m := LOCAL.fullmatch(line)):
            names = re.sub(r'(\w+) as (\w+)', r'\1: \2', m.group(1))
            head.append(f'const {{{names}}} = Me.imports.{module_path(m.group(2), here)};')
        elif line.startswith('import '):
            raise SystemExit(f'{here}: cannot convert: {line}')
        else:
            body.append(line)
    text = '\n'.join(body) + '\n'

    # Exports become `var` / plain functions, which legacy imports expose.
    text = re.sub(r'^export (const|let) ', 'var ', text, flags=re.M)
    text = re.sub(r'^export (async )?function ', r'\1function ', text, flags=re.M)
    text = re.sub(r'^export class (\w+)(.*\{\})$', r'var \1 = class \1\2;', text, flags=re.M)
    text = re.sub(r'^export class (\w+)(.*?)^}$',r'var \1 = class \1\2};', text, flags=re.M | re.S)

    tail = ''
    if here == 'extension.js':
        m = re.search(r'^export default class (\w+) extends Extension \{\n', text, flags=re.M)
        cls = m.group(1)
        text = text.replace(m.group(0), f'class {cls} {{\n'
                            '    constructor() {\n'
                            '        this.path = Me.path;\n'
                            '        this.uuid = Me.metadata.uuid;\n'
                            '    }\n\n'
                            '    getSettings() {\n'
                            '        return ExtensionUtils.getSettings();\n'
                            '    }\n\n'
                            '    openPreferences() {\n'
                            '        ExtensionUtils.openPrefs();\n'
                            '    }\n\n')
        tail = ('\n/* exported init */\nfunction init() {\n    ExtensionUtils.initTranslations();\n'
                f'    return new {cls}();\n}}\n')
    elif here == 'prefs.js':
        text = text[:text.index('export default class')].rstrip() + '\n'
        tail = ('\n/* exported init fillPreferencesWindow */\nfunction init() {\n'
                '    ExtensionUtils.initTranslations();\n}\n\n'
                'function fillPreferencesWindow(window) {\n'
                '    fillWindow(window, ExtensionUtils.getSettings());\n}\n')
    if re.search(r'^\s*(export|import) ', re.sub(r'//.*', '', text), flags=re.M) or 'import(' in text:
        raise SystemExit(f'{here}: import/export left after conversion')

    lead = []
    lines = text.splitlines(keepends=True)
    while lines and lines[0].startswith('//'):
        lead.append(lines.pop(0))
    parts = [''.join(lead) + GENERATED.format(src=here)]
    if gi:
        parts.append(f"const {{{', '.join(gi)}}} = imports.gi;\n")
    needs_me = any('Me.imports' in h for h in head) or 'Me.' in text
    utils = needs_me or wants_gettext or here in ('extension.js', 'prefs.js')
    parts.append(('const ExtensionUtils = imports.misc.extensionUtils;\n' if utils else '')
                 + ('const Me = ExtensionUtils.getCurrentExtension();\n' if needs_me else '')
                 + ''.join(f'{h}\n' for h in head)
                 + ('const _ = ExtensionUtils.gettext;\n' if wants_gettext else ''))
    body = re.sub(r'\n{3,}', '\n\n', ''.join(lines).lstrip('\n'))
    return '\n'.join(parts) + '\n' + body + tail


def write(out):
    for rel in SOURCES:
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(convert((ROOT / rel).read_text(), rel))


def main():
    if sys.argv[1:] == ['--check']:
        with tempfile.TemporaryDirectory() as tmp:
            write(Path(tmp))
        return
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    write(Path(sys.argv[1]))


if __name__ == '__main__':
    main()
