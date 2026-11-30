// tests/menu.test.js — buildActions(): row order, the three book rows and their one gate,
// an unverified row, every unavailable reason and no duplicate source rows.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadPageScope } = require('./helpers');

const scope = loadPageScope();
const buildActions = scope.buildActions;

const DOMAINS = {
    sciHub: { value: 'https://sci-hub.st', source: 'seed', checkedAt: 1, validated: true },
    libgen: { value: 'https://libgen.li', source: 'seed', checkedAt: 1, validated: true },
    annas: { value: 'https://annas-archive.gl', source: 'seed', checkedAt: 1, validated: true },
    zLibrary: { value: 'https://z-library.im', source: 'seed', checkedAt: null, validated: null }
};

function page(overrides = {}) {
    return Object.assign({
        doi: '10.1111/abc',
        isbn: null,
        title: 'Social context ownership',
        text: '',
        pdfUrl: 'https://onlinelibrary.wiley.com/doi/pdf/10.1111/abc',
        restricted: false,
        sciHub: false,
        viewer: false,
        citations: 3,
        book: false
    }, overrides);
}

test('rows arrive once, in borrowing-friction order', () => {
    const rows = buildActions(page(), { openAccessUrl: 'https://oa.example.org/a.pdf' }, DOMAINS);
    const ids = JSON.parse(JSON.stringify(rows.map((row) => row.id)));
    assert.deepEqual(ids, [
        'direct', 'unpaywall', 'scholar', 'sciHub', 'nexus', 'libgen', 'annas', 'zLibrary'
    ]);
    assert.equal(new Set(ids).size, ids.length, 'no duplicate rows');
});

test('the three book rows come from one isbn||doi||title condition', () => {
    const withDoi = buildActions(page(), {}, DOMAINS).map((row) => row.id);
    assert.ok(withDoi.includes('libgen') && withDoi.includes('annas') && withDoi.includes('zLibrary'));

    const titleOnly = buildActions(page({ doi: null }), {}, DOMAINS).map((row) => row.id);
    assert.ok(titleOnly.includes('libgen') && titleOnly.includes('annas') && titleOnly.includes('zLibrary'));
    assert.ok(!titleOnly.includes('sciHub'), 'Sci-Hub stays DOI pages only');

    const nothing = buildActions(page({ doi: null, isbn: null, title: null }), {}, DOMAINS).map((row) => row.id);
    assert.ok(!nothing.includes('libgen') && !nothing.includes('annas') && !nothing.includes('zLibrary'));
});

test('Z-Library links its seed with the same query shape as its neighbours', () => {
    const rows = buildActions(page({ doi: null, isbn: '9783161484100' }), {}, DOMAINS);
    const zLibrary = rows.find((row) => row.id === 'zLibrary');
    assert.equal(zLibrary.label, 'Search Z-Library');
    assert.equal(zLibrary.url, 'https://z-library.im/s/9783161484100');
    assert.equal(zLibrary.state, 'ready');

    const byTitle = buildActions(page({ doi: null, isbn: null, title: 'A book' }), {}, DOMAINS);
    assert.equal(byTitle.find((row) => row.id === 'zLibrary').url, 'https://z-library.im/s/A%20book');
});

test('a Libgen download page suppresses the three book rows and offers its own save', () => {
    const rows = buildActions(page({ book: true, libgenDownloadUrl: 'https://libgen.li/get.php?md5=abc' }), {}, DOMAINS);
    const ids = rows.map((row) => row.id);
    assert.ok(!ids.includes('libgen'));
    assert.ok(!ids.includes('annas'));
    assert.ok(!ids.includes('zLibrary'));
    assert.ok(ids.includes('libgenSave'));
    assert.equal(rows.find((row) => row.id === 'libgenSave').url, 'https://libgen.li/get.php?md5=abc');
});

test('Direct Save names the site PDF button with the reason instead of pretending', () => {
    const paywalled = buildActions(page({ restricted: true, pdfUrl: null }), {}, DOMAINS);
    const direct = paywalled.find((row) => row.id === 'direct');
    assert.equal(direct.state, 'unavailable');
    assert.equal(direct.label, 'Paywalled — no direct PDF');
    assert.equal(direct.url, null);

    const viewer = buildActions(page({ viewer: true, pdfUrl: null }), {}, DOMAINS);
    assert.equal(viewer.find((row) => row.id === 'direct').label, "Viewer page — use the site's button");

    const noPdf = buildActions(page({ pdfUrl: null }), {}, DOMAINS);
    assert.equal(noPdf.find((row) => row.id === 'direct').reason, 'No PDF on this page');
});

test('an address that did not validate is unavailable, keeps its label and is never linked', () => {
    const domains = Object.assign({}, DOMAINS, {
        libgen: { value: 'https://libgen.li', source: 'seed', checkedAt: 1, validated: false }
    });
    const rows = buildActions(page(), {}, domains);
    const libgen = rows.find((row) => row.id === 'libgen');
    assert.equal(libgen.state, 'unavailable');
    assert.equal(libgen.url, null);
    assert.equal(libgen.label, 'Search Libgen (Books)');
    assert.equal(libgen.reason, 'Domain not verified');
});

test('Unpaywall appears only when the open-access check found a location', () => {
    const withoutCheck = buildActions(page(), {}, DOMAINS).map((row) => row.id);
    assert.ok(!withoutCheck.includes('unpaywall'));
    const withCheck = buildActions(page(), { openAccessUrl: 'https://oa.example.org/a.pdf' }, DOMAINS).map((row) => row.id);
    assert.ok(withCheck.includes('unpaywall'));
});
