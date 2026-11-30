// tests/settings.test.js — no silent default substitution, folder stripping, origin
// normalisation, per-field errors and the dirty-only save model.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sandbox = { URL };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8'), sandbox, { filename: 'settings.js' });
const { normaliseMirror, validateSettings, dirtySettings } = sandbox;

test('a mirror normalises to its origin, and a mistyped one is null', () => {
    assert.equal(normaliseMirror('sci-hub.st'), 'https://sci-hub.st');
    assert.equal(normaliseMirror('https://libgen.li/index.php?x=1'), 'https://libgen.li');
    assert.equal(normaliseMirror('  http://annas-archive.org/  '), 'http://annas-archive.org');
    assert.equal(normaliseMirror('not a domain'), null);
    assert.equal(normaliseMirror('ftp://libgen.li'), null);
    assert.equal(normaliseMirror(''), null);
});

test('the save folder keeps its words and loses the characters a path cannot hold', () => {
    const { values, errors } = validateSettings({
        saveFolder: 'Papers/2024', namingStyle: 'kebab', geminiOptIn: false
    });
    assert.equal(errors.saveFolder, undefined);
    assert.equal(values.saveFolder, 'Papers2024');
});

test('an empty folder blocks Save and is never replaced by a hard-coded default', () => {
    const { values, errors } = validateSettings({ saveFolder: '  ', namingStyle: 'kebab', geminiOptIn: false });
    assert.ok(errors.saveFolder);
    assert.equal(values.saveFolder, undefined);
});

test('an invalid mirror keeps the user text and blocks Save', () => {
    const { values, errors } = validateSettings({
        saveFolder: 'Papers',
        namingStyle: 'kebab',
        geminiOptIn: false,
        libgenDomain: 'libgen dot li'
    });
    assert.ok(errors.libgenDomain);
    assert.equal(values.libgenDomain, undefined);
});

test('an empty mirror field is simply not set, so a seed is never written as a user override', () => {
    const { values, errors } = validateSettings({ saveFolder: 'Papers', namingStyle: 'kebab', geminiOptIn: false, libgenDomain: '' });
    assert.equal(errors.libgenDomain, undefined);
    assert.ok(!('libgenDomain' in values));
});

test('the key must be present when AI naming is on', () => {
    const off = validateSettings({ saveFolder: 'Papers', namingStyle: 'kebab', geminiOptIn: false, geminiApiKey: '' });
    assert.equal(off.errors.geminiApiKey, undefined);

    const on = validateSettings({ saveFolder: 'Papers', namingStyle: 'kebab', geminiOptIn: true, geminiApiKey: '  ' });
    assert.ok(on.errors.geminiApiKey);

    const onWithKey = validateSettings({ saveFolder: 'Papers', namingStyle: 'kebab', geminiOptIn: true, geminiApiKey: 'abc123' });
    assert.equal(onWithKey.errors.geminiApiKey, undefined);
    assert.equal(onWithKey.values.geminiApiKey, 'abc123');
});

test('an unknown naming style falls back to kebab, because a select cannot be wrong', () => {
    const { values } = validateSettings({ saveFolder: 'Papers', namingStyle: 'nonsense', geminiOptIn: false });
    assert.equal(values.namingStyle, 'kebab');
});

test('only the fields that really changed are written', () => {
    const saved = { saveFolder: 'Papers', geminiOptIn: false, geminiApiKey: '' };
    const next = { saveFolder: 'Papers', geminiOptIn: true, geminiApiKey: '' };
    assert.deepEqual(JSON.parse(JSON.stringify(dirtySettings(saved, next))), { geminiOptIn: true });
});
