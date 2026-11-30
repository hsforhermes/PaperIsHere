// popup.js — the popup surface: "This site", the save settings, AI naming and one footer.
// Commits on change where a choice cannot be invalid (the naming format, the site override),
// on Save where the value can (the folder, the key, the AI checkbox). No silent default.

document.addEventListener('DOMContentLoaded', () => {
    const els = {
        siteHost: document.getElementById('siteHost'),
        sitePill: document.getElementById('sitePill'),
        siteDot: document.getElementById('siteDot'),
        siteSeg: document.getElementById('siteSeg'),
        siteAuto: document.getElementById('siteAuto'),
        siteOn: document.getElementById('siteOn'),
        siteOff: document.getElementById('siteOff'),
        siteState: document.getElementById('siteState'),
        saveFolder: document.getElementById('saveFolder'),
        namingSample: document.getElementById('namingSample'),
        geminiOptIn: document.getElementById('geminiOptIn'),
        aiState: document.getElementById('aiState'),
        apiKey: document.getElementById('apiKey'),
        folderError: document.getElementById('folderError'),
        keyError: document.getElementById('keyError'),
        status: document.getElementById('status'),
        saveBtn: document.getElementById('saveBtn'),
        allSettings: document.getElementById('allSettings')
    };

    const SEGMENTS = [els.siteAuto, els.siteOn, els.siteOff];
    const STYLE_BUTTONS = Array.from(document.querySelectorAll('.chip'));

    let saved = { saveFolder: 'Renamed Papers', namingStyle: 'kebab', geminiOptIn: false, geminiApiKey: '' };
    let activeHost = '';
    let statusTimer = null;

    function get(keys) {
        return new Promise((resolve) => {
            chrome.storage.local.get(keys, (res) => resolve(res || {}));
        });
    }

    function getSession(keys) {
        return new Promise((resolve) => {
            try {
                if (!chrome.storage.session) return resolve(null);
                chrome.storage.session.get(keys, (res) => resolve(res || {}));
            } catch (e) { resolve(null); }
        });
    }

    function set(obj) {
        return new Promise((resolve) => {
            chrome.storage.local.set(obj, () => resolve());
        });
    }

    function stamp() {
        return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function announce(text, failed) {
        els.status.textContent = text;
        els.status.className = `status ${failed ? 'failed' : 'saved'}`;
        if (statusTimer) clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
            statusTimer = null;
            els.status.textContent = '';
            els.status.className = 'status';
        }, 3000);
    }

    function dirtyFields() {
        const dirty = {};
        if (els.saveFolder.value.trim() !== saved.saveFolder) dirty.saveFolder = els.saveFolder.value;
        if (els.geminiOptIn.checked !== saved.geminiOptIn) dirty.geminiOptIn = els.geminiOptIn.checked;
        if (els.apiKey.value.trim() !== saved.geminiApiKey) dirty.geminiApiKey = els.apiKey.value;
        return dirty;
    }

    function updateSaveEnabled() {
        els.saveBtn.disabled = Object.keys(dirtyFields()).length === 0;
    }

    function activeTab() {
        return new Promise((resolve) => {
            try {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve((tabs && tabs[0]) || null));
            } catch (e) { resolve(null); }
        });
    }

    function siteWord(value) {
        return value === 'on' ? 'Forced on' : value === 'off' ? 'Forced off' : 'Automatic';
    }

    // The pill carries the state as a word; the dot is the second signal, never the only one.
    function paintSite(value) {
        for (const button of SEGMENTS) {
            button.setAttribute('aria-pressed', String((button.dataset.value || '') === (value || '')));
        }
        els.sitePill.textContent = siteWord(value);
        els.siteDot.className = value === 'off' ? 'dot' : 'dot ok';
        els.siteState.textContent = '';
        els.siteState.classList.remove('danger');
    }

    // The floor: no control here can lift it, so the segments go and the reason takes their place.
    function paintFloor(reason) {
        els.siteSeg.hidden = true;
        els.sitePill.textContent = 'Not offered';
        els.siteDot.className = 'dot err';
        els.siteState.textContent = reason;
        els.siteState.classList.add('danger');
    }

    async function loadSite() {
        const tab = await activeTab();
        if (!tab || !tab.url) {
            els.siteHost.textContent = '—';
            paintFloor('Not offered here: this page cannot be read');
            return;
        }

        let url = null;
        try { url = new URL(tab.url); } catch (e) { url = null; }

        activeHost = url ? normaliseHost(url.hostname) : '';
        els.siteHost.textContent = activeHost || '—';

        const floor = url ? floorReason({ href: tab.url, hostname: url.hostname }) : 'Not offered here: this page is outside the extension';
        if (floor) {
            paintFloor(floor);
            return;
        }

        const stored = await get(['siteOverrides']);
        const overrides = stored.siteOverrides || {};
        const value = overrides[activeHost] === 'on' || overrides[activeHost] === 'off' ? overrides[activeHost] : '';

        els.siteSeg.hidden = false;
        for (const button of SEGMENTS) button.disabled = false;
        paintSite(value);
    }

    function paintStyle(style) {
        for (const button of STYLE_BUTTONS) {
            const active = button.dataset.style === style;
            button.setAttribute('aria-pressed', String(active));
            if (active) els.namingSample.textContent = button.dataset.sample;
        }
    }

    function paintAi(on) {
        els.aiState.textContent = on ? 'On' : 'Off';
        els.aiState.classList.toggle('off', !on);
        els.apiKey.disabled = !on;
    }

    async function load() {
        const stored = await get(['saveFolder', 'namingStyle', 'geminiOptIn']);
        const session = await getSession(['geminiApiKey']);

        saved = {
            saveFolder: stored.saveFolder || 'Renamed Papers',
            namingStyle: NAMING_STYLES.includes(stored.namingStyle) ? stored.namingStyle : 'kebab',
            geminiOptIn: stored.geminiOptIn === true,
            geminiApiKey: (session && session.geminiApiKey) || ''
        };

        els.saveFolder.value = saved.saveFolder;
        paintStyle(saved.namingStyle);
        els.geminiOptIn.checked = saved.geminiOptIn;
        paintAi(saved.geminiOptIn);
        els.apiKey.value = saved.geminiApiKey;

        await loadSite();
        updateSaveEnabled();
    }

    els.geminiOptIn.addEventListener('change', () => {
        paintAi(els.geminiOptIn.checked);
        updateSaveEnabled();
    });

    els.saveFolder.addEventListener('input', updateSaveEnabled);
    els.apiKey.addEventListener('input', updateSaveEnabled);

    // A choice commits the moment it is made: one format cannot be invalid.
    for (const button of STYLE_BUTTONS) {
        button.addEventListener('click', async () => {
            const style = button.dataset.style;
            if (!NAMING_STYLES.includes(style)) return;
            saved.namingStyle = style;
            paintStyle(style);
            await set({ namingStyle: style, settingsVersion: SETTINGS_VERSION });
            announce(`Saved · ${stamp()}`);
        });
    }

    for (const button of SEGMENTS) {
        button.addEventListener('click', () => {
            if (!activeHost) return;
            const value = button.dataset.value || '';
            chrome.runtime.sendMessage({ action: 'setSiteOverride', hostname: activeHost, value: value }, (reply) => {
                if (chrome.runtime.lastError || !reply || !reply.success) {
                    announce('Not saved — the site override was refused', true);
                    return;
                }
                paintSite(value);
                announce(`Saved · ${stamp()}`);
            });
        });
    }

    els.saveBtn.addEventListener('click', async () => {
        const dirty = dirtyFields();
        if (!Object.keys(dirty).length) return;

        const { values, errors } = validateSettings({
            saveFolder: els.saveFolder.value,
            namingStyle: saved.namingStyle,
            geminiOptIn: els.geminiOptIn.checked,
            geminiApiKey: els.apiKey.value
        });

        els.folderError.textContent = errors.saveFolder || '';
        els.keyError.textContent = errors.geminiApiKey || '';
        if (Object.keys(errors).length) {
            announce('Not saved — fix the highlighted field', true);
            return;
        }

        const localWrite = { settingsVersion: SETTINGS_VERSION };
        if (dirty.saveFolder !== undefined) localWrite.saveFolder = values.saveFolder;
        if (dirty.geminiOptIn !== undefined) localWrite.geminiOptIn = values.geminiOptIn;

        if (dirty.geminiApiKey !== undefined) {
            const stored = await new Promise((resolve) => {
                try {
                    if (!chrome.storage.session) return resolve(false);
                    const key = values.geminiApiKey || '';
                    const done = () => resolve(!chrome.runtime.lastError);
                    if (key) chrome.storage.session.set({ geminiApiKey: key }, done);
                    else chrome.storage.session.remove(['geminiApiKey'], done);
                } catch (e) { resolve(false); }
            });
            if (!stored) {
                announce('Not saved — session storage is unavailable, so the key cannot be kept', true);
                return;
            }
            saved.geminiApiKey = values.geminiApiKey || '';
        }

        await set(localWrite);
        if (localWrite.saveFolder !== undefined) saved.saveFolder = localWrite.saveFolder;
        if (localWrite.geminiOptIn !== undefined) saved.geminiOptIn = localWrite.geminiOptIn;

        els.folderError.textContent = '';
        els.keyError.textContent = '';
        updateSaveEnabled();
        announce(`Saved · ${stamp()}`);
    });

    els.allSettings.addEventListener('click', (event) => {
        if (!chrome.runtime.openOptionsPage) return;
        event.preventDefault();
        chrome.runtime.openOptionsPage();
    });

    load();
});
