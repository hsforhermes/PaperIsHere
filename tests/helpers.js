// tests/helpers.js — the two adapters the suites share: a fake browser for background.js
// and a fake page/element set for the content-script models. Not a test file itself.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function root(...parts) {
    return path.join(__dirname, '..', ...parts);
}

function storageArea(store) {
    return {
        get: (keys, cb) => {
            const out = {};
            for (const key of [].concat(keys)) out[key] = store[key];
            if (typeof cb === 'function') { setTimeout(() => cb(out), 0); return; }
            return Promise.resolve(out);
        },
        set: (obj, cb) => {
            Object.assign(store, obj);
            if (typeof cb === 'function') { setTimeout(() => cb(), 0); return; }
            return Promise.resolve();
        },
        remove: (keys, cb) => {
            for (const key of [].concat(keys)) delete store[key];
            if (typeof cb === 'function') { setTimeout(() => cb(), 0); return; }
            return Promise.resolve();
        }
    };
}

function loadBackground({ fetchImpl, localSeed = {}, sessionSeed = {}, tabs = [{ id: 1, active: true, url: 'https://example.org/' }] } = {}) {
    const localStore = Object.assign({}, localSeed);
    const sessionStore = Object.assign({}, sessionSeed);
    const listeners = { message: null, filename: null, activated: [], updated: [], installed: [] };
    const badges = {};
    const downloads = [];
    const cancelled = [];
    const fetches = [];
    let lastFetchRequest = null;

    const sandbox = {
        console,
        setTimeout,
        clearTimeout,
        URL,
        AbortController,
        Blob,
        Date,
        fetch: async (url, opts) => {
            fetches.push(String(url));
            lastFetchRequest = { url: String(url), opts };
            if (fetchImpl) return fetchImpl(String(url), opts);
            throw new Error('fetch not stubbed: ' + url);
        },
        chrome: {
            storage: {
                local: storageArea(localStore),
                session: storageArea(sessionStore),
                onChanged: { addListener: (fn) => listeners.storageChanged = fn }
            },
            runtime: {
                lastError: null,
                onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
                onMessage: { addListener: (fn) => { listeners.message = fn; } }
            },
            downloads: {
                onDeterminingFilename: { addListener: (fn) => { listeners.filename = fn; } },
                download: (options, cb) => {
                    downloads.push(options);
                    if (typeof cb === 'function') setTimeout(() => cb(downloads.length), 0);
                },
                cancel: (id) => cancelled.push(id)
            },
            tabs: {
                query: (query, cb) => cb(tabs),
                get: (id, cb) => cb(tabs.find((tab) => tab.id === id) || tabs[0]),
                onActivated: { addListener: (fn) => listeners.activated.push(fn) },
                onUpdated: { addListener: (fn) => listeners.updated.push(fn) }
            },
            action: {
                setBadgeText: ({ tabId, text }) => { badges[tabId] = text; },
                setBadgeBackgroundColor: () => {}
            }
        }
    };

    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(root('background.js'), 'utf8'), sandbox, { filename: 'background.js' });

    return {
        run: (expression) => vm.runInContext(expression, sandbox),
        evaluate: (expression) => vm.runInContext(expression, sandbox),
        listeners,
        stores: { localStore, sessionStore },
        badges,
        downloads,
        cancelled,
        fetches,
        lastFetchRequest: () => lastFetchRequest,
        send: (message, sender = { tab: { id: 1, url: 'https://publisher.org/a' } }) => new Promise((resolve) => {
            const handled = listeners.message(message, sender, resolve);
            if (handled !== true) setTimeout(() => resolve(undefined), 10);
        }),
        suggestFor: (item) => new Promise((resolve) => {
            let answered = false;
            const suggest = (value) => { answered = true; resolve(value); };
            listeners.filename(item, suggest);
            setTimeout(() => { if (!answered) resolve(null); }, 400);
        })
    };
}

function loadPageScope() {
    const sandbox = { URL, URLSearchParams, console };
    vm.createContext(sandbox);
    for (const file of ['page.js', 'save.js', 'actions.js']) {
        vm.runInContext(fs.readFileSync(root(file), 'utf8'), sandbox, { filename: file });
    }
    return sandbox;
}

module.exports = { loadBackground, loadPageScope, storageArea, root };
