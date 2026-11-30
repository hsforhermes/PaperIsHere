// content.js — the in-page surface: one tab, one popover, one interceptor.
// Page reading is page.js, the row model is actions.js, the save contract is save.js.
// One pass per generation: rows are rebuilt from the resolved model and never appended by
// an async callback, which is what used to duplicate the previous article's PDF row.

let pageInfo = {
    doi: null, isbn: null, title: null, text: '', pdfUrl: null,
    restricted: false, sciHub: false, viewer: false, citations: 0, book: false
};
let currentDecision = null;
let siteOverrides = {};
let settingsCache = { fabEnabled: true, nexusBotUsername: NEXUS_DEFAULT_BOT };
let generation = 0;
let metadataRetries = 0;
let retryTimer = null;
const attemptedUrls = new Set();

const EPUB_REDIRECT_HOSTS = ['journals.sagepub.com'];
const METADATA_RETRY_LIMIT = 3;
const RESOLVE_BOUND_MS = 800;

function storageGet(keys) {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.get(keys, (res) => resolve(res || {}));
        } catch (e) { resolve({}); }
    });
}

function overrideForHost() {
    const key = normaliseHost(window.location.hostname);
    const value = siteOverrides[key];
    return value === 'on' || value === 'off' ? value : null;
}

function redirectScopedViewer() {
    if (!EPUB_REDIRECT_HOSTS.some(host => hostMatches(window.location.hostname, [host]))) return;
    if (!window.location.href.includes('/doi/epub/')) return;
    window.location.replace(window.location.href.replace('/doi/epub/', '/doi/epdf/'));
}

function extractSciHubPdfUrl() {
    let downloadUrl = window.location.href;
    const dlBtn = document.querySelector('.download a') || document.querySelector('#menu a[href*=".pdf"]');
    const object = document.querySelector('object[type="application/pdf"]');
    const iframe = document.querySelector('iframe');

    if (dlBtn && dlBtn.href) downloadUrl = dlBtn.href;
    else if (object && object.data) downloadUrl = object.data;
    else if (iframe && iframe.src) downloadUrl = iframe.src;

    if (downloadUrl.startsWith('//')) downloadUrl = 'https:' + downloadUrl;
    else if (downloadUrl.startsWith('/')) downloadUrl = window.location.origin + downloadUrl;
    return downloadUrl;
}

function extractLibgenDownloadUrl() {
    const links = Array.from(document.querySelectorAll('a')).filter(anchor => {
        const text = anchor.textContent.trim().toUpperCase();
        return text === 'GET' || text === 'CLOUDFLARE' || text === 'IPFS.IO' || text === 'PINATA';
    });
    return links.length > 0 ? links[0].href : null;
}

// ---- The surface: one token set, one accessibility contract ----

const SURFACE_STYLES = `
    .root {
        position: fixed;
        left: 10px;
        top: 50%;
        transform: translateY(-50%);
        z-index: 2147483647;
        direction: ltr;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
        color: #14120F;
        font-size: 13px;
        line-height: 1.4;
        text-align: left;
    }
    .tab {
        all: unset;
        box-sizing: border-box;
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        background: #FFFFFF;
        border: 1px solid rgba(20, 18, 15, 0.11);
        border-radius: 16px;
        box-shadow: 0 1px 2px rgba(20, 18, 15, 0.05), 0 10px 22px -14px rgba(20, 18, 15, 0.35);
        color: #14120F;
        cursor: pointer;
        transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
    }
    .tab:hover { background: #F4F2ED; }
    .tab:focus-visible { outline: 2px solid #7851A9; outline-offset: 2px; }
    .tab[aria-expanded="true"] {
        color: #7851A9;
        border-color: #7851A9;
        box-shadow: 0 1px 2px rgba(20, 18, 15, 0.06), 0 0 0 3px rgba(120, 81, 169, 0.14);
    }
    .tab svg { display: block; width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    .tab[data-ready="true"]::after {
        content: "";
        position: absolute;
        top: 6px;
        right: 6px;
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #7851A9;
        box-shadow: 0 0 0 2px #FFFFFF;
    }
    .popover {
        position: absolute;
        left: 56px;
        top: 0;
        width: 340px;
        max-height: calc(100vh - 32px);
        overflow-y: auto;
        overflow-x: hidden;
        padding: 9px;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 7px;
        background: #F1EFEA;
        border: 1px solid rgba(20, 18, 15, 0.11);
        border-radius: 20px;
        box-shadow: 0 2px 4px rgba(20, 18, 15, 0.08), 0 26px 48px -22px rgba(20, 18, 15, 0.55);
        opacity: 0;
        visibility: hidden;
        transition: opacity 160ms ease, transform 160ms ease;
        transform: translateY(-4px);
    }
    .popover[data-open="true"] { opacity: 1; visibility: visible; transform: translateY(0); }
    .head {
        grid-column: span 2;
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
        padding: 4px 4px 2px;
    }
    .pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        align-self: flex-start;
        max-width: 100%;
        padding: 3px 9px 3px 7px;
        font-size: 11px;
        font-weight: 500;
        color: #5C5952;
        background: #FFFFFF;
        border: 1px solid rgba(20, 18, 15, 0.11);
        border-radius: 999px;
    }
    .pill span:last-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 999px; background: #8E8A81; }
    .dot.accent { background: #7851A9; }
    .dot.ok { background: #1F6F3F; }
    .dot.err { background: #B3261E; }
    .title {
        margin: 0;
        font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
        font-size: 15px;
        font-weight: 600;
        line-height: 1.25;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }
    .record {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        color: #5C5952;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .tile {
        all: unset;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
        min-width: 0;
        min-height: 76px;
        padding: 10px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
        font-size: 13px;
        line-height: 1.25;
        text-align: left;
        color: #14120F;
        background: #FFFFFF;
        border: 1px solid rgba(20, 18, 15, 0.11);
        border-radius: 11px;
        box-shadow: 0 1px 2px rgba(20, 18, 15, 0.04);
        cursor: pointer;
        transition: background-color 140ms ease, border-color 140ms ease;
    }
    .tile:hover { background: #FBFAF7; border-color: rgba(20, 18, 15, 0.22); }
    .tile:focus-visible { outline: 2px solid #7851A9; outline-offset: 2px; }
    .tile.primary {
        grid-column: span 2;
        min-height: 82px;
        color: #FFFFFF;
        background: #7851A9;
        border-color: #7851A9;
        box-shadow: 0 10px 20px -14px rgba(120, 81, 169, 0.9);
    }
    .tile.primary:hover { background: #6A4797; border-color: #6A4797; }
    .tile.accent-line { grid-column: span 2; color: #7851A9; border-color: rgba(120, 81, 169, 0.45); }
    .tile.unavailable {
        grid-column: span 2;
        color: #5C5952;
        background: #F4F2ED;
        border-style: dashed;
        box-shadow: none;
        cursor: default;
    }
    .tile.unavailable:hover { background: #F4F2ED; border-color: rgba(20, 18, 15, 0.11); }
    .tile-icon { display: flex; color: #5C5952; }
    .tile-icon svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    .tile-label {
        min-width: 0;
        max-width: 100%;
        font-size: 13px;
        font-weight: 600;
        line-height: 1.2;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .tile-meta {
        min-width: 0;
        max-width: 100%;
        margin-top: auto;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        line-height: 1.3;
        color: #5C5952;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .tile.primary .tile-icon, .tile.primary .tile-label { color: #FFFFFF; }
    .tile.primary .tile-label { font-size: 15px; }
    .tile.primary .tile-meta { color: rgba(255, 255, 255, 0.92); }
    .tile.accent-line .tile-icon { color: #7851A9; }
    .tile.unavailable .tile-icon, .tile.unavailable .tile-meta { color: #5C5952; }
    .status {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 30px;
        padding: 0 9px;
        font-size: 11px;
        color: #5C5952;
        background: #FFFFFF;
        border: 1px solid rgba(20, 18, 15, 0.11);
        border-radius: 8px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .popover .status { grid-column: span 2; }
    .root > .status {
        position: absolute;
        left: 56px;
        top: 50px;
        max-width: 340px;
        box-shadow: 0 10px 22px -14px rgba(20, 18, 15, 0.35);
    }
    .status[data-state="none"] { display: none; }
    .status[data-state="saved"] { color: #1F6F3F; }
    .status[data-state="failed"] { color: #B3261E; }
    @media (prefers-reduced-motion: reduce) {
        .tab, .popover, .tile { transition: none; }
    }
`;

const TAB_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8L18 7.5v13H6z"></path><path d="M14 3.5v4h4"></path></svg>`;
const SAVE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10"></path><path d="M8 11l4 4 4-4"></path><path d="M5 20h14"></path></svg>`;
const LINK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"></path><path d="M20 4l-9 9"></path><path d="M10 5H5v14h14v-5"></path></svg>`;

// A tile is 145px wide: the row label stays the accessible name, the tile carries the short one.
const TILE_LABELS = {
    scholar: 'Scholar',
    sciHub: 'Sci-Hub',
    nexus: 'Nexus',
    libgen: 'Libgen',
    annas: "Anna's Archive",
    zLibrary: 'Z-Library'
};

const Surface = {
    host: null,
    root: null,
    shadow: null,
    tab: null,
    popover: null,
    status: null,
    statusDot: null,
    statusText: null,
    rows: [],
    isOpen: false,

    mount() {
        this.unmount();

        const host = document.createElement('div');
        host.id = 'paperishere-ui-wrapper';
        host.style.cssText = 'all: initial; position: static; display: block;';

        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = SURFACE_STYLES;
        shadow.appendChild(style);

        const root = document.createElement('div');
        root.className = 'root';

        const popover = document.createElement('div');
        popover.className = 'popover';
        popover.id = 'paperishere-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', 'PaperIsHere actions');
        popover.dataset.open = 'false';

        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'tab';
        tab.setAttribute('aria-label', 'PaperIsHere actions');
        tab.setAttribute('aria-expanded', 'false');
        tab.setAttribute('aria-controls', 'paperishere-popover');
        tab.innerHTML = TAB_ICON;

        const status = document.createElement('div');
        status.className = 'status';
        status.setAttribute('role', 'status');
        status.dataset.state = 'none';
        const statusDot = document.createElement('span');
        statusDot.className = 'dot';
        statusDot.setAttribute('aria-hidden', 'true');
        const statusText = document.createElement('span');
        statusText.className = 'status-text';
        status.appendChild(statusDot);
        status.appendChild(statusText);

        root.appendChild(popover);
        root.appendChild(tab);
        root.appendChild(status);
        shadow.appendChild(root);
        document.body.appendChild(host);

        this.host = host;
        this.root = root;
        this.shadow = shadow;
        this.tab = tab;
        this.popover = popover;
        this.status = status;
        this.statusDot = statusDot;
        this.statusText = statusText;

        tab.addEventListener('click', (event) => {
            event.stopPropagation();
            this.toggle();
        });

        popover.addEventListener('keydown', (event) => {
            if (event.key !== 'Tab') return;
            const items = this.focusables();
            if (!items.length) return;
            const last = items[items.length - 1];
            if (!event.shiftKey && event.target === last) this.close(false);
        });
    },

    unmount() {
        if (this.host && this.host.parentNode) this.host.remove();
        this.host = null;
        this.root = null;
        this.shadow = null;
        this.tab = null;
        this.popover = null;
        this.status = null;
        this.statusDot = null;
        this.statusText = null;
        this.rows = [];
        this.isOpen = false;
    },

    focusables() {
        if (!this.popover) return [];
        return Array.from(this.popover.querySelectorAll('button:not([disabled])'));
    },

    setStatus(state, text) {
        if (!this.status || !this.statusText) return;
        if (!text) {
            this.status.dataset.state = 'none';
            this.statusText.textContent = '';
            this.statusDot.className = 'dot';
            return;
        }
        const settled = state === 'failed' ? 'failed' : state === 'saved' ? 'saved' : 'idle';
        this.status.dataset.state = settled;
        this.statusDot.className = settled === 'saved' ? 'dot ok' : settled === 'failed' ? 'dot err' : 'dot';
        this.statusText.textContent = text;
    },

    // What the page says it is, as a word, before any number of rows.
    recordKind() {
        if (pageInfo.restricted) return 'Restricted access';
        if (pageInfo.sciHub) return 'Sci-Hub record';
        if (pageInfo.book) return 'Book detected';
        if (pageInfo.viewer) return 'PDF viewer';
        return 'Article detected';
    },

    recordLine() {
        const kind = pageInfo.book ? 'Book' : pageInfo.viewer ? 'PDF viewer' : 'Article';
        const id = pageInfo.doi || pageInfo.isbn || '';
        return id ? `${kind} · ${id}` : `${kind} · ${normaliseHost(window.location.hostname)}`;
    },

    tileLabel(row) {
        if (row.kind === 'save') return row.state === 'unavailable' ? 'Save PDF unavailable' : 'Save PDF';
        return TILE_LABELS[row.id] || row.label;
    },

    tileMeta(row) {
        if (row.state === 'unavailable') return row.reason || '';
        if (row.kind === 'save') {
            if (row.id === 'unpaywall') return 'Open access';
            if (row.id === 'libgenSave') return 'Libgen';
            if (row.id === 'sciHub') return 'Sci-Hub';
            return `Direct · ${normaliseHost(window.location.hostname)}`;
        }
        try {
            return new URL(row.url).hostname.replace(/^www\./, '');
        } catch (e) {
            return '';
        }
    },

    render(rows) {
        if (!this.popover) return;
        const status = this.status;
        this.popover.textContent = '';
        this.rows = rows;

        // One header for the generation: the page's word, then the record it points at.
        const head = document.createElement('div');
        head.className = 'head';

        const pill = document.createElement('span');
        pill.className = 'pill';
        const pillDot = document.createElement('span');
        pillDot.className = pageInfo.restricted ? 'dot err' : 'dot accent';
        pillDot.setAttribute('aria-hidden', 'true');
        const pillWord = document.createElement('span');
        pillWord.textContent = this.recordKind();
        pill.appendChild(pillDot);
        pill.appendChild(pillWord);
        head.appendChild(pill);

        if (pageInfo.title) {
            const title = document.createElement('p');
            title.className = 'title';
            title.textContent = pageInfo.title;
            head.appendChild(title);
        }

        const record = document.createElement('span');
        record.className = 'record';
        record.textContent = this.recordLine();
        head.appendChild(record);
        this.popover.appendChild(head);

        let primaryTaken = false;

        for (const row of rows) {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'tile';
            tile.dataset.kind = row.kind;
            tile.dataset.state = row.state;
            tile.dataset.action = row.id;

            if (row.kind === 'save') {
                if (row.state === 'unavailable') tile.classList.add('unavailable');
                else if (!primaryTaken) { tile.classList.add('primary'); primaryTaken = true; }
                else tile.classList.add('accent-line');
            }

            const label = this.tileLabel(row);
            const meta = this.tileMeta(row);
            const name = row.kind === 'save' && row.state === 'unavailable'
                ? `${label} — ${row.reason || row.label}`
                : row.label;
            tile.setAttribute('aria-label', name);
            if (label !== row.label) tile.title = row.label;

            if (row.state === 'unavailable') {
                tile.disabled = true;
                tile.setAttribute('aria-disabled', 'true');
            } else {
                tile.addEventListener('click', () => this.activate(row, tile));
            }

            const icon = document.createElement('span');
            icon.className = 'tile-icon';
            icon.innerHTML = row.kind === 'save' ? SAVE_ICON : LINK_ICON;

            const labelEl = document.createElement('span');
            labelEl.className = 'tile-label';
            labelEl.textContent = label;

            tile.appendChild(icon);
            tile.appendChild(labelEl);

            if (meta) {
                const metaEl = document.createElement('span');
                metaEl.className = 'tile-meta';
                metaEl.textContent = meta;
                tile.appendChild(metaEl);
            }

            this.popover.appendChild(tile);
        }

        // The strip belongs to the panel while it is open, and to the tab's corner while it is not.
        if (status) {
            const target = this.isOpen ? this.popover : this.root;
            if (target) target.appendChild(status);
        }
        if (this.tab) this.tab.dataset.ready = rows.length ? 'true' : 'false';
    },

    activate(row, button) {
        if (row.kind === 'link') {
            this.close();
            window.open(row.url, '_blank', 'noopener');
            return;
        }
        directSave({
            element: button,
            url: row.url,
            page: pageInfo,
            logType: row.id === 'libgenSave' ? 'LIBGEN_SAVE_FAIL' : 'UI_DOWNLOAD_FAIL',
            onStatus: (state, text) => this.setStatus(state, text),
            env: { attempted: attemptedUrls }
        });
    },

    open() {
        if (!this.popover || !this.tab) return;
        this.isOpen = true;
        // The strip moves into the panel, so one live region follows the surface it speaks for.
        if (this.status && this.status.parentNode !== this.popover) this.popover.appendChild(this.status);
        this.popover.dataset.open = 'true';
        this.tab.setAttribute('aria-expanded', 'true');
        this.clampToViewport();

        const items = this.focusables();
        if (items.length) items[0].focus();
        else this.tab.focus();
    },

    // One measurement at open, never a per-scroll collision frame: the tab sits at the
    // vertical centre, which is outside the bottom-left band where cookie banners live.
    clampToViewport() {
        if (!this.popover) return;
        this.popover.style.top = '0px';
        this.popover.style.left = '';
        const margin = 16;
        const rect = this.popover.getBoundingClientRect();
        let offset = 0;
        if (rect.bottom > window.innerHeight - margin) offset = window.innerHeight - margin - rect.bottom;
        if (rect.top + offset < margin) offset = margin - rect.top;
        this.popover.style.top = `${Math.round(offset)}px`;

        // A narrow viewport gets the panel shifted left rather than pushed off the right edge.
        if (rect.right > window.innerWidth - margin) {
            this.popover.style.left = `${Math.round(Math.min(0, window.innerWidth - margin - rect.right))}px`;
        }
    },

    close(returnFocus) {
        if (!this.isOpen) return;
        this.isOpen = false;
        if (this.popover) this.popover.dataset.open = 'false';
        if (this.status && this.root && this.status.parentNode !== this.root) this.root.appendChild(this.status);
        if (this.tab) {
            this.tab.setAttribute('aria-expanded', 'false');
            if (returnFocus) this.tab.focus();
        }
    },

    toggle() {
        if (this.isOpen) this.close(true);
        else this.open();
    }
};

// ---- One pass per generation ----

function sendMessage(message) {
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) { resolve(null); return; }
                resolve(response || null);
            });
        } catch (e) { resolve(null); }
    });
}

function withinBound(ms, promise, fallback) {
    return Promise.race([
        promise.catch(() => fallback),
        new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
    ]);
}

async function resolveDomains() {
    const reply = await sendMessage({ action: 'getLibraryDomains' });
    if (reply && reply.domains) return reply.domains;
    const stored = await storageGet(['libraryDomains']);
    return stored.libraryDomains || {};
}

async function resolveOpenAccess() {
    if (!pageInfo.doi || pageInfo.restricted || pageInfo.viewer) return { url: null, checked: true };
    const reply = await sendMessage({ action: 'checkUnpaywall', doi: pageInfo.doi });
    return { url: (reply && reply.url) || null, checked: true };
}

async function renderSurface(decision) {
    const pass = ++generation;

    let domains = {};
    let openAccess = { url: null };
    const resolved = await withinBound(RESOLVE_BOUND_MS, Promise.all([resolveDomains(), resolveOpenAccess()]), null);
    if (resolved) {
        domains = resolved[0] || {};
        openAccess = resolved[1] || openAccess;
    } else {
        const stored = await storageGet(['libraryDomains']);
        domains = stored.libraryDomains || {};
    }

    // A reply whose generation is stale is dropped, never appended.
    if (pass !== generation) return;
    if (!currentDecision || !currentDecision.surface) return;

    const record = Object.assign({}, pageInfo, { libgenDownloadUrl: extractLibgenDownloadUrl() });
    const rows = buildActions(record, {
        nexusBot: settingsCache.nexusBotUsername,
        openAccessUrl: openAccess.url
    }, domains);

    if (pageInfo.sciHub) {
        for (const row of rows) {
            if (row.id !== 'sciHub') continue;
            row.kind = 'save';
            row.label = 'Save PDF (Sci-Hub)';
            row.url = extractSciHubPdfUrl();
        }
    }

    if (!Surface.host) Surface.mount();
    Surface.render(rows);
}

// ---- Lifecycle ----

function teardown() {
    generation++;
    Surface.unmount();
}

function metadataGateOpen(page) {
    return page.citations >= CITATION_QUORUM || isPublisherPage(window.location) ||
        page.viewer || page.book || !!page.sciHub;
}

async function initializeExtension() {
    redirectScopedViewer();

    const settings = await storageGet(['fabEnabled', 'siteOverrides', 'nexusBotUsername']);
    settingsCache = {
        fabEnabled: settings.fabEnabled !== false,
        nexusBotUsername: settings.nexusBotUsername || NEXUS_DEFAULT_BOT
    };
    siteOverrides = settings.siteOverrides || {};

    if (!settingsCache.fabEnabled) {
        disarmInterceptor();
        teardown();
        return;
    }

    const page = readPage({ document: document, location: window.location });
    pageInfo = page;
    const decision = decide(page, overrideForHost());
    currentDecision = decision;

    if (decision.store) {
        try {
            chrome.runtime.sendMessage({ action: 'storeMetadata', doi: page.doi, isbn: page.isbn, text: page.text, title: page.title });
        } catch (e) {}
    }

    if (decision.intercept) armInterceptor();
    else disarmInterceptor();

    if (!decision.surface) {
        teardown();
        // Bounded retries: metadata often arrives after first paint, but never forever.
        if (!floorReason(window.location) && !metadataGateOpen(page) && metadataRetries < METADATA_RETRY_LIMIT) {
            metadataRetries++;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => { retryTimer = null; initializeExtension(); }, 1000);
        }
        return;
    }

    metadataRetries = 0;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    await renderSurface(decision);
}

// The capture-phase interceptor is armed only where the page can honour a save.
let interceptorArmed = false;

function isPdfLink(anchor) {
    const href = (anchor.href || '').toLowerCase();
    const text = (anchor.innerText || '').toLowerCase();
    const isScholarSite = window.location.hostname.includes('scholar.google.com');

    if (!isScholarSite && (href.includes('academia.edu') || href.includes('researchgate.net'))) return false;

    const isPdfText = text.includes('download pdf') || text.includes('save pdf') ||
        text.trim() === 'pdf' || text.includes('[pdf]');
    const hasPdfShape = href.endsWith('.pdf') || href.includes('.pdf?') ||
        href.includes('/doi/pdf/') || href.includes('/doi/epdf/');

    if (hasPdfShape) return true;
    if (!isPdfText) return false;

    try {
        return window.location.hostname === new URL(anchor.href, window.location.origin).hostname;
    } catch (e) {
        return false;
    }
}

function handleIntercept(event) {
    if (!currentDecision || !currentDecision.intercept) return;
    if (event.target.closest && event.target.closest('#paperishere-ui-wrapper')) return;

    const anchor = event.target.closest && event.target.closest('a');
    if (!anchor || !anchor.href) return;
    if (anchor.dataset && (anchor.dataset.paperishere || anchor.dataset.paperishereBypass === 'true')) return;
    if (pageInfo.sciHub || window.location.hostname.includes('libgen')) return;
    if (pageInfo.restricted) return;
    if (!isPdfLink(anchor)) return;

    event.preventDefault();
    event.stopPropagation();

    directSave({
        element: anchor,
        url: anchor.href,
        page: pageInfo,
        logType: 'INTERCEPTOR_FAIL',
        marker: 'attribute',
        onStatus: (state, text) => Surface.setStatus(state, text),
        env: { attempted: attemptedUrls }
    });
}

function armInterceptor() {
    if (interceptorArmed) return;
    interceptorArmed = true;
    document.addEventListener('click', handleIntercept, true);
}

function disarmInterceptor() {
    if (!interceptorArmed) return;
    interceptorArmed = false;
    document.removeEventListener('click', handleIntercept, true);
}

// ---- Global listeners ----

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && Surface.isOpen) {
        event.preventDefault();
        Surface.close(true);
    }
}, true);

document.addEventListener('pointerdown', (event) => {
    if (!Surface.isOpen) return;
    const path = event.composedPath ? event.composedPath() : [];
    if (!path.includes(Surface.host)) Surface.close();
}, true);

document.addEventListener('visibilitychange', () => {
    if (document.hidden) Surface.close();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if ('fabEnabled' in changes || 'siteOverrides' in changes || 'nexusBotUsername' in changes) {
        Surface.close();
        initializeExtension();
    }
});

function setupMutationObserver() {
    if (!document.body) return;
    let lastKnownUrl = window.location.href;
    let debounce = null;
    new MutationObserver(() => {
        if (window.location.href === lastKnownUrl) return;
        lastKnownUrl = window.location.href;
        Surface.close();
        generation++;
        attemptedUrls.clear();        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => { debounce = null; initializeExtension(); }, 800);
    }).observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        initializeExtension();
        setupMutationObserver();
    });
} else {
    initializeExtension();
    setupMutationObserver();
}
