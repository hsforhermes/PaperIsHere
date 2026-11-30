// scripts/check.js — the check gate: the syntax checks, the link guard and the four
// grep-level guards that keep the idioms the v3 surfaces removed from coming back.
// No dependency: node's own fs and child_process only.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const SYNTAX_FILES = [
    'background.js',
    'page.js',
    'save.js',
    'actions.js',
    'content.js',
    'popup.js',
    'options.js',
    'settings.js'
];

const STYLE_FILES = ['ui.css', 'popup.html', 'options.html', 'content.js'];
const SURFACE_FILES = ['popup.html', 'options.html'];

const failures = [];

function fail(guard, message) {
    failures.push(`${guard}: ${message}`);
}

// ---- Syntax ----
for (const file of SYNTAX_FILES) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });
    if (result.status !== 0) fail('syntax', `${file}: ${(result.stderr || '').trim().split('\n')[0]}`);
}

// ---- Link guard: no markdown link in JavaScript ----
for (const file of SYNTAX_FILES) {
    const lines = read(file).split('\n');
    lines.forEach((line, index) => {
        if (/\[[^\]]*\]\(https?:\/\//.test(line)) fail('link', `${file}:${index + 1}`);
    });
}

// ---- Guard 1: a focus ring is replaced, never simply removed ----
for (const file of [...STYLE_FILES, ...SYNTAX_FILES]) {
    if (!fs.existsSync(path.join(root, file))) continue;
    const source = read(file);
    if (/outline:\s*(none|0)\b/.test(source) && !/outline:\s*2px/.test(source)) {
        fail('outline', `${file}: focus is removed without a replacement ring`);
    }
}

// ---- Guard 2: no !important in a shadow or popup style block ----
for (const file of STYLE_FILES) {
    if (!fs.existsSync(path.join(root, file))) continue;
    if (read(file).includes('!important')) fail('important', `${file}: carries !important`);
}

// ---- Guard 3: no role="menu", the pattern the design declined ----
for (const file of [...SURFACE_FILES, ...SYNTAX_FILES]) {
    if (!fs.existsSync(path.join(root, file))) continue;
    if (/role\s*=\s*["']menu["']/.test(read(file))) fail('role', `${file}: role="menu" is declined by the design`);
}

// ---- Guard 4: an id used by a click handler belongs to a real control ----
const CONTROL_TAGS = new Set(['button', 'select', 'input', 'a', 'label']);

function idTagsOf(html) {
    const tags = new Map();
    const pattern = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g;
    let match;
    while ((match = pattern.exec(html)) !== null) tags.set(match[2], { tag: match[1].toLowerCase(), source: match[0] });
    return tags;
}

function idsUsedByClickHandlers(script) {
    const byIdentifier = new Map();
    const byMember = new Map();

    const single = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*document\.getElementById\(\s*'([^']+)'\s*\)/g;
    let match;
    while ((match = single.exec(script)) !== null) byIdentifier.set(match[1], match[2]);

    const member = /([A-Za-z_$][\w$]*)\s*:\s*document\.getElementById\(\s*'([^']+)'\s*\)/g;
    while ((match = member.exec(script)) !== null) byMember.set(match[1], match[2]);

    const used = new Set();
    const handler = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\.addEventListener\(\s*'click'/g;
    while ((match = handler.exec(script)) !== null) {
        const expression = match[1];
        if (byIdentifier.has(expression)) used.add(byIdentifier.get(expression));
        const parts = expression.split('.');
        if (parts.length === 2 && byMember.has(parts[1])) used.add(byMember.get(parts[1]));
    }
    return used;
}

for (const htmlFile of SURFACE_FILES) {
    const scriptFile = htmlFile.replace(/\.html$/, '.js');
    if (!fs.existsSync(path.join(root, scriptFile))) continue;
    const tags = idTagsOf(read(htmlFile));
    for (const id of idsUsedByClickHandlers(read(scriptFile))) {
        const found = tags.get(id);
        if (!found) continue;
        if (!CONTROL_TAGS.has(found.tag)) {
            fail('control', `${htmlFile}: #${id} is a <${found.tag}> but carries a click handler`);
        }
        if (found.tag === 'label' && !/\bfor="/.test(found.source)) {
            fail('control', `${htmlFile}: #${id} is a label without for=`);
        }
    }
}

if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
}
console.log('SYNTAX_OK');
console.log('GUARDS_OK');
