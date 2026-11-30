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
        left: 0;
        top: 50%;
        transform: translateY(-50%);
        z-index: 2147483647;
        direction: ltr;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
        color: #111;
        font-size: 13px;
        line-height: 1.35;
        text-align: left;
    }
    .tab {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        background: #ffffff;
        border: 1px solid rgba(0, 0, 0, 0.12);
        border-left: none;
        border-radius: 0 4px 4px 0;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 1px #ffffff;
        color: #111;
        cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease;
    }
    .tab:hover { background: #f6f6f4; }
    .tab:focus-visible { outline: 2px solid #7851A9; outline-offset: 2px; }
    .tab[aria-expanded="true"] { color: #7851A9; }
    .tab svg { display: block; width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2; }
    .popover {
        position: absolute;
        left: 52px;
        top: 0;
        width: 280px;
        background: #ffffff;
        border: 1px solid rgba(0, 0, 0, 0.12);
        border-radius: 4px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.04);
        padding: 4px;
        opacity: 0;
        visibility: hidden;
        transition: opacity 160ms ease, transform 160ms ease;
        transform: translateY(-4px);
    }
    .popover[data-open="true"] { opacity: 1; visibility: visible; transform: translateY(0); }
    .row {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-height: 44px;
        padding: 4px 12px;
        border-radius: 4px;
        cursor: pointer;
        color: #111;
        transition: background-color 120ms ease;
    }
    .row:hover { background: #f6f6f4; }
    .row:focus-visible { outline: 2px solid #7851A9; outline-offset: -2px; }
    .row[data-state="unavailable"] { cursor: default; color: #8a8a8a; }
    .row[data-state="unavailable"]:hover { background: transparent; }
    .row-icon { flex: 0 0 auto; display: flex; align-items: center; color: #5b5b5b; }
    .row[data-kind="save"] .row-icon { color: #7851A9; }
    .row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .row-label {
        font-size: 15px;
        font-weight: 500;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }
    .row-meta {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
        color: #5b5b5b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .row[data-state="unavailable"] .row-meta { color: #8a8a8a; }
    .status {
        position: absolute;
        left: 52px;
        top: 52px;
        max-width: 280px;
        font-size: 12px;
        color: #5b5b5b;
        background: #ffffff;
        border: 1px solid rgba(0, 0, 0, 0.12);
        border-radius: 4px;
        padding: 4px 8px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .status[data-state="none"] { display: none; }
    .status[data-state="saved"] { color: #1f6f3f; }
    .status[data-state="failed"] { color: #b3261e; }
    @media (prefers-reduced-motion: reduce) {
        .tab, .popover, .row { transition: none; }
    }
`;

const TAB_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"></path><path d="M14 3v4h4"></path></svg>`;
const SAVE_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 4v10"></path><path d="M8 11l4 4 4-4"></path><path d="M5 20h14"></path></svg>`;
const LINK_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14 4h6v6"></path><path d="M20 4l-9 9"></path><path d="M10 5H5v14h14v-5"></path></svg>`;

const Surface = {
    host: null,
    root: null,
    shadow: null,
    tab: null,
    popover: null,
    status: null,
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
        this.rows = [];
        this.isOpen = false;
    },

    focusables() {
        if (!this.popover) return [];
        return Array.from(this.popover.querySelectorAll('button:not([disabled])'));
    },

    setStatus(state, text) {
        if (!this.status) return;
        if (!text) {
            this.status.dataset.state = 'none';
            this.status.textContent = '';
            return;
        }
        this.status.dataset.state = state === 'failed' ? 'failed' : state === 'saved' ? 'saved' : 'idle';
        this.status.textContent = text;
    },

    render(rows) {
        if (!this.popover) return;
        this.popover.textContent = '';
        this.rows = rows;

        for (const row of rows) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'row';
            button.dataset.kind = row.kind;
            button.dataset.state = row.state;
            button.dataset.action = row.id;
            if (row.state === 'unavailable') {
                button.disabled = true;
                button.setAttribute('aria-disabled', 'true');
            } else {
                button.addEventListener('click', () => this.activate(row, button));
            }

            const icon = document.createElement('span');
            icon.className = 'row-icon';
            icon.innerHTML = row.kind === 'save' ? SAVE_ICON : LINK_ICON;

            const text = document.createElement('span');
            text.className = 'row-text';
            const label = document.createElement('span');
            label.className = 'row-label';
            label.textContent = row.label;
            text.appendChild(label);

            if (row.meta) {
                const metaEl = document.createElement('span');
                metaEl.className = 'row-meta';
                metaEl.textContent = row.meta;
                text.appendChild(metaEl);
            }

            button.appendChild(icon);
            button.appendChild(text);
            this.popover.appendChild(button);
        }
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
        const rect = this.popover.getBoundingClientRect();
        const margin = 16;
        let offset = 0;
        if (rect.bottom > window.innerHeight - margin) offset = window.innerHeight - margin - rect.bottom;
        if (rect.top + offset < margin) offset = margin - rect.top;
        this.popover.style.top = `${Math.round(offset)}px`;
    },

    close(returnFocus) {
        if (!this.isOpen) return;
        this.isOpen = false;
        if (this.popover) this.popover.dataset.open = 'false';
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
