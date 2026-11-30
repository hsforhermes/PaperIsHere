// background.js — the service worker: naming, library domains, the download engine and the badge.
// Naming is deterministic except for the keyword block (docs/adr/0009); Direct Save is offered
// only where the page itself can produce the bytes (docs/adr/0008); library domains ship as
// seeds and a user's override always wins (docs/adr/0007 and 0012).

// ---- Runtime state (survives a worker restart through chrome.storage.session) ----
let metadataByUrl = {};
let currentTabMetadata = {};
let globalLastKnownMetadata = { doi: null, isbn: null, text: null, title: null };
let activeDownloads = {};
let _sessionRehydrated = false;

async function persistSessionState() {
    try {
        if (!chrome.storage.session) return;
        await chrome.storage.session.set({
            metadataByUrl,
            currentTabMetadata,
            globalLastKnownMetadata,
            activeDownloads
        });
    } catch (e) {}
}

function isSamePaper(a, b) {
    if (!a || !b) return false;
    if (a.doi && a.doi === b.doi) return true;
    if (a.isbn && a.isbn === b.isbn) return true;
    if (!a.doi && !b.doi && !a.isbn && !b.isbn && a.title && a.title === b.title) return true;
    return false;
}

async function rehydrateSessionState() {
    if (_sessionRehydrated) return;
    _sessionRehydrated = true;
    try {
        if (!chrome.storage.session) return;
        const res = await chrome.storage.session.get(['metadataByUrl', 'currentTabMetadata', 'globalLastKnownMetadata', 'activeDownloads']);
        if (res.metadataByUrl) metadataByUrl = res.metadataByUrl;
        if (res.currentTabMetadata) currentTabMetadata = res.currentTabMetadata;
        if (res.globalLastKnownMetadata) globalLastKnownMetadata = res.globalLastKnownMetadata;
        if (res.activeDownloads) activeDownloads = res.activeDownloads;
    } catch (e) {}
}
rehydrateSessionState();

function getLocal(keys) {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.get(keys, (res) => resolve(res || {}));
        } catch (e) { resolve({}); }
    });
}

function setLocal(obj) {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.set(obj, () => resolve());
        } catch (e) { resolve(); }
    });
}

function getSession(keys) {
    return new Promise((resolve) => {
        try {
            if (!chrome.storage.session) return resolve({});
            chrome.storage.session.get(keys, (res) => resolve(res || {}));
        } catch (e) { resolve({}); }
    });
}

// One stop-word list, used by the prompt text and the tokenizer alike.
const STOP_WORDS = [
    'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'with', 'by', 'for', 'to', 'at',
    'from', 'into', 'during', 'field', 'study', 'review', 'analysis', 'research',
    'paper', 'perspective', 'approach', 'towards', 'about', 'some', 'their', 'still',
    'mapping', 'general', 'miscellaneous', 'evidence', 'effect', 'impact', 'case',
    'toward', 'using', 'based', 'new', 'investigation', 'implications'
];

const GEMINI_MODEL = 'gemini-3.8-flash';
const GEMINI_TIMEOUT_MS = 3500;
const PAGE_TEXT_CAP = 2500;
const NAME_MAX = 120;
const KEYWORD_MAX = 80;

// ---- Logging ----
let _logWriteChain = Promise.resolve();

async function systemLog(type, msg, details = {}) {
    let cleanDetails = JSON.stringify(details);
    cleanDetails = cleanDetails
        .replace(/key=[a-zA-Z0-9_-]+/g, 'key=AIzaSy***_HIDDEN_***')
        .replace(/key%3D[a-zA-Z0-9_%-]+/gi, 'key%3DAIzaSy***_HIDDEN_***')
        .replace(/(["']?key["']?\s*[:=]\s*["']?)(AIza[a-zA-Z0-9_-]+)(["']?)/g, '$1AIzaSy***_HIDDEN_***$3');

    const logEntry = `[${new Date().toISOString()}] [${type}] ${msg} | Details: ${cleanDetails}`;

    _logWriteChain = _logWriteChain.then(() => new Promise((resolve) => {
        chrome.storage.local.get(['systemLogs'], (res) => {
            let logs = res.systemLogs || [];
            logs.push(logEntry);
            while (logs.length > 100) logs.shift();
            chrome.storage.local.set({ systemLogs: logs }, () => resolve());
        });
    })).catch(() => {});
    return _logWriteChain;
}

// ---- Library domains: seeds are code, one storage object, a user's override always wins ----

const SEED_DOMAINS = {
    sciHub: ['https://sci-hub.st', 'https://sci-hub.ru', 'https://sci-hub.se'],
    libgen: ['https://libgen.li', 'https://libgen.la', 'https://libgen.bz'],
    annas: ['https://annas-archive.gl', 'https://annas-archive.org', 'https://annas-archive.pk', 'https://annas-archive.gd'],
    zLibrary: ['https://z-library.im', 'https://z-library.sk', 'https://1lib.sk']
};

const LIBRARY_SERVICES = ['sciHub', 'libgen', 'annas', 'zLibrary'];

// Validation is a content marker on the homepage, never a status code.
const DOMAIN_MARKERS = {
    sciHub: /sci-?hub|scihub/i,
    libgen: /library\s*genesis|libgen/i,
    annas: /anna'?s\s*archive|annas-archive/i
};

const DOMAIN_TIMEOUT_MS = 4000;
const DOMAIN_MAX_CANDIDATES = 2;
const DOMAIN_REFRESH_MS = 24 * 60 * 60 * 1000;

function normaliseOrigin(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    try {
        const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        if (!url.hostname || !url.hostname.includes('.')) return null;
        return url.origin;
    } catch (e) {
        return null;
    }
}

function normaliseHost(hostname) {
    return String(hostname || '').toLowerCase().replace(/^www\./, '');
}

// The floor the override cannot lift, mirrored in page.js for the content script.
const FLOOR_HOSTS = ['gemini.google.com', 'chatgpt.com', 'chat.openai.com', 'claude.ai', 'perplexity.ai'];

function isFloorHost(hostname) {
    const host = normaliseHost(hostname);
    return FLOOR_HOSTS.some(floor => host === floor || host.endsWith('.' + floor));
}

// R3: migration keys off absence. A non-empty legacy value becomes the user's, conservatively.
function migrateLibraryDomains(legacy = {}) {
    const build = (value, seeds) => {
        const clean = normaliseOrigin(value);
        return clean
            ? { value: clean, source: 'user', checkedAt: null }
            : { value: seeds[0], source: 'seed', checkedAt: null };
    };
    return {
        sciHub: build(legacy.sciHubDomain, SEED_DOMAINS.sciHub),
        libgen: build(legacy.libgenDomain, SEED_DOMAINS.libgen),
        annas: build(legacy.annasDomain, SEED_DOMAINS.annas),
        zLibrary: { value: SEED_DOMAINS.zLibrary[0], source: 'seed', checkedAt: null }
    };
}

async function loadLibraryDomains() {
    const stored = await getLocal(['libraryDomains', 'sciHubDomain', 'libgenDomain', 'annasDomain']);
    if (stored.libraryDomains) return stored.libraryDomains;
    const migrated = migrateLibraryDomains(stored);
    await setLocal({ libraryDomains: migrated });
    return migrated;
}

async function probeDomain(service, value, doFetch) {
    const marker = DOMAIN_MARKERS[service];
    if (!marker || !doFetch || !value) return false;
    let controller = null;
    let timeoutId = null;
    try {
        controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) timeoutId = setTimeout(() => controller.abort(), DOMAIN_TIMEOUT_MS);
        const response = await doFetch(`${value}/`, { signal: controller ? controller.signal : undefined });
        if (!response || typeof response.text !== 'function') return false;
        const html = await response.text();
        return marker.test(String(html));
    } catch (e) {
        return false;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

// R4: a user override outranks validation. R7: Z-Library is never probed.
async function resolveLibraryDomain({ service, stored, fetch: doFetch, now } = {}) {
    const seeds = SEED_DOMAINS[service] || [];
    const entry = stored || { value: seeds[0], source: 'seed', checkedAt: null };
    const checkedAt = now || Date.now();

    if (service === 'zLibrary') {
        return {
            value: entry.value || seeds[0],
            source: entry.source === 'user' ? 'user' : 'seed',
            checkedAt: null,
            validated: null
        };
    }

    if (entry.source === 'user') {
        const ok = await probeDomain(service, entry.value, doFetch);
        return {
            value: entry.value,
            source: 'user',
            checkedAt: checkedAt,
            validated: ok,
            suggestion: ok ? null : seeds[0]
        };
    }

    const candidates = [];
    if (entry.value) candidates.push(entry.value);
    for (const seed of seeds) if (!candidates.includes(seed)) candidates.push(seed);
    const limited = candidates.slice(0, DOMAIN_MAX_CANDIDATES);

    for (const candidate of limited) {
        if (await probeDomain(service, candidate, doFetch)) {
            return {
                value: candidate,
                source: candidate === seeds[0] ? 'seed' : 'auto',
                checkedAt: checkedAt,
                validated: true
            };
        }
    }

    return {
        value: entry.value || seeds[0],
        source: entry.source === 'user' ? 'user' : 'seed',
        checkedAt: checkedAt,
        validated: false,
        suggestion: seeds[0]
    };
}

// R6: lazy and rare. No timer, no background polling.
async function refreshLibraryDomains({ force = false, now = Date.now() } = {}) {
    const current = await loadLibraryDomains();
    const next = {};
    for (const service of LIBRARY_SERVICES) {
        const stored = current[service] || { value: SEED_DOMAINS[service][0], source: 'seed', checkedAt: null };
        const fresh = !force && stored.checkedAt && (now - stored.checkedAt) < DOMAIN_REFRESH_MS;
        if (fresh) {
            next[service] = stored;
            continue;
        }
        next[service] = await resolveLibraryDomain({ service, stored, fetch: fetchImpl(), now });
    }
    await setLocal({ libraryDomains: next });
    return next;
}

function fetchImpl() {
    return typeof fetch === 'function' ? fetch : null;
}

// ---- Naming: deterministic facts, a model that names only the keyword block ----

const DOCUMENT_TYPES = {
    'journal-article': 'article',
    'proceedings-article': 'proceedings',
    'book-chapter': 'chapter',
    'book': 'book',
    'monograph': 'book',
    'edited-book': 'book',
    'report': 'report',
    'report-component': 'report',
    'dissertation': 'thesis',
    'posted-content': 'preprint',
    'dataset': 'dataset',
    'peer-review': 'review',
    'reference-entry': 'chapter'
};

function documentTypeToken(type) {
    return DOCUMENT_TYPES[String(type == null ? '' : type).toLowerCase()] || '';
}

const NAMING_FAILURE_REASONS = [
    'no-signal', 'crossref-miss', 'crossref-incomplete', 'gemini-off', 'gemini-no-key',
    'gemini-http', 'gemini-rejected', 'gemini-timeout', 'naming-timeout', 'libgen-miss'
];

const namingFailureCounts = {};

// A naming failure logs and counts {style, reason} only: never a DOI, title, URL or filename.
function namingFailure(style, reason) {
    const known = NAMING_FAILURE_REASONS.includes(reason) ? reason : 'naming-timeout';
    const key = `${style}:${known}`;
    namingFailureCounts[key] = (namingFailureCounts[key] || 0) + 1;
    systemLog('NAMING_FAIL', `${style}: ${known}`, { style, reason: known, count: namingFailureCounts[key] });
}

function fold(raw) {
    return String(raw == null ? '' : raw)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '');
}

function initialsOf(names) {
    const parts = String(names == null ? '' : names).match(/[A-Za-z]+/g) || [];
    return parts.map(part => part.charAt(0).toUpperCase()).join('');
}

function capitalise(word) {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function tokensFrom(rawTitle) {
    if (!rawTitle) return [];
    const folded = fold(rawTitle);
    const raw = folded.replace(/[^A-Za-z0-9]+/g, ' ').split(/\s+/).filter(Boolean);
    const out = [];
    for (const word of raw) {
        if (out.length >= 6) break;
        const lower = word.toLowerCase();
        if (STOP_WORDS.includes(lower)) continue;
        if (/^\d+$/.test(word)) continue;
        const isAllCaps = word === word.toUpperCase() && /[A-Z]/.test(word);
        if (word.length < 3 && !(word.length === 2 && isAllCaps)) continue;
        if (out.includes(lower)) continue;
        out.push(lower);
    }
    return out;
}

function yearOf(record) {
    const year = String((record && record.year) || '');
    return /^\d{4}$/.test(year) ? year : '0000';
}

function dateOf(record) {
    const date = String((record && record.full_date) || '');
    if (/^\d{8}$/.test(date)) return date;
    return `${yearOf(record)}0101`;
}

function familySegment(record) {
    const family = fold((record && record.last_name) || '').replace(/[^A-Za-z]/g, '');
    if (!family) return '';
    return capitalise(family) + initialsOf(record && record.other_names);
}

function hasNamingSignal(record) {
    const year = yearOf(record);
    return (year !== '0000') || !!familySegment(record);
}

function toKeywordArray(keywords, style) {
    if (Array.isArray(keywords)) return keywords;
    const text = String(keywords == null ? '' : keywords).trim();
    if (!text) return [];
    if (style === 'pascal') {
        return text.split(/(?=[A-Z])/).map(word => word.toLowerCase()).filter(Boolean);
    }
    const delimiter = (style === 'kebab' || style === 'date-kebab') ? '_' : '-';
    return text.split(delimiter).filter(Boolean);
}

function keywordBlockFor(style, words) {
    const list = words || [];
    const cap = (style === 'model2' || style === 'model3') ? 5 : 6;
    if (style === 'pascal') return list.slice(0, cap).map(capitalise).join('');
    const delimiter = (style === 'model1' || style === 'model2' || style === 'model3') ? '-' : '_';
    return list.slice(0, cap).join(delimiter);
}

function joinBlocks(blocks, delimiter) {
    return blocks.filter(Boolean).join(delimiter);
}

function assembleName(style, { year, date, author, block, type }) {
    if (style === 'pascal') return joinBlocks([year, author, block], '-');
    if (style === 'date-kebab') return joinBlocks([date, author, block], '-');
    if (style === 'model1') return joinBlocks([year, author, block], '_');
    if (style === 'model2') return joinBlocks([date, block, type], '_');
    if (style === 'model3') return joinBlocks([date, block], '_');
    return joinBlocks([year, author, block], '-');
}

// Empty segments take their delimiter with them; names are capped by dropping keywords
// from the end, never by cutting a word in half.
function buildName(record, style, keywords, fileExt) {
    const words = toKeywordArray(keywords, style);
    const facts = {
        year: yearOf(record),
        date: dateOf(record),
        author: familySegment(record),
        type: record && record.type ? documentTypeToken(record.type) : ''
    };
    for (let count = words.length; count >= 0; count--) {
        const block = keywordBlockFor(style, words.slice(0, count));
        const name = assembleName(style, Object.assign({ block: block }, facts));
        if (!name) continue;
        if (name.length + fileExt.length + 1 <= NAME_MAX) return `${name}.${fileExt}`;
    }
    return null;
}

function generateFallbackName(data, style, fileExt) {
    return buildName(data, style, tokensFrom(data && data.title), fileExt);
}

function validateKeywordReply(reply, style) {
    if (typeof reply !== 'string') return false;
    const text = reply.trim();
    if (!text || text.length > KEYWORD_MAX) return false;
    if (/[\r\n]/.test(text)) return false;
    if (/[\\/]/.test(text)) return false;
    if (/[\u0000-\u001f]/.test(text)) return false;
    if (text.startsWith('.') || text.includes('..')) return false;
    if (/\.(pdf|txt|md|doc|docx)$/i.test(text)) return false;

    const shapes = {
        kebab: /^[a-z0-9]+(_[a-z0-9]+){2,5}$/,
        'date-kebab': /^[a-z0-9]+(_[a-z0-9]+){2,5}$/,
        model1: /^[a-z0-9]+(-[a-z0-9]+){2,5}$/,
        model2: /^[a-z0-9]+(-[a-z0-9]+){1,4}$/,
        model3: /^[a-z0-9]+(-[a-z0-9]+){1,4}$/,
        pascal: /^([A-Z][a-z0-9]*){3,6}$/
    };
    return (shapes[style] || shapes.kebab).test(text);
}

function getKeywordPrompt(style) {
    const count = (style === 'model2' || style === 'model3') ? '3 to 5' : '3 to 6';
    const delimiter = style === 'pascal'
        ? 'one PascalCase run with no delimiter (SocialContextOwnership)'
        : (style === 'kebab' || style === 'date-kebab')
            ? 'lowercase words joined by underscores (social_context_ownership)'
            : 'lowercase words joined by hyphens (social-context-ownership)';

    return `You choose the keyword block of an academic document's filename.

RULES
1. Reply with ONE line and nothing else: ${count} keywords, ${delimiter}.
2. Keep the core scientific variables, theoretical contexts and target populations taken from the input.
3. Drop stop words (${STOP_WORDS.join(', ')}), generic study words, prepositions, pure numbers and one-character words.
4. Never invent a word that is not in the input. Never write a year, an author name, a document type, a path or a file extension.
5. At most ${KEYWORD_MAX} characters. No spaces, no quotes, no punctuation beyond the delimiter.`;
}

// AI naming runs only when the opt-in value is exactly true; undefined is off.
// The key lives in session storage only, and its loss is the stated gemini-no-key state.
async function callGemini(inputText, style) {
    const settings = await getLocal(['geminiOptIn']);
    // Off is the default state, not a failure: only a stated problem is logged.
    if (settings.geminiOptIn !== true) return null;
    const session = await getSession(['geminiApiKey']);
    const apiKey = session.geminiApiKey || null;
    if (!apiKey) {
        namingFailure(style, 'gemini-no-key');
        return null;
    }

    const prompt = `${getKeywordPrompt(style)}\n\nInput: ${String(inputText || '').substring(0, PAGE_TEXT_CAP)}`;

    let controller = null;
    let timeoutId = null;
    try {
        controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            signal: controller ? controller.signal : undefined
        });

        if (!response || !response.ok) {
            namingFailure(style, 'gemini-http');
            return null;
        }

        const data = await response.json();
        const reply = String(data && data.candidates && data.candidates[0] && data.candidates[0].content &&
            data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
            data.candidates[0].content.parts[0].text || '').trim();

        if (!validateKeywordReply(reply, style)) {
            namingFailure(style, 'gemini-rejected');
            return null;
        }
        return reply;
    } catch (error) {
        namingFailure(style, error && error.name === 'AbortError' ? 'gemini-timeout' : 'gemini-http');
        return null;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

async function getCrossref(doi) {
    if (!doi) return null;
    let timeoutId = null;
    try {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) timeoutId = setTimeout(() => controller.abort(), 6000);
        const response = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}?mailto=researcher@example.com`, { signal: controller ? controller.signal : undefined });

        if (!response || !response.ok) return null;
        const json = await response.json();
        const item = (json && json.message) || {};

        // Crossref dates are published-print → published-online → issued. Never `created`.
        const dateParts = (item['published-print'] && item['published-print']['date-parts'] && item['published-print']['date-parts'][0])
            || (item['published-online'] && item['published-online']['date-parts'] && item['published-online']['date-parts'][0])
            || (item.issued && item.issued['date-parts'] && item.issued['date-parts'][0])
            || null;

        let year = '0000';
        let month = '01';
        let day = '01';
        if (dateParts && dateParts[0] != null) {
            year = String(dateParts[0]);
            if (dateParts[1] != null) month = String(dateParts[1]).padStart(2, '0');
            if (dateParts[2] != null) day = String(dateParts[2]).padStart(2, '0');
        }
        const full_date = /^\d{4}$/.test(year) ? `${year}${month}${day}` : '00000101';

        const first = (item.author && item.author[0]) || {};
        const family = first.family || first.name || '';
        const title = String((item.title && item.title[0]) || '').replace(/<[^>]+>/g, '');

        return {
            year: year,
            full_date: full_date,
            last_name: family,
            other_names: first.given || '',
            title: title,
            type: item.type || ''
        };
    } catch (error) {
        return null;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

async function getOpenLibraryIsbn(isbn) {
    if (!isbn) return null;
    let timeoutId = null;
    try {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) timeoutId = setTimeout(() => controller.abort(), 6000);
        const response = await fetch(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`, { signal: controller ? controller.signal : undefined });
        if (!response || !response.ok) return null;

        const book = await response.json();
        const title = String((book && book.title) || '');
        const publishDate = String((book && book.publish_date) || '');
        const yearMatch = publishDate.match(/(\d{4})/);
        const year = yearMatch ? yearMatch[1] : '0000';

        let last_name = '';
        let other_names = '';
        const authorKey = book && book.authors && book.authors[0] && book.authors[0].key
            ? book.authors[0].key
            : (book && book.authors && book.authors[0] && book.authors[0].name ? book.authors[0].name : null);

        if (authorKey && String(authorKey).startsWith('/')) {
            try {
                const authorResponse = await fetch(`https://openlibrary.org${authorKey}.json`);
                const author = authorResponse && authorResponse.ok ? await authorResponse.json() : null;
                const full = String((author && author.name) || '').trim();
                const parts = full.split(/\s+/).filter(Boolean);
                if (parts.length) {
                    last_name = parts.pop();
                    other_names = parts.map(part => part.charAt(0).toUpperCase()).join('');
                }
            } catch (e) {}
        } else if (authorKey) {
            const parts = String(authorKey).replace(/^by\s+/i, '').split(/\s+/).filter(Boolean);
            if (parts.length) {
                last_name = parts.pop();
                other_names = parts.map(part => part.charAt(0).toUpperCase()).join('');
            }
        }

        if (!title) return null;
        return {
            year: year,
            full_date: `${year}0101`,
            last_name: last_name,
            other_names: other_names,
            title: title,
            type: 'book'
        };
    } catch (e) {
        return null;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

function parseLibgenText(text) {
    if (!text) return null;
    let year = '';
    let author = '';
    let title = '';

    const bibTitle = text.match(/title\s*=\s*\{([^}]+)\}/i);
    const bibAuthor = text.match(/author\s*=\s*\{([^}]+)\}/i);
    const bibYear = text.match(/year\s*=\s*\{(\d{4})\}/i);

    if (bibTitle && bibAuthor && bibYear) {
        title = bibTitle[1];
        author = bibAuthor[1];
        year = bibYear[1];
    } else {
        const titleMatch = text.match(/Title:\s*(.+)/i);
        const authorMatch = text.match(/Author\(s\):\s*(.+)/i);
        const yearMatch = text.match(/Year:\s*(\d{4})/i);
        if (titleMatch) title = titleMatch[1].trim();
        if (authorMatch) author = authorMatch[1].trim();
        if (yearMatch) year = yearMatch[1];
    }

    if (!year || !title) return null;

    // First author only: "Doe, Jane" and "Jane Doe" both give family Doe, initials J.
    const rawAuthor = author.split(';')[0].trim();
    const commaParts = rawAuthor.split(',').map(part => part.trim()).filter(Boolean);
    let lastName = '';
    let given = '';
    if (commaParts.length > 1) {
        const familyWords = commaParts[0].split(/\s+/).filter(Boolean);
        lastName = (familyWords.pop() || '').replace(/[^A-Za-z]/g, '');
        given = commaParts.slice(1).join(' ');
    } else {
        const words = rawAuthor.split(/\s+/).filter(Boolean);
        lastName = (words.pop() || '').replace(/[^A-Za-z]/g, '');
        given = words.join(' ');
    }
    const initials = (given.match(/[A-Za-z]+/g) || []).map(part => part.charAt(0).toUpperCase()).join('');

    return {
        year: year,
        full_date: `${year}0101`,
        last_name: lastName,
        other_names: initials,
        title: title,
        type: 'book'
    };
}

function extensionOf(name) {
    const match = String(name || '').match(/\.([a-zA-Z0-9]+)$/);
    if (!match) return 'pdf';
    const ext = match[1].toLowerCase();
    return (ext === 'php' || ext === 'html') ? 'pdf' : ext;
}

function fallbackFilename(originalFilename, fileExt) {
    let name = String(originalFilename || 'Unknown_File.pdf').split('?')[0];
    try { name = decodeURIComponent(name); } catch (e) {}
    name = name.replace(/[^a-zA-Z0-9.\-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) name = 'Unknown_File';
    if (!name.includes('.')) name += `.${fileExt}`;
    return name;
}

async function finishName(record, style, fileExt, pageTitle, pageText) {
    const merged = Object.assign({}, record, { title: record.title || pageTitle || '' });
    if (!hasNamingSignal(merged)) {
        namingFailure(style, 'no-signal');
        return null;
    }

    const deterministic = tokensFrom(merged.title);
    const context = [
        `Title: ${merged.title}`,
        merged.last_name ? `Author: ${merged.last_name}, ${merged.other_names || ''}` : '',
        `Year: ${yearOf(merged)}`,
        pageText ? `Context: ${String(pageText).substring(0, PAGE_TEXT_CAP)}` : ''
    ].filter(Boolean).join('\n');

    const aiKeywords = await callGemini(context, style);
    const name = buildName(merged, style, aiKeywords || deterministic, fileExt);
    if (!name) {
        namingFailure(style, 'no-signal');
        return null;
    }
    return name;
}

async function nameDocument({ doi, isbn, text, title, fileExt, style }) {
    if (text && String(text).match(/@book|Publisher:/)) {
        const data = parseLibgenText(text);
        if (data) return finishName(data, style, fileExt, title, text);
        namingFailure(style, 'libgen-miss');
    }

    if (doi) {
        const crossref = await getCrossref(doi);
        if (!crossref) {
            namingFailure(style, 'crossref-miss');
        } else if (!crossref.title || !hasNamingSignal(crossref)) {
            namingFailure(style, 'crossref-incomplete');
        } else {
            return finishName(crossref, style, fileExt, title, text);
        }
    }

    if (isbn) {
        const book = await getOpenLibraryIsbn(isbn);
        if (book) return finishName(book, style, fileExt, title, text);
    }

    // A magazine piece or a guideline: no identifier, so the page's own metadata is the record.
    return finishName({ title: title || '' }, style, fileExt, title, text);
}

// Rename module: one naming request in, one saved path out.
// Naming finishes before any download item exists, so the wall costs the button's label only.
// let, not const, so tests can shrink the timeout.
let NAMING_TIMEOUT_MS = 4000;

async function generateFinalFilename({ doi, text, title, originalFilename, isbn }) {
    const original = fallbackFilename(originalFilename, 'pdf');
    const fileExt = extensionOf(original);

    const settings = await getLocal(['saveFolder', 'namingStyle']);
    const folder = settings.saveFolder || 'Renamed Papers';
    const style = settings.namingStyle || 'kebab';

    let timeoutId;
    let named = null;
    try {
        named = await Promise.race([
            nameDocument({ doi, isbn, text, title, fileExt, style }),
            new Promise((resolve) => {
                timeoutId = setTimeout(() => {
                    namingFailure(style, 'naming-timeout');
                    resolve(null);
                }, NAMING_TIMEOUT_MS);
            })
        ]);
    } catch (e) {
        namingFailure(style, 'crossref-miss');
    } finally {
        clearTimeout(timeoutId);
    }

    // A failed rename leaves the degraded name inside the save folder, which is recoverable.
    return `${folder}/${named || original}`;
}

// ---- The download engine ----

const ACTIVE_DOWNLOAD_TTL_MS = 5 * 60 * 1000;

function registerName(url, filename) {
    if (!url) return;
    activeDownloads[url] = { filename: filename, expiresAt: Date.now() + ACTIVE_DOWNLOAD_TTL_MS };
    persistSessionState();
}

function takeName(url) {
    if (!url) return null;
    const entry = activeDownloads[url];
    if (!entry) return null;
    delete activeDownloads[url];
    persistSessionState();
    if (entry.expiresAt && entry.expiresAt < Date.now()) return null;
    return entry.filename;
}

function originalFilenameFrom(url) {
    const text = String(url || '');
    if (!text || text.startsWith('blob:')) return 'Unknown.pdf';
    try {
        return new URL(text).pathname.split('/').pop() || 'Unknown.pdf';
    } catch (e) {
        return text.split('/').pop() || 'Unknown.pdf';
    }
}

// A DownloadItem's filename is a local path; only its last segment is a name to work from.
function baseNameOf(filename) {
    return String(filename || '').split(/[\\/]/).pop() || 'Unknown.pdf';
}

function doiFromUrl(url) {
    const match = String(url || '').match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/i);
    return match ? match[1].replace(/[.;,]$/, '').replace(/\.pdf$/i, '') : null;
}

// Attribution: the item's own referrer against the URL-keyed index, then byExtensionId,
// then the active tab as a logged last resort. A DownloadItem carries no tab id.
function recordForItem(item) {
    const referrer = item && item.referrer;
    if (referrer && metadataByUrl[referrer]) return metadataByUrl[referrer];
    if (item && item.byExtensionId) {
        if (globalLastKnownMetadata && (globalLastKnownMetadata.doi || globalLastKnownMetadata.isbn || globalLastKnownMetadata.title)) {
            return globalLastKnownMetadata;
        }
    }
    return null;
}

async function activeTabRecord() {
    const tabs = await new Promise((resolve) => {
        try { chrome.tabs.query({ active: true, currentWindow: true }, (found) => resolve(found || [])); }
        catch (e) { resolve([]); }
    });
    const tabId = tabs[0] && tabs[0].id;
    if (tabId != null && currentTabMetadata[tabId]) return currentTabMetadata[tabId];
    return globalLastKnownMetadata;
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    // HTML Shield: an HTML response never becomes a PDF, and now says so in the log.
    if (item.mime === 'text/html' && !item.url.includes('google.com/scholar') && !item.url.includes('libgen')) {
        try { chrome.downloads.cancel(item.id); } catch (e) {}
        systemLog('HTML_CANCELLED', 'Prevented an HTML landing page from saving as a PDF', { reason: 'html-download' });
        return true;
    }

    (async () => {
        await rehydrateSessionState();

        const registered = takeName(item.url) || takeName(item.finalUrl);
        if (registered) {
            suggest({ filename: registered, conflictAction: 'uniquify' });
            return;
        }

        const settings = await getLocal(['saveFolder']);
        const folder = settings.saveFolder || 'Renamed Papers';
        if (item.filename && item.filename.startsWith(`${folder}/`)) {
            suggest({ filename: item.filename, conflictAction: 'uniquify' });
            return;
        }

        let record = recordForItem(item);
        if (!record) {
            systemLog('ATTRIBUTION_FALLBACK', 'No referrer matched; used the active tab', { reason: 'active-tab' });
            record = await activeTabRecord();
        }

        const doi = (record && record.doi) || doiFromUrl(item.finalUrl || item.url);
        const isbn = record && record.isbn;
        const title = record && record.title;
        const text = record && record.text;

        if (!doi && !isbn && !title && !/\.pdf$/i.test(item.filename || '')) {
            suggest({ filename: item.filename });
            return;
        }

        try {
            const filename = await generateFinalFilename({
                doi: doi,
                isbn: isbn,
                text: text,
                title: title,
                originalFilename: baseNameOf(item.filename)
            });
            suggest({ filename: filename, conflictAction: 'uniquify' });
        } catch (e) {
            suggest({ filename: `${folder}/${fallbackFilename(baseNameOf(item.filename), 'pdf')}`, conflictAction: 'uniquify' });
        }
    })();

    return true;
});

// ---- The toolbar badge: derived, never stored ----

function siteKeyFor(url) {
    try {
        return normaliseHost(new URL(url).hostname);
    } catch (e) {
        return '';
    }
}

function badgeFor(overrides, url) {
    const key = siteKeyFor(url);
    if (!key) return '';
    const value = (overrides || {})[key];
    return value === 'on' ? 'ON' : value === 'off' ? 'OFF' : '';
}

async function updateBadge(tabId, url) {
    if (tabId == null) return;
    const stored = await getLocal(['siteOverrides']);
    const text = badgeFor(stored.siteOverrides, url);
    try {
        chrome.action.setBadgeText({ tabId: tabId, text: text });
        if (text) chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: text === 'ON' ? '#7851A9' : '#5b5b5b' });
    } catch (e) {}
}

function refreshBadges() {
    try {
        chrome.tabs.query({}, (tabs) => {
            for (const tab of tabs || []) updateBadge(tab.id, tab.url);
        });
    } catch (e) {}
}

chrome.tabs.onActivated.addListener((info) => {
    try {
        chrome.tabs.get(info.tabId, (tab) => { if (tab) updateBadge(tab.id, tab.url); });
    } catch (e) {}
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo && (changeInfo.url || changeInfo.status === 'complete')) {
        updateBadge(tabId, (tab && tab.url) || (changeInfo && changeInfo.url));
    }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.siteOverrides) refreshBadges();
});

chrome.runtime.onInstalled.addListener(() => {
    loadLibraryDomains();
    refreshLibraryDomains({ force: true });
    refreshBadges();
});

// ---- Messages ----

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'logError') {
        systemLog(message.type, message.message, message.details);
        return false;
    }

    if (message.action === 'getLogsForReport') {
        chrome.storage.local.get(['systemLogs'], (res) => {
            sendResponse({ logs: (res.systemLogs || []).join('\n') });
        });
        return true;
    }

    if (message.action === 'storeMetadata' && sender.tab) {
        (async () => {
            await rehydrateSessionState();
            const tabId = sender.tab.id;
            const pageUrl = sender.tab.url || '';
            const record = {
                doi: message.doi || null,
                isbn: message.isbn || null,
                text: message.text || null,
                title: message.title || null,
                tabId: tabId
            };

            currentTabMetadata[tabId] = record;
            if (pageUrl) metadataByUrl[pageUrl] = record;

            if (message.doi || message.isbn || message.title) {
                const samePaper = isSamePaper(message, globalLastKnownMetadata);
                const isPoorText = (!message.text || message.text.length < 300);
                const hasRichGlobal = (globalLastKnownMetadata.text && globalLastKnownMetadata.text.length >= 300);
                if (!(samePaper && isPoorText && hasRichGlobal)) {
                    globalLastKnownMetadata = record;
                }
            }
            persistSessionState();
        })();
        return false;
    }

    if (message.action === 'checkUnpaywall') {
        fetch(`https://api.unpaywall.org/v2/${encodeURIComponent(message.doi || '')}?email=researcher@example.com`)
            .then((res) => res.json())
            .then((data) => sendResponse({
                url: (data && data.best_oa_location && data.best_oa_location.url_for_pdf) || null,
                checked: true
            }))
            .catch(() => sendResponse({ url: null, checked: true }));
        return true;
    }

    if (message.action === 'getLibraryDomains') {
        (async () => {
            const domains = message.probe === false ? await loadLibraryDomains() : await refreshLibraryDomains();
            sendResponse({ domains: domains });
        })();
        return true;
    }

    if (message.action === 'setSiteOverride') {
        (async () => {
            const stored = await getLocal(['siteOverrides']);
            const overrides = Object.assign({}, stored.siteOverrides || {});
            const host = normaliseHost(message.hostname);
            if (!host) { sendResponse({ success: false, reason: 'No host to set' }); return; }
            if (isFloorHost(host)) {
                sendResponse({ success: false, reason: 'AI chat sites are outside the extension' });
                return;
            }
            if (message.value === 'on' || message.value === 'off') overrides[host] = message.value;
            else delete overrides[host];
            await setLocal({ siteOverrides: overrides });
            sendResponse({ success: true, siteOverrides: overrides });
        })();
        return true;
    }

    if (message.action === 'prepareDirectSave') {
        (async () => {
            await rehydrateSessionState();
            const url = message.url || '';
            try {
                const filename = await generateFinalFilename({
                    doi: message.doi,
                    isbn: message.isbn,
                    text: message.text,
                    title: message.title,
                    originalFilename: originalFilenameFrom(url)
                });
                registerName(url, filename);
                sendResponse({ success: true, filename: filename });
            } catch (error) {
                sendResponse({ success: false, reason: 'CHROME_BLOCKED' });
            }
        })();
        return true;
    }

    if (message.action === 'triggerDirectDownload') {
        (async () => {
            await rehydrateSessionState();
            const url = message.url || '';
            const doi = message.doi || doiFromUrl(url);
            const filename = await generateFinalFilename({
                doi: doi,
                isbn: message.isbn,
                text: message.text,
                title: message.title,
                originalFilename: originalFilenameFrom(url)
            });
            registerName(url, filename);

            try {
                chrome.downloads.download({ url: url, filename: filename, conflictAction: 'uniquify', saveAs: false }, (downloadId) => {
                    if (chrome.runtime.lastError || !downloadId) {
                        systemLog('CHROME_DL_ERROR', chrome.runtime.lastError ? chrome.runtime.lastError.message : 'No download ID', { reason: 'CHROME_BLOCKED' });
                        sendResponse({ success: false, reason: 'CHROME_BLOCKED' });
                        return;
                    }
                    sendResponse({ success: true, filename: filename });
                });
            } catch (error) {
                sendResponse({ success: false, reason: 'CHROME_BLOCKED' });
            }
        })();
        return true;
    }

    return false;
});
