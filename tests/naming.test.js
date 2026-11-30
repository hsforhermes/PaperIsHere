// tests/naming.test.js — six shapes, empty segments, the 120-character cap, the stop-word and
// token rules, date precedence, the document-type token, the reply validation table, the
// consent gate, the ten reasons, the pinned model id and the Memory Shield.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers');

const DATA = {
    year: '2015',
    full_date: '20150921',
    last_name: 'Belenzon',
    other_names: 'Sharon',
    title: 'Social context ownership and family firms investigation',
    type: 'journal-article'
};

const CROSSREF = (overrides = {}) => ({
    ok: true,
    status: 200,
    json: async () => ({
        message: Object.assign({
            title: ['Social context ownership'],
            author: [{ family: 'Belenzon', given: 'Sharon' }],
            'published-print': { 'date-parts': [[2015, 9, 21]] },
            type: 'journal-article'
        }, overrides)
    })
});

function cannedGemini(text) {
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: text }] } }] }) };
}

function named(bg, expression) {
    return bg.run(expression);
}

// The log is written through a serialized chain, so give it a turn before reading it.
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

test('one pinned model id, in one place', () => {
    const bg = loadBackground();
    assert.equal(named(bg, 'GEMINI_MODEL'), 'gemini-3.8-flash');
});

test('the six styles produce six shapes, and model2 stops duplicating model3', () => {
    const bg = loadBackground();
    const names = JSON.parse(JSON.stringify(named(bg, `({
        kebab: generateFallbackName(${JSON.stringify(DATA)}, 'kebab', 'pdf'),
        pascal: generateFallbackName(${JSON.stringify(DATA)}, 'pascal', 'pdf'),
        dateKebab: generateFallbackName(${JSON.stringify(DATA)}, 'date-kebab', 'pdf'),
        model1: generateFallbackName(${JSON.stringify(DATA)}, 'model1', 'pdf'),
        model2: generateFallbackName(${JSON.stringify(DATA)}, 'model2', 'pdf'),
        model3: generateFallbackName(${JSON.stringify(DATA)}, 'model3', 'pdf')
    })`)));

    assert.equal(names.kebab, '2015-BelenzonS-social_context_ownership_family_firms.pdf');
    assert.equal(names.pascal, '2015-BelenzonS-SocialContextOwnershipFamilyFirms.pdf');
    assert.equal(names.dateKebab, '20150921-BelenzonS-social_context_ownership_family_firms.pdf');
    assert.equal(names.model1, '2015_BelenzonS_social-context-ownership-family-firms.pdf');
    assert.equal(names.model2, '20150921_social-context-ownership-family-firms_article.pdf');
    assert.equal(names.model3, '20150921_social-context-ownership-family-firms.pdf');
    assert.notEqual(names.model2, names.model3);
});

test('the document type is one word mapped from the record, never from the model', () => {
    const bg = loadBackground();
    const mapped = JSON.parse(JSON.stringify(named(bg, `({
        article: documentTypeToken('journal-article'),
        chapter: documentTypeToken('book-chapter'),
        proceedings: documentTypeToken('proceedings-article'),
        book: documentTypeToken('monograph'),
        report: documentTypeToken('report'),
        thesis: documentTypeToken('dissertation'),
        preprint: documentTypeToken('posted-content'),
        dataset: documentTypeToken('dataset'),
        review: documentTypeToken('peer-review'),
        unknown: documentTypeToken('something-else')
    })`)));
    assert.deepEqual(mapped, {
        article: 'article', chapter: 'chapter', proceedings: 'proceedings', book: 'book',
        report: 'report', thesis: 'thesis', preprint: 'preprint', dataset: 'dataset',
        review: 'review', unknown: ''
    });
});

test('an empty segment takes its delimiter with it', () => {
    const bg = loadBackground();
    const name = named(bg, `generateFallbackName({ year: '2015', full_date: '20150101', last_name: '', other_names: '', title: 'Quantum things and stuff' }, 'kebab', 'pdf')`);
    assert.equal(name, '2015-quantum_things_stuff.pdf');
    assert.ok(!name.includes('--'));
    assert.ok(!name.includes('__'));
});

test('a name is capped at 120 characters by dropping keywords from the end', () => {
    const bg = loadBackground();
    const longTitle = 'Extraordinarily complicated multilevel organisational governance arrangements across transnational institutional environments reconsidered';
    const name = named(bg, `generateFallbackName({ year: '2015', full_date: '20150921', last_name: 'Belenzon', other_names: 'Sharon', title: ${JSON.stringify(longTitle)} }, 'kebab', 'pdf')`);
    assert.ok(name.length <= 120, 'name must fit, got ' + name.length);
    assert.ok(name.startsWith('2015-BelenzonS-'));
    assert.ok(name.endsWith('.pdf'));
});

test('tokens: stop words and pure numbers go, an all-caps two-letter token stays, repeats collapse', () => {
    const bg = loadBackground();
    const name = named(bg, `generateFallbackName({ year: '2024', full_date: '20240101', last_name: 'Doe', other_names: 'J', title: 'AI 3D models of 2024 urban growth urban' }, 'kebab', 'pdf')`);
    assert.equal(name, '2024-DoeJ-ai_3d_models_urban_growth.pdf');
});

test('a non-Latin family name can never produce a bare keyword name', () => {
    const bg = loadBackground();
    const name = named(bg, `generateFallbackName({ year: '2015', full_date: '20150101', last_name: 'Müller', other_names: 'Anna', title: 'Quantum things and stuff' }, 'kebab', 'pdf')`);
    assert.equal(name, '2015-MullerA-quantum_things_stuff.pdf');
});

test('Crossref dates are published-print, then published-online, then issued, never created', async () => {
    const bg = loadBackground({
        fetchImpl: async () => CROSSREF({ 'published-print': { 'date-parts': [[2015, 9, 21]] }, created: { 'date-parts': [[2024, 1, 1]] } })
    });
    const crossref = JSON.parse(JSON.stringify(await bg.run(`getCrossref('10.1000/x')`)));
    assert.equal(crossref.year, '2015');
    assert.equal(crossref.full_date, '20150921');
    assert.equal(crossref.type, 'journal-article');

    const createdOnly = loadBackground({
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                message: {
                    title: ['A paper'],
                    author: [{ family: 'Doe', given: 'J' }],
                    created: { 'date-parts': [[2024, 1, 1]] },
                    type: 'journal-article'
                }
            })
        })
    });
    const withoutPrint = JSON.parse(JSON.stringify(await createdOnly.run(`getCrossref('10.1000/y')`)));
    assert.equal(withoutPrint.year, '0000', 'a deposit date is never used as the year');
    assert.equal(withoutPrint.full_date, '00000101');
});

test('an AI reply is valid only in its own shape: one line, no path, no extension, at most 80 chars', () => {
    const bg = loadBackground();
    const table = JSON.parse(JSON.stringify(named(bg, `({
        goodKebab: validateKeywordReply('social_context_ownership', 'kebab'),
        goodPascal: validateKeywordReply('SocialContextOwnership', 'pascal'),
        goodHyphens: validateKeywordReply('social-context-ownership', 'model1'),
        fenced: validateKeywordReply('\`\`\`json\\nsocial_context_ownership\\n\`\`\`', 'kebab'),
        prose: validateKeywordReply('Here is the keyword block you asked for', 'kebab'),
        wrongDelimiter: validateKeywordReply('social-context-ownership', 'kebab'),
        tooLong: validateKeywordReply('a'.repeat(81), 'kebab'),
        path: validateKeywordReply('social/context-ownership', 'model1'),
        leadingDot: validateKeywordReply('.hidden_thing_here', 'kebab'),
        dots: validateKeywordReply('social..context_ownership', 'kebab'),
        wholeFilename: validateKeywordReply('2015-BelenzonS-social_context_ownership.pdf', 'kebab'),
        tooFew: validateKeywordReply('social_context', 'kebab'),
        twoLines: validateKeywordReply('social_context_ownership\\nother_thing_here', 'kebab')
    })`)));

    assert.equal(table.goodKebab, true);
    assert.equal(table.goodPascal, true);
    assert.equal(table.goodHyphens, true);
    for (const rejected of ['fenced', 'prose', 'wrongDelimiter', 'tooLong', 'path', 'leadingDot', 'dots', 'wholeFilename', 'tooFew', 'twoLines']) {
        assert.equal(table[rejected], false, rejected + ' must be rejected');
    }
});

test('AI naming runs only when the opt-in is exactly true', async () => {
    let fetched = false;
    const off = loadBackground({
        sessionSeed: { geminiApiKey: 'test-key' },
        fetchImpl: async () => { fetched = true; return cannedGemini('social_context_ownership'); }
    });
    assert.equal(await off.run(`callGemini('Title: something', 'kebab')`), null);
    assert.equal(fetched, false);

    const optedIn = loadBackground({
        localSeed: { geminiOptIn: true },
        sessionSeed: { geminiApiKey: 'test-key' },
        fetchImpl: async () => cannedGemini('social_context_ownership')
    });
    const reply = await optedIn.run(`callGemini('Title: something', 'kebab')`);
    assert.equal(reply, 'social_context_ownership');
    assert.ok(optedIn.lastFetchRequest().url.includes('gemini-3.8-flash'), 'the pinned model is called');
    assert.equal(optedIn.lastFetchRequest().opts.headers['x-goog-api-key'], 'test-key');
    assert.ok(!optedIn.lastFetchRequest().url.includes('test-key'), 'the key never travels in the URL');
});

test('a lost key and a rejected reply are stated states, not silent fallbacks', async () => {
    const noKey = loadBackground({ localSeed: { geminiOptIn: true }, fetchImpl: async () => cannedGemini('social_context_ownership') });
    const noKeyReply = await noKey.run(`callGemini('Title: x', 'kebab')`);
    assert.equal(noKeyReply, null);
    await settle();
    assert.match((noKey.stores.localStore.systemLogs || []).join('\n'), /gemini-no-key/);

    const rejected = loadBackground({
        localSeed: { geminiOptIn: true },
        sessionSeed: { geminiApiKey: 'test-key' },
        fetchImpl: async () => cannedGemini('\`\`\`json\nsocial_context_ownership\n\`\`\`')
    });
    assert.equal(await rejected.run(`callGemini('Title: x', 'kebab')`), null);
    await settle();
    assert.match((rejected.stores.localStore.systemLogs || []).join('\n'), /gemini-rejected/);
});

test('a naming failure logs {style, reason} only: never a DOI, a title, a URL or a filename', async () => {
    const bg = loadBackground({ fetchImpl: async () => { throw new Error('down'); } });
    const name = await bg.run(`generateFinalFilename({ doi: '10.1000/secret-doi', text: null, title: 'A very private title', originalFilename: 'scan.pdf' })`);
    assert.equal(name, 'Renamed Papers/scan.pdf');
    await settle();

    const logs = (bg.stores.localStore.systemLogs || []).join('\n');
    assert.match(logs, /NAMING_FAIL/);
    assert.match(logs, /no-signal|crossref-miss/);
    assert.ok(!logs.includes('10.1000/secret-doi'), 'the DOI never reaches the log');
    assert.ok(!logs.includes('A very private title'), 'the title never reaches the log');
    assert.ok(!logs.includes('scan.pdf'), 'the filename never reaches the log');
});

test('naming finishes before the download and outliving the wall keeps the degraded name inside the folder', async () => {
    const bg = loadBackground();
    bg.run('NAMING_TIMEOUT_MS = 20');
    bg.run('nameDocument = () => new Promise(() => {})');
    const name = await bg.run(`generateFinalFilename({ doi: '10.1000/slow', text: null, title: 'Slow', originalFilename: 'scan%20001' })`);
    assert.equal(name, 'Renamed Papers/scan 001.pdf');
    await settle();
    assert.match((bg.stores.localStore.systemLogs || []).join('\n'), /naming-timeout/);
});

test('a naming step that throws falls back instead of rejecting', async () => {
    const bg = loadBackground();
    bg.run(`getCrossref = () => { throw new Error('crossref down'); }`);
    const name = await bg.run(`generateFinalFilename({ doi: '10.1000/x', originalFilename: 'scan.pdf' })`);
    assert.equal(name, 'Renamed Papers/scan.pdf');
});

test('one request yields one folder-prefixed name, with the folder and style from storage', async () => {
    const bg = loadBackground({
        localSeed: { saveFolder: 'Papers', namingStyle: 'date-kebab' },
        fetchImpl: async () => CROSSREF()
    });
    const name = await bg.run(`generateFinalFilename({ doi: '10.1000/x', originalFilename: 'download.pdf', text: null, title: null })`);
    assert.equal(name, 'Papers/20150921-BelenzonS-social_context_ownership.pdf');
});

test('a book is named from its ISBN through Open Library', async () => {
    const bg = loadBackground({
        fetchImpl: async (url) => {
            if (url.includes('/isbn/')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ title: 'Governing the commons', publish_date: 'March 2015', authors: [{ key: '/authors/OL1A' }] })
                };
            }
            if (url.includes('/authors/')) return { ok: true, status: 200, json: async () => ({ name: 'Elinor Ostrom' }) };
            throw new Error('unstubbed ' + url);
        }
    });
    const name = await bg.run(`generateFinalFilename({ isbn: '9783161484100', originalFilename: 'book.pdf' })`);
    assert.equal(name, 'Renamed Papers/2015-OstromE-governing_commons.pdf');
});

test('a libgen record names a book without any lookup', async () => {
    const bg = loadBackground({ fetchImpl: async () => { throw new Error('no fetch expected'); } });
    const text = 'Publisher: Wiley\nTitle: Social context ownership and family firms\nAuthor(s): Sharon Belenzon\nYear: 2015';
    const name = await bg.run(`generateFinalFilename({ text: ${JSON.stringify(text)}, originalFilename: 'download.pdf' })`);
    assert.match(name, /^Renamed Papers\/2015-BelenzonS-/);
});

test('Memory Shield keeps rich text against a poor update of the same paper, including null ids', async () => {
    const bg = loadBackground();
    await bg.send({ action: 'storeMetadata', doi: null, isbn: null, text: 'x'.repeat(500), title: 'Some Paper' }, { tab: { id: 1, url: 'https://p.org/1' } });
    await bg.send({ action: 'storeMetadata', doi: null, isbn: null, text: 'short', title: 'Some Paper' }, { tab: { id: 1, url: 'https://p.org/1' } });

    const textLength = bg.run(`(globalLastKnownMetadata.text || '').length`);
    assert.ok(textLength >= 500, 'rich text must survive a poor update, length=' + textLength);
});

test('Memory Shield lets a different paper through', async () => {
    const bg = loadBackground();
    await bg.send({ action: 'storeMetadata', doi: null, isbn: null, text: 'y'.repeat(500), title: 'Paper A' }, { tab: { id: 1, url: 'https://p.org/a' } });
    await bg.send({ action: 'storeMetadata', doi: null, isbn: null, text: 'other paper ' + 'z'.repeat(500), title: 'Paper B' }, { tab: { id: 2, url: 'https://p.org/b' } });

    assert.equal(bg.run('globalLastKnownMetadata.title'), 'Paper B');
});

test('a request with nothing to name still returns a usable path', async () => {
    const bg = loadBackground();
    const name = await bg.run(`generateFinalFilename({ originalFilename: 'a/b:c*?.pdf' })`);
    assert.equal(name, 'Renamed Papers/a b c.pdf');
});
