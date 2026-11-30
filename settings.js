// settings.js — shape-only validation for the popup and the options page.
// Loaded by popup.html and options.html. No storage, no network: whether a domain answers
// is the runtime's job, never the surface's.
// Interface: normaliseMirror(text) → origin | null
//            validateSettings(raw) → { values, errors }
//            dirtySettings(saved, next) → the keys whose value really changed

const SETTINGS_VERSION = 3;

const NAMING_STYLES = ['kebab', 'pascal', 'date-kebab', 'model1', 'model2', 'model3'];

const UNSAFE_FOLDER_CHARS = /[/\\:*?"<>|]/g;

const LIBRARY_SERVICES = ['sciHub', 'libgen', 'annas', 'zLibrary'];

const SERVICE_LABELS = {
    sciHub: 'Sci-Hub',
    libgen: 'Libgen',
    annas: "Anna's Archive",
    zLibrary: 'Z-Library'
};

function normaliseMirror(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    let url;
    try {
        url = new URL(withScheme);
    } catch (e) {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname || !url.hostname.includes('.')) return null;
    return url.origin;
}

function cleanFolder(text) {
    return String(text == null ? '' : text).replace(UNSAFE_FOLDER_CHARS, '').trim();
}

function validateSettings(raw = {}) {
    const values = {};
    const errors = {};

    const folder = cleanFolder(raw.saveFolder);
    if (!folder) errors.saveFolder = 'Enter a folder name';
    else values.saveFolder = folder;

    values.namingStyle = NAMING_STYLES.includes(raw.namingStyle) ? raw.namingStyle : 'kebab';

    if (raw.fabEnabled !== undefined) values.fabEnabled = raw.fabEnabled !== false;
    if (raw.nexusBotUsername !== undefined) {
        const bot = String(raw.nexusBotUsername || '').replace('@', '').trim();
        values.nexusBotUsername = bot || 'sks7777777nexusbot';
    }

    for (const service of LIBRARY_SERVICES) {
        const field = `${service}Domain`;
        if (raw[field] === undefined) continue;
        const text = String(raw[field] == null ? '' : raw[field]).trim();
        if (!text) continue;
        const origin = normaliseMirror(text);
        if (!origin) errors[field] = 'Enter a full address, like https://example.org';
        else values[field] = origin;
    }

    values.geminiOptIn = raw.geminiOptIn === true;
    const key = String(raw.geminiApiKey == null ? '' : raw.geminiApiKey).trim();
    if (values.geminiOptIn && !key) errors.geminiApiKey = 'Paste a key to turn AI naming on';
    else if (key) values.geminiApiKey = key;

    return { values, errors };
}

function dirtySettings(saved = {}, next = {}) {
    const dirty = {};
    for (const key of Object.keys(next)) {
        if (saved[key] !== next[key]) dirty[key] = next[key];
    }
    return dirty;
}
