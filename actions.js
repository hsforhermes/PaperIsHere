// actions.js — turns the page record, the settings and the library domains into the popover's rows.
// Loaded after page.js, before content.js, in the same content-script scope.
// Interface: buildActions(pageInfo, settings, domains) → [{ id, label, kind, url, state, reason, meta }]
// Pure: no DOM, no network, one call per generation. Row order is by borrowing friction:
// concrete first, aggregator second, login-walled last.

const NEXUS_DEFAULT_BOT = 'sks7777777nexusbot';

// Book sources share one condition, so the user learns one rule rather than three.
function bookQuery(page) {
    return page.isbn || page.doi || page.title || null;
}

function domainValue(entry, fallback) {
    if (typeof entry === 'string') return entry.replace(/\/$/, '');
    if (entry && entry.value) return String(entry.value).replace(/\/$/, '');
    return fallback.replace(/\/$/, '');
}

// A domain the runtime could not validate is shown unavailable rather than linked.
// `validated: null` means the service is never probed (Z-Library), which is not a failure.
function domainState(entry) {
    if (!entry || typeof entry === 'string') return 'ready';
    if (entry.validated === false) return 'unavailable';
    return 'ready';
}

function buildLibgenSearchUrl(domain, query) {
    const base = domainValue(domain, 'https://libgen.li');
    const encoded = encodeURIComponent(query);
    const format2 = ['libgen.li', 'libgen.la', 'libgen.lc', 'libgen.bz', 'libgen.vg'].some(d => base.includes(d));
    if (format2) {
        return `${base}/index.php?req=${encoded}&columns%5B%5D=t&columns%5B%5D=a&columns%5B%5D=s&columns%5B%5D=y&columns%5B%5D=p&columns%5B%5D=i&objects%5B%5D=f&objects%5B%5D=e&objects%5B%5D=s&objects%5B%5D=a&objects%5B%5D=p&objects%5B%5D=w&topics%5B%5D=l&topics%5B%5D=c&topics%5B%5D=f&topics%5B%5D=a&topics%5B%5D=m&topics%5B%5D=r&topics%5B%5D=s&res=25&gmode=on&filesuns=all`;
    }
    return `${base}/search.php?req=${encoded}`;
}

function buildSearchPathUrl(domain, query, fallback) {
    return `${domainValue(domain, fallback)}/s/${encodeURIComponent(query)}`;
}

function buildActions(page, settings = {}, domains = {}) {
    const availability = rowAvailability(page);
    const rows = [];

    // 1. Direct Save is always named: where it cannot act, the row carries the reason instead.
    const direct = availability.direct;
    rows.push(direct.available
        ? { id: 'direct', label: 'Save PDF (Direct)', kind: 'save', url: page.pdfUrl, state: 'ready', reason: null, meta: page.doi || '' }
        : { id: 'direct', label: direct.reason, kind: 'save', url: null, state: 'unavailable', reason: direct.reason, meta: '' });

    // 2. Unpaywall only when the open-access check found a location.
    if (availability.unpaywall.available && settings.openAccessUrl) {
        rows.push({ id: 'unpaywall', label: 'Save PDF (Unpaywall)', kind: 'save', url: settings.openAccessUrl, state: 'ready', reason: null, meta: 'Open access' });
    }

    const query = bookQuery(page);

    // 3. Scholar.
    if (availability.scholar.available) {
        rows.push({
            id: 'scholar', label: 'Search in Scholar', kind: 'link',
            url: `https://scholar.google.com/scholar?q=${encodeURIComponent(query)}`,
            state: 'ready', reason: null, meta: ''
        });
    }

    // 4. Sci-Hub, DOI pages only.
    if (availability.sciHub.available) {
        rows.push({
            id: 'sciHub', label: 'Get PDF (Sci-Hub)', kind: 'link',
            url: `${domainValue(domains.sciHub, 'https://sci-hub.st')}/${page.doi}`,
            state: domainState(domains.sciHub),
            reason: domainState(domains.sciHub) === 'unavailable' ? 'Domain not verified' : null,
            meta: ''
        });
    }

    // 5. Nexus.
    if (availability.nexus.available) {
        const bot = String(settings.nexusBot || NEXUS_DEFAULT_BOT).replace('@', '');
        rows.push({
            id: 'nexus', label: 'Search in Nexus (Telegram)', kind: 'link',
            url: `https://t.me/${bot}?text=${encodeURIComponent(query)}`,
            state: 'ready', reason: null, meta: ''
        });
    }

    // 6-8. The three book sources, one condition.
    const books = [
        { id: 'libgen', label: 'Search Libgen (Books)', resolved: 'libgen', build: (d) => buildLibgenSearchUrl(d, query) },
        { id: 'annas', label: "Search Anna's Archive", resolved: 'annas', build: (d) => buildSearchPathUrl(d, query, 'https://annas-archive.gl') },
        { id: 'zLibrary', label: 'Search Z-Library', resolved: 'zLibrary', build: (d) => buildSearchPathUrl(d, query, 'https://z-library.im') }
    ];
    for (const book of books) {
        if (!availability[book.id].available) continue;
        const entry = domains[book.resolved];
        const state = domainState(entry);
        rows.push({
            id: book.id, label: book.label, kind: 'link',
            url: state === 'unavailable' ? null : book.build(entry),
            state: state,
            reason: state === 'unavailable' ? 'Domain not verified' : null,
            meta: ''
        });
    }

    // 9. Libgen's own download page offers the file directly.
    if (availability.libgenSave.available && page.libgenDownloadUrl) {
        rows.push({
            id: 'libgenSave', label: 'Save PDF (Libgen)', kind: 'save',
            url: page.libgenDownloadUrl, state: 'ready', reason: null, meta: ''
        });
    }

    return rows;
}
