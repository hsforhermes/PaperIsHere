// save.js — one Direct Save contract: fetch in the page's own context, triage the response,
// name before the download, then Saving… → Saved / Failed — <reason> → restore.
// Loaded after page.js, before content.js, in the same content-script scope.
// Interface: directSave({ element, url, page, logType, marker, onStatus, env }) → Promise
//            resolvePdf({ fetch, location, url, maxBytes, attempted }) → { ok, reason, blob }
//            saveLabelFor(state, reason) → one phrase per state and reason code
// The FAB, the interceptor and the Libgen/anchor rows differ only in how they pick the url.

const SAVE_RESTORE_MS = 3000;
const SAVE_FAIL_RESTORE_MS = 8000;
const SAVE_FORGET_MS = 60000;

// A save holds the PDF in page memory, so the transfer is capped and the site's own
// button is the documented fallback above the cap.
const MAX_DIRECT_BYTES = 60 * 1024 * 1024;

const REASON_PHRASES = {
    CHROME_BLOCKED: 'Blocked by Chrome',
    TIMEOUT: 'Timed out',
    RESTRICTED: 'Paywalled — no direct PDF',
    VIEWER: "Viewer page — use the site's button",
    NO_PDF: 'No PDF on this page',
    NO_DOI: 'No DOI found',
    HTML_RESPONSE: 'Publisher returned a web page, not a PDF',
    NOT_PDF: 'Publisher returned something other than a PDF',
    CROSS_ORIGIN: "Cross-origin — use the site's own button",
    TOO_LARGE: "Too large to hold in the page — use the site's own button",
    ALREADY_ATTEMPTED: "Already tried — use the site's own button",
    NETWORK: 'Network error'
};

function saveLabelFor(state, reason) {
    if (state === 'saving') return 'Saving…';
    if (state === 'saved') return 'Saved';
    if (reason && REASON_PHRASES[reason]) return `Failed — ${REASON_PHRASES[reason]}`;
    if (reason && /^http-\d{3}$/.test(reason)) return `Failed — the publisher refused (${reason.slice(5)})`;
    if (reason) return `Failed — ${String(reason).slice(0, 40)}`;
    return 'Failed';
}

const attemptedPdfUrls = new Set();

// One attempt per URL: a one-time or signed URL must never be consumed by a retry.
async function resolvePdf({ fetch: doFetch, location, url, maxBytes, attempted } = {}) {
    if (!url) return { ok: false, reason: 'NO_PDF' };
    if (!doFetch) return { ok: false, reason: 'NETWORK' };

    const seen = attempted || attemptedPdfUrls;
    if (seen.has(url)) return { ok: false, reason: 'ALREADY_ATTEMPTED' };
    seen.add(url);

    let target;
    try {
        target = new URL(url, location && location.origin ? location.origin : undefined);
    } catch (e) {
        return { ok: false, reason: 'NO_PDF' };
    }
    if (location && location.origin && target.origin !== location.origin) {
        return { ok: false, reason: 'CROSS_ORIGIN' };
    }

    let response;
    try {
        response = await doFetch(target.href, { credentials: 'include' });
    } catch (error) {
        return { ok: false, reason: error && error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
    }

    if (!response || response.ok === false) {
        return { ok: false, reason: `http-${response ? response.status : 0}` };
    }

    const type = String((response.headers && response.headers.get && response.headers.get('content-type')) || '');
    if (type.toLowerCase().includes('text/html')) return { ok: false, reason: 'HTML_RESPONSE' };
    if (type && !type.toLowerCase().includes('application/pdf')) return { ok: false, reason: 'NOT_PDF' };

    let blob;
    try {
        blob = await response.blob();
    } catch (error) {
        return { ok: false, reason: 'NETWORK' };
    }
    if (!blob || blob.size === 0) return { ok: false, reason: 'HTML_RESPONSE' };
    if (blob.size > (maxBytes || MAX_DIRECT_BYTES)) return { ok: false, reason: 'TOO_LARGE' };

    const pdf = typeof Blob === 'function' ? new Blob([blob], { type: 'application/pdf' }) : blob;
    return { ok: true, reason: null, blob: pdf };
}

function sendToRuntime(message) {
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) {
                    resolve({ success: false, reason: 'CHROME_BLOCKED' });
                    return;
                }
                resolve(response || { success: false, reason: 'CHROME_BLOCKED' });
            });
        } catch (e) {
            resolve({ success: false, reason: 'CHROME_BLOCKED' });
        }
    });
}

function baseName(filename) {
    return String(filename || '').split('/').pop();
}

function directSave({ element, url, page, logType, marker, onStatus, env } = {}) {
    const environment = env || {};
    const doc = environment.document || (typeof document !== 'undefined' ? document : null);
    const runtimeLocation = environment.location || (typeof location !== 'undefined' ? location : null);
    const doFetch = environment.fetch || (typeof fetch === 'function' ? fetch : null);
    const createObjectURL = environment.createObjectURL ||
        (typeof URL !== 'undefined' && URL.createObjectURL ? (blob) => URL.createObjectURL(blob) : null);
    const revokeObjectURL = environment.revokeObjectURL ||
        (typeof URL !== 'undefined' && URL.revokeObjectURL ? (objectUrl) => URL.revokeObjectURL(objectUrl) : null);
    const origin = page || {};

    const originalHTML = element.innerHTML;
    const originalPointerEvents = element.style.pointerEvents;

    const render = (state, text) => {
        if (marker === 'attribute') {
            element.dataset.paperishere = state === 'restored' ? '' : state;
            if (state === 'failed') element.style.outline = '2px solid #b3261e';
            else if (state === 'saved') element.style.outline = '2px solid #1f6f3f';
            else if (state === 'saving') element.style.outline = '2px solid #7851A9';
            else element.style.outline = '';
        } else if (text !== undefined) {
            element.innerHTML = text;
        }
        if (typeof onStatus === 'function') onStatus(state, text);
    };

    const restore = (delay) => {
        setTimeout(() => {
            if (marker === 'attribute') {
                element.dataset.paperishere = '';
                element.style.outline = '';
            } else {
                element.innerHTML = originalHTML;
            }
            element.style.pointerEvents = originalPointerEvents;
            if (typeof onStatus === 'function') onStatus('restored', '');
        }, delay);
    };

    const fail = (reason) => {
        const text = saveLabelFor('failed', reason);
        render('failed', text);
        element.style.pointerEvents = 'none';
        try {
            chrome.runtime.sendMessage({ action: 'logError', type: logType || 'UI_DOWNLOAD_FAIL', message: 'Direct Save failed', details: { url: url, reason: reason } });
        } catch (e) {}
        restore(SAVE_FAIL_RESTORE_MS);
        return { success: false, reason: reason };
    };

    const succeed = (filename) => {
        render('saved', `Saved · ${baseName(filename)}`);
        element.style.pointerEvents = 'none';
        restore(SAVE_RESTORE_MS);
        return { success: true, filename: filename };
    };

    render('saving', saveLabelFor('saving'));

    const payload = { doi: origin.doi || null, isbn: origin.isbn || null, text: origin.text || null, title: origin.title || null };

    // Restricted Access is returned as a reason before any byte is fetched.
    if (origin.restricted) return Promise.resolve(fail('RESTRICTED'));

    // The page's own context: same cookies, same Referer, same redirect chain.
    if (!doFetch || !createObjectURL) {
        return sendToRuntime(Object.assign({ action: 'triggerDirectDownload', url: url }, payload))
            .then((reply) => reply && reply.success ? succeed(reply.filename) : fail(reply && reply.reason));
    }

    return resolvePdf({
        fetch: doFetch,
        location: runtimeLocation,
        url: url,
        maxBytes: environment.maxBytes,
        attempted: environment.attempted
    }).then(async (resolved) => {
        if (!resolved.ok) {
            // Cross-origin (an open-access location) goes to the worker, which can reach it.
            if (resolved.reason === 'CROSS_ORIGIN') {
                const reply = await sendToRuntime(Object.assign({ action: 'triggerDirectDownload', url: url }, payload));
                return reply && reply.success ? succeed(reply.filename) : fail(reply && reply.reason);
            }
            return fail(resolved.reason);
        }

        const blobUrl = createObjectURL(resolved.blob);
        // The pending name is registered before the click, so the item arrives already named.
        const reply = await sendToRuntime(Object.assign({ action: 'prepareDirectSave', url: blobUrl }, payload));
        if (!reply || !reply.success) {
            if (revokeObjectURL) revokeObjectURL(blobUrl);
            return fail((reply && reply.reason) || 'CHROME_BLOCKED');
        }

        if (doc && doc.body) {
            const anchor = doc.createElement('a');
            anchor.href = blobUrl;
            anchor.download = baseName(reply.filename);
            doc.body.appendChild(anchor);
            anchor.click();
            if (anchor.remove) anchor.remove();
        }

        if (revokeObjectURL) setTimeout(() => revokeObjectURL(blobUrl), SAVE_FORGET_MS);
        return succeed(reply.filename);
    });
}
