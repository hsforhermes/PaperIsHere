// options.js — the options page: the four library domains, the Gemini key and the report.
// Writes only the fields the user actually changed, so saving one setting can never promote
// every domain to a user override; each Unverified field offers its own seed.

document.addEventListener('DOMContentLoaded', () => {
    const services = ['sciHub', 'libgen', 'annas', 'zLibrary'];

    const els = {
        apiKey: document.getElementById('apiKey'),
        apiKeyError: document.getElementById('apiKeyError'),
        status: document.getElementById('status'),
        saveBtn: document.getElementById('saveBtn'),
        reportBtn: document.getElementById('reportBtn')
    };

    const fields = {};
    for (const service of services) {
        fields[service] = {
            input: document.getElementById(`${service}Domain`),
            error: document.getElementById(`${service}Error`),
            state: document.getElementById(`${service}State`),
            seed: document.getElementById(`${service}UseSeed`)
        };
    }

    let savedDomains = {};
    let savedKey = '';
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

    function showState(service, entry) {
        const field = fields[service];
        if (!field) return;

        if (service === 'zLibrary') {
            field.state.textContent = 'Cannot be checked automatically';
            field.state.classList.remove('danger');
            field.seed.hidden = true;
            return;
        }

        if (entry && entry.validated === false) {
            field.state.textContent = 'Not verified — this address did not answer';
            field.state.classList.add('danger');
            if (entry.suggestion) {
                field.seed.hidden = false;
                field.seed.textContent = `Use ${entry.suggestion.replace(/^https?:\/\//, '')}`;
                field.seed.dataset.value = entry.suggestion;
            } else {
                field.seed.hidden = true;
            }
            return;
        }

        field.state.textContent = '';
        field.state.classList.remove('danger');
        field.seed.hidden = true;
    }

    async function load() {
        const stored = await get(['libraryDomains']);
        const session = await getSession(['geminiApiKey']);
        savedDomains = stored.libraryDomains || {};
        savedKey = (session && session.geminiApiKey) || '';
        els.apiKey.value = savedKey;

        for (const service of services) {
            const entry = savedDomains[service] || null;
            const field = fields[service];
            field.input.value = entry && entry.value ? entry.value : '';
            showState(service, entry);
        }
        updateSaveEnabled();
    }

    function dirtyFields() {
        const dirty = { domains: {}, apiKey: false };
        for (const service of services) {
            const entry = savedDomains[service];
            const current = entry && entry.value ? entry.value : '';
            if (fields[service].input.value.trim() !== current) dirty.domains[service] = fields[service].input.value;
        }
        if (els.apiKey.value.trim() !== savedKey) dirty.apiKey = true;
        return dirty;
    }

    function updateSaveEnabled() {
        const dirty = dirtyFields();
        els.saveBtn.disabled = Object.keys(dirty.domains).length === 0 && !dirty.apiKey;
    }

    for (const service of services) {
        fields[service].input.addEventListener('input', updateSaveEnabled);
        fields[service].seed.addEventListener('click', () => {
            fields[service].input.value = fields[service].seed.dataset.value || '';
            updateSaveEnabled();
        });
    }
    els.apiKey.addEventListener('input', updateSaveEnabled);

    els.saveBtn.addEventListener('click', async () => {
        const dirty = dirtyFields();
        if (Object.keys(dirty.domains).length === 0 && !dirty.apiKey) return;

        let hasError = false;
        for (const service of services) {
            fields[service].error.textContent = '';
        }
        els.apiKeyError.textContent = '';

        const nextDomains = Object.assign({}, savedDomains);
        for (const service of Object.keys(dirty.domains)) {
            const origin = normaliseMirror(dirty.domains[service]);
            if (!origin) {
                fields[service].error.textContent = 'Enter a full address, like https://example.org';
                hasError = true;
                continue;
            }
            const previous = savedDomains[service] || {};
            nextDomains[service] = { value: origin, source: 'user', checkedAt: null, validated: null };
            if (previous.value === origin && previous.source === 'user') {
                nextDomains[service] = { value: origin, source: 'user', checkedAt: null, validated: previous.validated === undefined ? null : previous.validated };
            }
        }

        if (dirty.apiKey) {
            const key = els.apiKey.value.trim();
            if (!key) {
                els.apiKeyError.textContent = 'Enter a key, or leave the field as it was';
                hasError = true;
            }
        }

        if (hasError) {
            announce('Not saved — fix the highlighted field', true);
            return;
        }

        const write = { settingsVersion: SETTINGS_VERSION };
        if (Object.keys(dirty.domains).length) write.libraryDomains = nextDomains;

        if (dirty.apiKey) {
            const key = els.apiKey.value.trim();
            const stored = await new Promise((resolve) => {
                try {
                    if (!chrome.storage.session) return resolve(false);
                    chrome.storage.session.set({ geminiApiKey: key }, () => resolve(!chrome.runtime.lastError));
                } catch (e) { resolve(false); }
            });
            if (!stored) {
                announce('Not saved — session storage is unavailable, so the key cannot be kept', true);
                return;
            }
            savedKey = key;
        }

        await new Promise((resolve) => chrome.storage.local.set(write, () => resolve()));
        savedDomains = nextDomains;

        for (const service of services) showState(service, savedDomains[service] || null);
        updateSaveEnabled();
        announce(`Saved · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    });

    els.reportBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'getLogsForReport' }, (response) => {
            const logs = (response && response.logs) || 'No recent errors logged.';
            const issueBody = `### Bug / Issue Report\n\n**Describe the issue:**\n[What went wrong, and on which page]\n\n---\n\n### System logs (auto-generated, sanitised)\n\`\`\`text\n${logs}\n\`\`\`\n`;
            const url = `https://github.com/hsforhermes/PaperIsHere/issues/new?title=${encodeURIComponent('Bug report: user submission')}&body=${encodeURIComponent(issueBody)}`;
            window.open(url, '_blank', 'noopener');
        });
    });

    load();
});
