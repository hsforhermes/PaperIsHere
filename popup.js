// popup.js — the popup surface: "This site", the save settings, AI naming and one footer.
// Commits on change where a choice cannot be invalid (the naming format, the site override),
// on Save where the value can (the folder, the key, the AI checkbox). No silent default.

document.addEventListener('DOMContentLoaded', () => {
    const els = {
        siteHost: document.getElementById('siteHost'),
        siteSelect: document.getElementById('siteSelect'),
        siteState: document.getElementById('siteState'),
        saveFolder: document.getElementById('saveFolder'),
        namingStyle: document.getElementById('namingStyle'),
        geminiOptIn: document.getElementById('geminiOptIn'),
        apiKey: document.getElementById('apiKey'),
        folderError: document.getElementById('folderError'),
        keyError: document.getElementById('keyError'),
        status: document.getElementById('status'),
        saveBtn: document.getElementById('saveBtn'),
        allSettings: document.getElementById('allSettings')
    };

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

    async function loadSite() {
        const tab = await activeTab();
        if (!tab || !tab.url) {
            els.siteHost.textContent = '—';
            els.siteSelect.disabled = true;
            els.siteState.textContent = 'Not offered here: this page cannot be read';
            els.siteState.classList.add('danger');
            return;
        }

        let url = null;
        try { url = new URL(tab.url); } catch (e) { url = null; }

        const floor = url ? floorReason({ href: tab.url, hostname: url.hostname }) : 'Not offered here: this page is outside the extension';
        activeHost = url ? normaliseHost(url.hostname) : '';
        els.siteHost.textContent = activeHost || '—';

        if (floor) {
            els.siteSelect.disabled = true;
            els.siteSelect.value = '';
            els.siteState.textContent = floor;
            els.siteState.classList.add('danger');
            return;
        }

        const stored = await get(['siteOverrides']);
        const overrides = stored.siteOverrides || {};
        const value = overrides[activeHost] === 'on' || overrides[activeHost] === 'off' ? overrides[activeHost] : '';
        els.siteSelect.disabled = false;
        els.siteSelect.value = value;
        els.siteState.classList.remove('danger');
        els.siteState.textContent = value === 'on' ? 'Forced on' : value === 'off' ? 'Forced off' : 'Automatic';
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
        els.namingStyle.value = saved.namingStyle;
        els.geminiOptIn.checked = saved.geminiOptIn;
        els.apiKey.value = saved.geminiApiKey;
        els.apiKey.disabled = !saved.geminiOptIn;

        await loadSite();
        updateSaveEnabled();
    }

    els.geminiOptIn.addEventListener('change', () => {
        els.apiKey.disabled = !els.geminiOptIn.checked;
        updateSaveEnabled();
    });

    els.saveFolder.addEventListener('input', updateSaveEnabled);
    els.apiKey.addEventListener('input', updateSaveEnabled);

    // A select commits the moment it is chosen: one choice cannot be invalid.
    els.namingStyle.addEventListener('change', async () => {
        saved.namingStyle = els.namingStyle.value;
        await set({ namingStyle: saved.namingStyle, settingsVersion: SETTINGS_VERSION });
        announce(`Saved · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    });

    els.siteSelect.addEventListener('change', async () => {
        if (!activeHost) return;
        const value = els.siteSelect.value;
        chrome.runtime.sendMessage({ action: 'setSiteOverride', hostname: activeHost, value: value }, (reply) => {
            if (chrome.runtime.lastError || !reply || !reply.success) {
                announce('Not saved — the site override was refused', true);
                return;
            }
            els.siteState.textContent = value === 'on' ? 'Forced on' : value === 'off' ? 'Forced off' : 'Automatic';
            announce(`Saved · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        });
    });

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
        announce(`Saved · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    });

    els.allSettings.addEventListener('click', (event) => {
        if (!chrome.runtime.openOptionsPage) return;
        event.preventDefault();
        chrome.runtime.openOptionsPage();
    });

    load();
});
