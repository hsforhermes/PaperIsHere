// tests/save.test.js — the Direct Save contract: Saving… → Saved · <filename> / Failed — <reason>
// in a control that never resizes, the Restricted Access gate before any fetch, the worker
// path for a cross-origin location, and one phrase per reason code.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Second adapter: a fake element, a fake document and a fake chrome. Timers with a delay are
// captured so the restore can be fired on demand instead of waited for.
function loadSave({ reply } = {}) {
    const sent = [];
    const timers = [];
    const sandbox = {
        console,
        URL,
        Blob,
        chrome: {
            runtime: {
                lastError: null,
                sendMessage: (message, callback) => {
                    sent.push(message);
                    const answer = reply ? reply(message) : { success: true, filename: 'Renamed Papers/2015-SmithJ-x.pdf' };
                    if (callback) setTimeout(() => callback(answer), 0);
                }
            }
        },
        setTimeout: (fn, ms) => {
            if (!ms) { fn(); return 0; }
            timers.push({ fn: fn, ms: ms });
            return timers.length;
        }
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'save.js'), 'utf8'), sandbox, { filename: 'save.js' });
    return { sandbox, sent, timers };
}

function fakeElement(text = 'Save PDF') {
    return { innerHTML: text, style: { pointerEvents: 'auto', outline: '' }, dataset: {} };
}

function pdfResponse({ status = 200, type = 'application/pdf' } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status: status,
        headers: { get: () => type },
        blob: async () => new Blob(['%PDF-1.4'], { type: type })
    };
}

function env(overrides = {}) {
    const clicked = [];
    return Object.assign({
        location: { origin: 'https://onlinelibrary.wiley.com' },
        fetch: async () => pdfResponse(),
        createObjectURL: () => 'blob:https://onlinelibrary.wiley.com/1',
        revokeObjectURL: () => {},
        document: {
            body: { appendChild: () => {} },
            createElement: () => {
                const anchor = {
                    href: '',
                    download: '',
                    click: () => clicked.push(anchor.download),
                    remove: () => {}
                };
                return anchor;
            }
        },
        __clicked: clicked
    }, overrides);
}

const PAGE = { doi: '10.1/x', isbn: null, text: 'body', title: 'A paper', restricted: false };

test('a save says Saving…, then Saved · <filename>, then puts the control back', async () => {
    const { sandbox, sent, timers } = loadSave();
    const element = fakeElement();
    const environment = env();

    const done = sandbox.directSave({
        element: element,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1/x',
        page: PAGE,
        logType: 'UI_DOWNLOAD_FAIL',
        env: environment
    });

    assert.equal(element.innerHTML, 'Saving…');
    await done;

    assert.equal(element.innerHTML, 'Saved · 2015-SmithJ-x.pdf');
    assert.equal(sent[0].action, 'prepareDirectSave');
    assert.equal(sent[0].url, 'blob:https://onlinelibrary.wiley.com/1');
    assert.deepEqual(environment.__clicked, ['2015-SmithJ-x.pdf']);

    const restore = timers.find((timer) => timer.ms === 3000);
    assert.ok(restore, 'the label is restored after 3s');
    restore.fn();
    assert.equal(element.innerHTML, 'Save PDF');
});

test('a failed save says what went wrong and why, and holds it for 8s', async () => {
    const { sandbox, sent, timers } = loadSave();
    const element = fakeElement();

    await sandbox.directSave({
        element: element,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1/x',
        page: PAGE,
        logType: 'UI_DOWNLOAD_FAIL',
        env: env({ fetch: async () => pdfResponse({ status: 403, type: 'text/html' }) })
    });

    assert.equal(element.innerHTML, 'Failed — the publisher refused (403)');
    const log = sent.find((message) => message.action === 'logError');
    assert.equal(log.type, 'UI_DOWNLOAD_FAIL');
    assert.equal(log.details.reason, 'http-403');
    assert.ok(timers.some((timer) => timer.ms === 8000));
});

test('a Restricted Access page is a reason before any byte is fetched', async () => {
    const { sandbox } = loadSave();
    let fetched = false;
    const element = fakeElement();

    await sandbox.directSave({
        element: element,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1/x',
        page: Object.assign({}, PAGE, { restricted: true }),
        env: env({ fetch: async () => { fetched = true; return pdfResponse(); } })
    });

    assert.equal(fetched, false);
    assert.equal(element.innerHTML, 'Failed — Paywalled — no direct PDF');
});

test('a cross-origin open-access location goes to the worker, which can reach it', async () => {
    const { sandbox, sent } = loadSave();
    const element = fakeElement();
    let fetched = false;

    await sandbox.directSave({
        element: element,
        url: 'https://repository.example.org/oa.pdf',
        page: PAGE,
        env: env({ fetch: async () => { fetched = true; return pdfResponse(); } })
    });

    assert.equal(fetched, false);
    assert.ok(sent.some((message) => message.action === 'triggerDirectDownload'));
    assert.equal(element.innerHTML, 'Saved · 2015-SmithJ-x.pdf');
});

test('a save Chrome refused reports Blocked by Chrome instead of hanging', async () => {
    const { sandbox } = loadSave({ reply: () => ({ success: false, reason: 'CHROME_BLOCKED' }) });
    const element = fakeElement();

    await sandbox.directSave({
        element: element,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1/x',
        page: PAGE,
        env: env()
    });

    assert.equal(element.innerHTML, 'Failed — Blocked by Chrome');
});

test('an intercepted link is marked, never rewritten', async () => {
    const { sandbox } = loadSave();
    const element = fakeElement('<a>PDF</a>');

    await sandbox.directSave({
        element: element,
        url: 'https://onlinelibrary.wiley.com/doi/pdf/10.1/x',
        page: PAGE,
        marker: 'attribute',
        env: env()
    });

    assert.equal(element.innerHTML, '<a>PDF</a>');
    assert.equal(element.dataset.paperishere, 'saved');
    assert.match(element.style.outline, /2px solid/);
});

test('every reason code maps to one phrase, and an unknown code keeps its own words', () => {
    const { sandbox } = loadSave();
    assert.equal(sandbox.saveLabelFor('saving'), 'Saving…');
    assert.equal(sandbox.saveLabelFor('saved'), 'Saved');
    assert.equal(sandbox.saveLabelFor('failed', 'TIMEOUT'), 'Failed — Timed out');
    assert.equal(sandbox.saveLabelFor('failed', 'CHROME_BLOCKED'), 'Failed — Blocked by Chrome');
    assert.equal(sandbox.saveLabelFor('failed', 'HTML_RESPONSE'), 'Failed — Publisher returned a web page, not a PDF');
    assert.equal(sandbox.saveLabelFor('failed', 'WEIRD_CODE'), 'Failed — WEIRD_CODE');
    assert.equal(sandbox.saveLabelFor('failed'), 'Failed');
});
