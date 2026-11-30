// tests/domains.test.js — seed order, migration from the legacy keys, a user override that is
// never replaced, validation by content marker and not by status, the 24h cap, Z-Library
// never probed, and a failed validation shown as Unverified.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers');

const plain = (value) => JSON.parse(JSON.stringify(value));

function htmlResponse(html, { status = 200 } = {}) {
    return { ok: status >= 200 && status < 300, status: status, text: async () => html };
}

test('each service ships an ordered seed list in code', () => {
    const bg = loadBackground();
    const seeds = plain(bg.run('SEED_DOMAINS'));
    assert.deepEqual(seeds.sciHub, ['https://sci-hub.st', 'https://sci-hub.ru', 'https://sci-hub.se']);
    assert.deepEqual(seeds.libgen, ['https://libgen.li', 'https://libgen.la', 'https://libgen.bz']);
    assert.deepEqual(seeds.annas, ['https://annas-archive.gl', 'https://annas-archive.org', 'https://annas-archive.pk', 'https://annas-archive.gd']);
    assert.deepEqual(seeds.zLibrary, ['https://z-library.im', 'https://z-library.sk', 'https://1lib.sk']);
});

test('migration keys off absence: a legacy value becomes the user\'s, an empty one a seed', () => {
    const bg = loadBackground();
    const migrated = plain(bg.run(`migrateLibraryDomains({
        sciHubDomain: 'https://sci-hub.ru',
        libgenDomain: '',
        annasDomain: 'https://annas-archive.example'
    })`));

    assert.deepEqual(migrated.sciHub, { value: 'https://sci-hub.ru', source: 'user', checkedAt: null });
    assert.deepEqual(migrated.libgen, { value: 'https://libgen.li', source: 'seed', checkedAt: null });
    assert.deepEqual(migrated.annas, { value: 'https://annas-archive.example', source: 'user', checkedAt: null });
    assert.deepEqual(migrated.zLibrary, { value: 'https://z-library.im', source: 'seed', checkedAt: null });
});

test('a user override is never replaced, even when it fails validation', async () => {
    const bg = loadBackground({ fetchImpl: async () => htmlResponse('A parked domain', { status: 200 }) });
    const resolved = plain(await bg.run(`resolveLibraryDomain({
        service: 'sciHub',
        stored: { value: 'https://my-scihub.example', source: 'user', checkedAt: null },
        fetch: fetch,
        now: 1000
    })`));

    assert.equal(resolved.value, 'https://my-scihub.example');
    assert.equal(resolved.source, 'user');
    assert.equal(resolved.validated, false);
    assert.equal(resolved.suggestion, 'https://sci-hub.st');
});

test('validation is a content marker: a 403 carrying the marker still validates', async () => {
    const bg = loadBackground({ fetchImpl: async () => htmlResponse('<title>Sci-Hub: knowledge to everyone</title>', { status: 403 }) });
    const resolved = plain(await bg.run(`resolveLibraryDomain({
        service: 'sciHub',
        stored: { value: 'https://sci-hub.ru', source: 'seed', checkedAt: null },
        fetch: fetch,
        now: 1000
    })`));
    assert.equal(resolved.validated, true);
    assert.equal(resolved.value, 'https://sci-hub.ru');
});

test('a 200 without the marker is not proof', async () => {
    const bg = loadBackground({ fetchImpl: async () => htmlResponse('<html><body>Buy this domain</body></html>') });
    const resolved = plain(await bg.run(`resolveLibraryDomain({
        service: 'libgen',
        stored: { value: 'https://libgen.li', source: 'seed', checkedAt: null },
        fetch: fetch,
        now: 1000
    })`));
    assert.equal(resolved.validated, false);
    assert.equal(resolved.suggestion, 'https://libgen.li');
});

test('at most two candidates are tried, in seed order', async () => {
    const bg = loadBackground({ fetchImpl: async () => htmlResponse('<html>nothing here</html>') });
    await bg.run(`resolveLibraryDomain({
        service: 'libgen',
        stored: { value: 'https://libgen.li', source: 'seed', checkedAt: null },
        fetch: fetch,
        now: 1000
    })`);
    assert.equal(bg.fetches.length, 2);
});

test('Z-Library is never probed and never claims validation', async () => {
    const bg = loadBackground({ fetchImpl: async () => htmlResponse('Z-Library') });
    const resolved = plain(await bg.run(`resolveLibraryDomain({
        service: 'zLibrary',
        stored: { value: 'https://z-library.im', source: 'seed', checkedAt: null },
        fetch: fetch,
        now: 1000
    })`));
    assert.equal(resolved.value, 'https://z-library.im');
    assert.equal(resolved.source, 'seed');
    assert.equal(resolved.validated, null);
    assert.equal(bg.fetches.length, 0);
});

test('refresh is lazy: a value checked within 24h is kept without a probe', async () => {
    const now = Date.now();
    const bg = loadBackground({
        fetchImpl: async () => htmlResponse('Sci-Hub'),
        localSeed: {
            libraryDomains: {
                sciHub: { value: 'https://sci-hub.st', source: 'seed', checkedAt: now - 1000, validated: true },
                libgen: { value: 'https://libgen.li', source: 'seed', checkedAt: now - 1000, validated: true },
                annas: { value: 'https://annas-archive.gl', source: 'seed', checkedAt: now - 1000, validated: true },
                zLibrary: { value: 'https://z-library.im', source: 'seed', checkedAt: null }
            }
        }
    });
    const domains = plain(await bg.run('refreshLibraryDomains({})'));
    assert.equal(bg.fetches.length, 0);
    assert.equal(domains.sciHub.validated, true);

    await bg.run('refreshLibraryDomains({ force: true })');
    assert.ok(bg.fetches.length > 0, 'a forced refresh does probe');
});

test('no candidate validating leaves the row unavailable with a suggestion, never "active"', async () => {
    const bg = loadBackground({ fetchImpl: async () => { throw new Error('offline'); } });
    const domains = plain(await bg.run(`(async () => {
        return await refreshLibraryDomains({ force: true });
    })()`));
    assert.equal(domains.sciHub.validated, false);
    assert.ok(domains.sciHub.suggestion, 'the working seed is offered as one click');
    assert.equal(domains.zLibrary.validated, null);
});
