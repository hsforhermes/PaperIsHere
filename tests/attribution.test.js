// tests/attribution.test.js — Passive Rename attributes by the item's own referrer against
// the URL-keyed index, then byExtensionId, and asks the active tab only as a logged last resort.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers');

function crossrefResponse({ family = 'Belenzon', given = 'Sharon', year = 2015 } = {}) {
    return {
        ok: true,
        status: 200,
        json: async () => ({
            message: {
                title: ['Social context ownership'],
                author: [{ family: family, given: given }],
                'published-print': { 'date-parts': [[year]] },
                type: 'journal-article'
            }
        })
    };
}

function pdfItem(overrides = {}) {
    return Object.assign({
        id: 1,
        url: 'https://publisher.example.org/download.php?id=9',
        finalUrl: 'https://publisher.example.org/download.php?id=9',
        mime: 'application/pdf',
        filename: 'viewcontent.cgi',
        referrer: '',
        byExtensionId: undefined
    }, overrides);
}

test('an item is named from the article its referrer names, not from the foreground tab', async () => {
    const bg = loadBackground({
        fetchImpl: async () => crossrefResponse(),
        tabs: [{ id: 2, active: true, url: 'https://foreground.example.org/other-article' }]
    });

    await bg.send(
        { action: 'storeMetadata', doi: '10.1000/background', title: 'Background paper', text: 'text', isbn: null },
        { tab: { id: 1, url: 'https://onlinelibrary.wiley.com/doi/10.1000/background' } }
    );
    await bg.send(
        { action: 'storeMetadata', doi: '10.2000/foreground', title: 'Foreground paper', text: 'text', isbn: null },
        { tab: { id: 2, url: 'https://foreground.example.org/other-article' } }
    );

    const suggestion = await bg.suggestFor(pdfItem({
        referrer: 'https://onlinelibrary.wiley.com/doi/10.1000/background'
    }));

    assert.ok(suggestion, 'a name was suggested');
    assert.match(suggestion.filename, /^Renamed Papers\/2015-BelenzonS-/);
    assert.equal(bg.fetches[0].startsWith('https://api.crossref.org/works/10.1000%2Fbackground'), true, 'the background article was looked up');
});

test('a download started by the extension is attributed by byExtensionId', async () => {
    const bg = loadBackground({ fetchImpl: async () => crossrefResponse({ family: 'Smith', year: 2020 }) });

    await bg.send(
        { action: 'storeMetadata', doi: '10.1000/ours', title: 'Our paper', text: 'text', isbn: null },
        { tab: { id: 1, url: 'https://onlinelibrary.wiley.com/doi/10.1000/ours' } }
    );

    const suggestion = await bg.suggestFor(pdfItem({ byExtensionId: 'abc123', referrer: '' }));
    assert.match(suggestion.filename, /^Renamed Papers\/2020-SmithS-/);
});

test('the active tab is only the last resort, and says so in the log', async () => {
    const bg = loadBackground({
        fetchImpl: async () => crossrefResponse(),
        tabs: [{ id: 7, active: true, url: 'https://onlinelibrary.wiley.com/doi/10.1000/active' }]
    });

    await bg.send(
        { action: 'storeMetadata', doi: '10.1000/active', title: 'Active paper', text: 'text', isbn: null },
        { tab: { id: 7, url: 'https://onlinelibrary.wiley.com/doi/10.1000/active' } }
    );

    const suggestion = await bg.suggestFor(pdfItem({ referrer: '' }));
    assert.match(suggestion.filename, /^Renamed Papers\/2015-BelenzonS-/);

    const logs = (bg.stores.localStore.systemLogs || []).join('\n');
    assert.match(logs, /ATTRIBUTION_FALLBACK/);
});

test('a blob URL registered before the click is renamed exactly, with no guess', async () => {
    const bg = loadBackground();
    await bg.send({
        action: 'prepareDirectSave',
        url: 'blob:https://onlinelibrary.wiley.com/abc',
        doi: null,
        isbn: null,
        text: 'Publisher: Wiley\nTitle: A Book\nAuthor(s): Doe, Jane\nYear: 2015',
        title: 'A Book'
    });

    const suggestion = await bg.suggestFor(pdfItem({
        url: 'blob:https://onlinelibrary.wiley.com/abc',
        finalUrl: 'blob:https://onlinelibrary.wiley.com/abc',
        mime: 'application/pdf',
        filename: 'download.pdf'
    }));

    assert.match(suggestion.filename, /^Renamed Papers\/2015-DoeJ-/);
    assert.equal(suggestion.conflictAction, 'uniquify');
});

test('an HTML landing page is cancelled with a reason, never saved as a PDF', async () => {
    const bg = loadBackground();
    await bg.suggestFor(pdfItem({ mime: 'text/html', url: 'https://publisher.example.org/landing' }));
    assert.deepEqual(bg.cancelled, [1]);
    const logs = (bg.stores.localStore.systemLogs || []).join('\n');
    assert.match(logs, /HTML_CANCELLED/);
});
