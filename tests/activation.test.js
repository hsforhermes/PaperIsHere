// tests/activation.test.js — decide(page, override): the metadata gate, the display gate,
// the allowlist as a booster that never acts alone, the ignored-host floor, forced on/off,
// the badge and the interceptor disarm.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sandbox = { URL, URLSearchParams };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'page.js'), 'utf8'), sandbox, { filename: 'page.js' });
const readPage = vm.runInContext('readPage', sandbox);
const decide = vm.runInContext('decide', sandbox);

function fakePage({ href = 'https://example.org/', nodes = {}, text = '', innerText, title = '' } = {}) {
    const url = new URL(href);
    return {
        location: {
            href,
            hostname: url.hostname,
            pathname: url.pathname,
            search: url.search,
            origin: url.origin
        },
        document: {
            title,
            body: { textContent: text, innerText: innerText !== undefined ? innerText : text },
            querySelector: (selector) => nodes[selector] || null,
            querySelectorAll: () => []
        }
    };
}

const CITATIONS = {
    'meta[name="citation_title"]': { content: 'Social context ownership' },
    'meta[name="citation_publication_date"]': { content: '2015/09/21' },
    'meta[name="citation_author"]': { content: 'Belenzon, Sharon' },
    'meta[name="citation_pdf_url"]': { content: 'https://repository.example.org/a.pdf' }
};

test('an unknown publisher carrying citation_* metadata activates', () => {
    const page = readPage(fakePage({ href: 'https://repository.example.org/item/42', nodes: CITATIONS }));
    assert.equal(page.citations, 4);
    const decision = decide(page, null);
    assert.equal(decision.read, true);
    assert.equal(decision.surface, true);
    assert.equal(decision.intercept, true);
    assert.equal(decision.badge, '');
    assert.equal(decision.control.enabled, true);
});

test('a DOI-shaped string on a blog activates nothing: URL shape never acts alone', () => {
    const page = readPage(fakePage({
        href: 'https://blog.example.com/2024/thinking-about-papers',
        text: 'Earlier I wrote about DOI: 10.1234/abc.def and what it means.'
    }));
    assert.equal(page.doi, '10.1234/abc.def');
    assert.equal(page.citations, 0);
    const decision = decide(page, null);
    assert.equal(decision.surface, false);
    assert.equal(decision.store, false);
    assert.equal(decision.intercept, false);
});

test('the allowlist plus an academic path is a booster, never an activator on its own', () => {
    const boosted = readPage(fakePage({ href: 'https://onlinelibrary.wiley.com/doi/10.1111/abc' }));
    assert.equal(boosted.citations, 0);
    assert.equal(decide(boosted, null).surface, true);

    const sameHostWrongPath = readPage(fakePage({ href: 'https://onlinelibrary.wiley.com/about' }));
    assert.equal(decide(sameHostWrongPath, null).surface, false);
});

test('AI-chat hosts and non-web pages are a floor the override cannot lift', () => {
    const chat = readPage(fakePage({ href: 'https://chatgpt.com/c/123', nodes: CITATIONS }));
    const floor = decide(chat, 'on');
    assert.equal(floor.read, false);
    assert.equal(floor.surface, false);
    assert.equal(floor.intercept, false);
    assert.equal(floor.badge, '');
    assert.equal(floor.control.enabled, false);
    assert.match(floor.control.reason, /AI chat sites/);

    const chromePage = readPage(fakePage({ href: 'chrome://extensions/', nodes: CITATIONS }));
    const chromeDecision = decide(chromePage, 'on');
    assert.equal(chromeDecision.control.enabled, false);
    assert.match(chromeDecision.control.reason, /outside the extension/);
});

test('forced off disarms the interceptor and says OFF', () => {
    const page = readPage(fakePage({ href: 'https://onlinelibrary.wiley.com/doi/10.1111/abc', nodes: CITATIONS }));
    const decision = decide(page, 'off');
    assert.equal(decision.read, false);
    assert.equal(decision.surface, false);
    assert.equal(decision.intercept, false);
    assert.equal(decision.badge, 'OFF');
    assert.equal(decision.control.enabled, true);
});

test('forced on shows what the page can honour and never restores a paywalled Direct Save', () => {
    const page = readPage(fakePage({
        href: 'https://onlinelibrary.wiley.com/doi/10.1111/abc',
        text: 'Get access to the full version of this article',
        nodes: Object.assign({}, CITATIONS)
    }));
    assert.equal(page.restricted, true);

    const decision = decide(page, 'on');
    assert.equal(decision.surface, true);
    assert.equal(decision.intercept, false, 'a restricted page keeps the interceptor disarmed');
    assert.equal(decision.badge, 'ON');
    assert.ok(!decision.rows.includes('direct'));
    assert.ok(decision.rows.includes('scholar'));

    const automatic = decide(page, null);
    assert.equal(automatic.surface, true, 'Restricted Access kills Direct Save, not the surface');
    assert.equal(automatic.intercept, false);
});

test('a Libgen download page is a row-suppressing shape, not a second detection path', () => {
    const page = readPage(fakePage({
        href: 'https://libgen.li/ads.php?md5=abc123',
        text: 'Title: A book\nAuthor(s): Doe, J\nYear: 2015'
    }));
    assert.equal(page.book, true);
    assert.equal(decide(page, null).surface, true);
});

test('store is written only on a DOI or an ISBN', () => {
    const titleOnly = readPage(fakePage({ href: 'https://repository.example.org/item/1', nodes: CITATIONS }));
    assert.equal(titleOnly.doi, null);
    assert.equal(titleOnly.isbn, null);
    assert.equal(decide(titleOnly, null).store, false);

    const withDoi = readPage(fakePage({ href: 'https://repository.example.org/item/1', nodes: Object.assign({}, CITATIONS, {
        'meta[name="citation_doi"]': { content: '10.1000/abc' }
    }) }));
    assert.equal(decide(withDoi, null).store, true);
});
