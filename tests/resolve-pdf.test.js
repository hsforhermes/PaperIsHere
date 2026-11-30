// tests/resolve-pdf.test.js — the fetch-and-triage seam in the page's own context: one fake
// response per measured publisher row, a cross-origin refusal, and one attempt per URL.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadSave() {
    const sandbox = { URL, Blob, console };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'save.js'), 'utf8'), sandbox, { filename: 'save.js' });
    return sandbox;
}

function response({ status = 200, type = 'application/pdf', body } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status: status,
        headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? type : null) },
        blob: async () => body || new Blob(['%PDF-1.4 test'], { type: type })
    };
}

const LOCATION = { origin: 'https://onlinelibrary.wiley.com' };

test('a publisher PDF becomes a blob rewrapped as application/pdf', async () => {
    const sandbox = loadSave();
    const result = await sandbox.resolvePdf({
        fetch: async () => response(),
        location: { origin: 'https://arxiv.org' },
        url: 'https://arxiv.org/pdf/2101.00001'
    });
    assert.equal(result.ok, true);
    assert.equal(result.blob.type, 'application/pdf');
    assert.ok(result.blob.size > 0);
});

test('Springer answering 200 text/html at a .pdf URL becomes a reason and no save', async () => {
    const sandbox = loadSave();
    const result = await sandbox.resolvePdf({
        fetch: async () => response({ status: 200, type: 'text/html; charset=utf-8' }),
        location: { origin: 'https://link.springer.com' },
        url: 'https://link.springer.com/content/pdf/10.1007/abc.pdf'
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'HTML_RESPONSE');
    assert.equal(result.blob, undefined);
});

test('Wiley 403 and IEEE 418 become their own reasons', async () => {
    const wiley = await loadSave().resolvePdf({
        fetch: async () => response({ status: 403, type: 'text/html' }),
        location: LOCATION,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/abc'
    });
    assert.equal(wiley.reason, 'http-403');

    const ieee = await loadSave().resolvePdf({
        fetch: async () => response({ status: 418, type: 'text/html' }),
        location: { origin: 'https://ieeexplore.ieee.org' },
        url: 'https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=1'
    });
    assert.equal(ieee.reason, 'http-418');
});

test('a login page served as text/html is never saved as a PDF', async () => {
    const result = await loadSave().resolvePdf({
        fetch: async () => response({ status: 200, type: 'text/html' }),
        location: LOCATION,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/abc'
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'HTML_RESPONSE');
});

test('one attempt per URL: a one-time link is never consumed twice', async () => {
    const sandbox = loadSave();
    let calls = 0;
    const doFetch = async () => { calls++; return response({ status: 403, type: 'text/html' }); };
    const first = await sandbox.resolvePdf({ fetch: doFetch, location: LOCATION, url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/once' });
    const second = await sandbox.resolvePdf({ fetch: doFetch, location: LOCATION, url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/once' });
    assert.equal(first.reason, 'http-403');
    assert.equal(second.reason, 'ALREADY_ATTEMPTED');
    assert.equal(calls, 1);
});

test('a cross-origin location is refused before any fetch, so the worker path handles it', async () => {
    let calls = 0;
    const result = await loadSave().resolvePdf({
        fetch: async () => { calls++; return response(); },
        location: LOCATION,
        url: 'https://repository.example.org/open-access.pdf'
    });
    assert.equal(result.reason, 'CROSS_ORIGIN');
    assert.equal(calls, 0);
});

test('a transfer above the cap is a reason, not a stalled tab', async () => {
    const result = await loadSave().resolvePdf({
        fetch: async () => response(),
        location: LOCATION,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/big',
        maxBytes: 4
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'TOO_LARGE');
});

test('a network failure is a reason, never a hang', async () => {
    const result = await loadSave().resolvePdf({
        fetch: async () => { throw new Error('offline'); },
        location: LOCATION,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/abc'
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'NETWORK');
});
