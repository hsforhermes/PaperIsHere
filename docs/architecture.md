# Architecture

> Behavioural map of the PaperIsHere extension: what each module does and how the
> pieces talk to each other. Amended for the v3 build (spec #13). Symbols, not line
> numbers, so it stays findable as code moves — grep the named function.
> No bug list and no priority list here: `git log` and `docs/adr/` are the record.

---

## 1. Project Overview

PaperIsHere is an editorial, typography-led **Chrome Extension (Manifest V3)** for
academic researchers. It:

- Reads a page into one metadata record (DOI, ISBN, title, page text, publisher PDF URL,
  Restricted Access, viewer and book-page shapes, the Highwire citation quorum).
- Decides, from that record and the user's per-site override, whether it may read the
  page, write the record, show its surface, arm the PDF-link interceptor and what the
  toolbar badge says.
- Offers Direct Save only where the page itself can produce the bytes, and elsewhere
  names the site's own PDF button with the reason it cannot act.
- Builds Search Links to Scholar, Sci-Hub, the Nexus bot, Libgen, Anna's Archive and
  Z-Library, each from a stored library domain that is seeded, validated and overridable.
- Renames downloads deterministically — year, author, document type, folder — with an
  optional Gemini keyword block, and keeps the degraded name inside the save folder when
  a name cannot be built.

## 2. Current Version

- **Version:** 2.5.0 (`manifest.json`, `package.json`). The release's version number is
  the release's decision; this document tracks the code that is here.
- **Manifest:** V3, `options_ui` opening in a tab.
- **Assets:** `icon16.png` / `icon48.png` / `icon128.png`; `icon.png` is a leftover
  full-size copy, not referenced by the manifest.

## 3. Project Goal

Remove friction from the academic PDF workflow: save and name what the page can give
without a paywall, name the site's own PDF button where it cannot, and keep one rule per
third-party source. The name is reproducible: the same record and style give the same
filename whether or not a model answered.

## 4. Important Legal/Behavioral Boundaries

- The extension does **NOT** bypass, crack, or circumvent paywalls or DRM. Restricted
  Access is **detection and suppression**: it kills the Direct Save row, returns
  `Paywalled — no direct PDF` before any byte is fetched, and disarms the interceptor.
- Direct Save fetches the resolved PDF URL **in the page's own context**, same-origin,
  with the cookies the browser already holds: the request the site's own button makes.
  No header is forged and no login is automated.
- The extension hosts/distributes no content. Third-party libraries are Search Links
  built from a stored domain; Z-Library is linked, never scraped or automated.
- Users are responsible for ensuring they have the legal right to download any material.

## 5. Complete File and Folder Structure

```text
PaperIsHere/
├── manifest.json        # MV3: permissions, service worker, content scripts, options page
├── background.js        # Service worker: naming, library domains, download engine, badge, logging
├── page.js              # Content-script page reading + decide(): the activation contract
├── save.js              # Content-script Direct Save + resolvePdf() + saveLabelFor()
├── actions.js           # Content-script row model: buildActions() and the search-URL builders
├── content.js           # Content script: one tab, one popover, one interceptor
├── settings.js          # Shape-only validation shared by the popup and the options page
├── popup.html/.js       # Popup: "This site", save settings, AI naming, footer
├── options.html/.js     # Options page: library domains, Gemini key, report issue
├── ui.css               # The one light theme shared by both surfaces
├── icon16/48/128.png    # Sized icons declared in the manifest
├── icon.png             # Unreferenced full-size copy
├── README.md, GLOSSARY.md, LICENSE.txt
├── docs/architecture.md # This document
├── docs/adr/            # Decision records 0001–0012
├── docs/agents/         # Issue-tracker, triage-label and domain-doc conventions
├── scripts/check.js     # The check gate: syntax, the link guard and four grep-level guards
└── tests/               # node --test suites; helpers.js is the shared fake browser
```

`npm test` runs `node --test tests/*.test.js`; `npm run check` runs
`node scripts/check.js`. The tested seams are the pure models — `readPage`, `decide`,
`buildActions`, `directSave`, `resolvePdf`, `saveLabelFor`, `validateSettings`,
`normaliseMirror`, `resolveLibraryDomain`, `generateFinalFilename` — each driven with one
fake. `content.js` and the two settings surfaces keep the DOM and are not tested directly.

## 6. Architecture

Four layers plus shared storage:

```
┌───────────────────────┐  chrome.runtime.sendMessage  ┌──────────────────────────┐
│ page.js ▸ save.js     │ ───────────────────────────► │ background.js            │
│ actions.js ▸ content  │ ◄─────────────────────────── │ (service worker)         │
│ (every page)          │   sendResponse (async)       │ name + download + badge  │
└───────────────────────┘                              └───────────┬──────────────┘
                                                                   │ reads/writes
┌───────────────────────┐  chrome.storage.local                    ▼
│ popup / options       │ ─────────────────────► shared config (domains, overrides)
└───────────────────────┘
```

- `manifest.json` registers `page.js`, `save.js`, `actions.js`, `content.js` (in that
  order, one shared scope) on `<all_urls>` and `background.js` as the service worker.
- Configuration lives in `chrome.storage.local`; runtime state (metadata index, name
  registrations) in `chrome.storage.session`; the Gemini key in session storage only.
- The only channel between page and worker is `chrome.runtime.sendMessage`, with the
  `sendResponse` + `return true` async pattern.

## 7. Component Responsibilities

| File | Responsibilities |
|---|---|
| `manifest.json` | Identity, permissions (`downloads`, `storage`, `activeTab`), `<all_urls>` hosts, popup action, `options_ui`, service worker, content-script injection |
| `page.js` | `readPage` (DOI/ISBN/title/text/PDF URL/Restricted Access/flags/citation quorum/book shape) and `decide(page, override)` — the whole activation contract |
| `save.js` | `resolvePdf` (same-origin fetch, status and content-type triage, size cap, one attempt per URL), `directSave` (Saving… → Saved/Failed → restore, blob path and worker path), `saveLabelFor` |
| `actions.js` | `buildActions(page, settings, domains)` — the ordered row array, no DOM; `buildLibgenSearchUrl`, `buildSearchPathUrl`, domain state |
| `content.js` | The 44×44 tile and the 340px bento panel, focus and keyboard behaviour, the capture-phase interceptor, the generation model, the `role="status"` strip |
| `settings.js` | `validateSettings`, `normaliseMirror`, `dirtySettings` — shape only, no network, no default substitution |
| `background.js` | Naming pipeline (Crossref, Open Library, libgen text, optional Gemini keyword block), library domains (seeds, migration, validation, 24h refresh), the download engine (`prepareDirectSave`, `triggerDirectDownload`, `onDeterminingFilename`), the badge, the ring-buffer log |
| `popup.html/.js` | "This site" as three pressed segments (commits on change), the six naming formats as chips over one live sample (commit on change), save folder, AI naming switch, Save for the text fields, reserved status line, All settings link |
| `options.html/.js` | Four library domains with per-field state and a `Use <seed>` button, the Gemini key, the in-page button switch, report issue; writes only dirty fields |

## 8. Message Passing / Communication Contract

| Action | Sender | Payload | Response |
|---|---|---|---|
| `logError` | content | `{type, message, details}` | none (fire-and-forget) |
| `getLogsForReport` | options | – | `{logs}` joined ring buffer |
| `storeMetadata` | content | `{doi,isbn,text,title}` | none; indexes the tab and the page URL, Memory Shield, persists |
| `checkUnpaywall` | content | `{doi}` | `{url\|null, checked:true}` |
| `getLibraryDomains` | content, options | `{probe?: false}` | `{domains}` — probes at most once per 24h per service unless `probe:false` |
| `setSiteOverride` | popup | `{hostname, value: "on"\|"off"\|""}` | `{success, siteOverrides}` |
| `prepareDirectSave` | content | `{url (blob URL), doi, isbn, text, title}` | `{success, filename}` — the name is registered before the anchor click |
| `triggerDirectDownload` | content | `{url, doi, isbn, text, title}` | `{success, filename}` or `{success:false, reason}` |

Async handlers return `true`; `logError` and `storeMetadata` return `false`.

## 9. Runtime Execution Flow

1. **Install** → `onInstalled` writes the seed domains when `libraryDomains` is absent,
   forces one refresh and repaints the badges.
2. **Page load** → `initializeExtension()`:
   - scoped `/doi/epub/` → `/doi/epdf/` redirect (SAGE hosts only);
   - settings read (FAB switch, `siteOverrides`, Nexus bot);
   - `readPage({document, location})` → one record;
   - `decide(page, override)` → `{read, store, surface, rows, intercept, badge, control}`;
   - `store` → one `storeMetadata` message; `intercept` → arm or disarm the capture-phase
     listener; `surface` → `renderSurface()`.
3. `renderSurface()`: one generation, storage and the open-access check resolved inside an
   800 ms bound, **one render** from the resolved `buildActions` array. A stale generation
   is dropped, never appended.
4. `MutationObserver` sees an SPA URL change → close the popover, bump the generation,
   re-initialise after 800 ms.
5. Bounded metadata retries (three, 1s apart) replace the single 1s retry.
6. **PDF link clicked** where the interceptor is armed → `preventDefault`, then
   `directSave` with `marker: 'attribute'`: the link is marked, never rewritten, and the
   words go to the `role="status"` line beside the tab.
7. `directSave` → `resolvePdf` (same-origin) → `prepareDirectSave` → blob URL registered →
   anchor click → `onDeterminingFilename` finds the registered name by blob URL.
8. Cross-origin (an Unpaywall open-access location) → `triggerDirectDownload`, and the
   worker passes `filename` to `chrome.downloads.download`.
9. **Passive downloads** hit `onDeterminingFilename` directly: HTML Shield → registered
   name → `item.referrer` against the URL-keyed index → `byExtensionId` → the active tab
   as a logged last resort → the same `generateFinalFilename`.

## 10. Metadata Extraction

All in `page.js`, behind `readPage`: the record is the only thing any other module sees.

- **DOI** (`extractDoi`): meta tags (`citation_doi`, `prism.doi`, `dc.identifier`) →
  JSTOR `stable/{id}` ⇒ `10.2307/{id}` → URL regex (context-gated: `/doi/`, `/article/`,
  `abs`, Sci-Hub) → Scholar `q` param / search box → body-text scan over 10 000 chars.
  A body-text DOI is **not** activation: the metadata gate decides that (see §11).
- **ISBN** (`extractIsbn`): meta tags → URL ISBN-13 → body-text ISBN-10/13 → libgen body
  scan. Validated to 10/13 digits plus X.
- **Title** (`extractTitle`): `citation_title` / `DC.Title` / `prism.title` / `og:title`
  → first `<h1>` (>5 chars) → `document.title` split on `|` then `-`.
- **Page text** (`extractPageText`): Scholar `.gs_ri` aggregation, else `body.innerText`
  capped at 3 000 chars.
- **Publisher PDF URL** (`extractNativePdfUrl`): `citation_pdf_url` → ResearchGate /
  Academia.edu selectors → generic link scan (shadow-library links excluded); SAGE viewer
  pages synthesise an `epdf` URL from the DOI. Query strings stripped, `epub` → `epdf`,
  `/doi/reader/` → `/doi/pdf/` (`sanitizePublisherUrl`).
- **Citation quorum** (`countCitationSignals`): how many of ten Highwire `citation_*`
  meta names the page carries.
- **Book shape** (`isBookDownloadPage`): a Libgen `ads.php` / `get.php` page.
- **Restricted Access** (`isRestrictedAccess`): signal-only, as in §12.

## 11. Activation

`decide(page, override)` returns `{read, store, surface, rows, intercept, badge, control}`.

- **Floor first**: an AI-chat host or a non-http(s) page is never read, never surfaced and
  never intercepted; the control is disabled with the reason in words.
- **Override**: `'off'` disarms the interceptor and shows `OFF`; `'on'` reads the page,
  writes the record, shows the surface and arms the interceptor **unless** Restricted
  Access is present. Automatic shows nothing in the badge.
- **The metadata gate**: `citations >= CITATION_QUORUM` (2) on any domain.
- **The display gate**: the metadata gate, or the allowlist-with-an-academic-path booster,
  or a viewer page, or a book page, or a Sci-Hub page. URL shape alone never activates.
- **`store`** is written only on a DOI or an ISBN, so the Memory Shield cannot be handed
  the wrong paper.

## 12. Paywall Detection

`isRestrictedAccess()` is signal-only — page evidence, never the publisher's identity:

- Restricted signals: "Get access to the full version", "Purchase Instant Access",
  "Institutional Login", "Log in to Wiley Online Library"; selectors `.login-options`,
  `.paywall-article`, `.access-options`, `#paywall-banner`, `.article-paywall`;
  "Restricted access", "Purchase article"; lock icons / `[data-access-type="restricted"]`.
- Open-access signals short-circuit to unrestricted: `.access-icon.open`, `.open-access`,
  OA/free-alt images, `.doi-access.open`, `.oa-open`, OA text.

Restricted Access kills Direct Save and the interceptor; it does not kill the surface.

## 13. PDF Detection and Download Flow

**A. Direct Save** (`directSave` in `save.js`; the popover rows and the interceptor differ
only in the URL and how they show state):

- Restricted Access → the reason is returned before any fetch.
- Sci-Hub pages resolve their URL from `.download a`, `object[type="application/pdf"]` or
  an iframe; Libgen `ads.php`/`get.php` pages from the first GET/CLOUDFLARE/IPFS.IO/PINATA
  link.
- `resolvePdf`: same-origin only, `credentials: 'include'`, one attempt per URL,
  `status` and `content-type` triaged **before** a byte is saved; `application/pdf`
  becomes a blob re-wrapped with that type; `text/html`, a 4xx/5xx or any other type
  becomes a reason. The transfer is capped (60 MB) and the site's own button is the
  fallback above the cap.
- The blob URL is registered with `prepareDirectSave` (awaited), then a page anchor with
  `download` is clicked. `onDeterminingFilename` matches the blob URL and suggests the
  folder-prefixed name with `conflictAction: 'uniquify'`.
- The worker path (`triggerDirectDownload`) passes `filename` in `DownloadOptions` — the
  documented call when the target name is already known — and replies
  `{success:false, reason}` when Chrome refuses. There is no general blob fallback.

**B. Passive Rename**: `onDeterminingFilename` attributes by `item.referrer` against the
URL-keyed metadata index, then `byExtensionId`, then `chrome.tabs.query({active:true})`
as a **logged** last resort (`ATTRIBUTION_FALLBACK`). A `.pdf` extension alone qualifies.
A failed rename leaves the degraded name **inside the save folder**.

**HTML Shield**: an HTML response is cancelled (Scholar and Libgen URLs excepted) and the
reason is logged; a cancel is never the silent answer.

## 14. Filename Generation and the Six Styles

Pipeline (`generateFinalFilename` — one request `{doi, text, title, originalFilename, isbn}`
in, one `folder/name.ext` out; owns the folder, the style, the 4 s wall and the floor):

1. Extension from the original filename (`.php`/`.html` rejected; default `pdf`).
2. A libgen record in the page text (`@book` or `Publisher:`) → `parseLibgenText` →
   deterministic name, field order and initials handled, **no lookup**.
3. DOI → Crossref (`getCrossref`) → `{year, full_date, last_name, other_names, title, type}`.
4. ISBN → Open Library `isbn.json` plus the author record.
5. Otherwise the page's own title is the record — which has no naming signal, so the
   degraded name is kept and the reason is counted.
6. **A name needs a Naming signal**: a resolvable year or a family name.
7. The keyword block is deterministic, or the model's validated reply. Year, author,
   document type, extension and folder are always deterministic.
8. The result is capped at 120 characters by dropping keywords from the end; empty
   segments take their delimiter with them.

| Style ID | Shape | Keywords | Example |
|---|---|---|---|
| `kebab` (default) | `YYYY-A-kw_kw_kw` | 3–6, `_` | `2015-BelenzonS-social_context_ownership.pdf` |
| `pascal` | `YYYY-A-KwKwKw` | 3–6, fused | `2015-BelenzonS-SocialContextOwnership.pdf` |
| `date-kebab` | `YYYYMMDD-A-kw_kw_kw` | 3–6, `_` | `20150921-BelenzonS-social_context_ownership.pdf` |
| `model1` | `YYYY_A_kw-kw-kw` | 3–6, `-` | `2015_BelenzonS_social-context-ownership.pdf` |
| `model2` | `YYYYMMDD_kw-kw-kw_type` | 3–5, `-` + type token | `20150921_social-context-ownership_article.pdf` |
| `model3` | `YYYYMMDD_kw-kw-kw` | 3–5, `-` | `20150921_social-context-ownership.pdf` |

A missing year renders `0000`; the words `null`/`undefined` are never emitted. `model2`'s
type token is one word mapped from the record's Crossref `type` (article, chapter,
proceedings, book, report, thesis, preprint, dataset, review).

## 15. Gemini Integration

- Endpoint: `generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent`,
  POST `{contents:[{parts:[{text}]}]}`, key in the `x-goog-api-key` header. The model id is
  one constant, `GEMINI_MODEL`, asserted by a test.
- Opt-in gate: `geminiOptIn === true` exactly; undefined is off. Missing key →
  `gemini-no-key`. The key is read from `chrome.storage.session` only — there is no local
  read and no unconditional removal.
- The prompt asks for the **keyword block only**: 3–6 words in the style's own delimiter,
  one line, at most 80 characters, stop words dropped.
- The reply is validated per style before use (one line, the style's anchored shape, no
  path separator, no control character, no leading dot or `..`, no file extension, ≤ 80
  characters). A rejected reply falls to the deterministic keywords with no repair retry.
- Budget: 3 500 ms inside the 4 s naming wall. Page text is capped at 2 500 characters.
- A naming failure logs `{style, reason, count}` from a closed vocabulary of ten:
  `no-signal`, `crossref-miss`, `crossref-incomplete`, `gemini-off`, `gemini-no-key`,
  `gemini-http`, `gemini-rejected`, `gemini-timeout`, `naming-timeout`, `libgen-miss`.
  Never a DOI, title, URL or filename.

## 16. Crossref and Unpaywall

- `getCrossref(doi)`: GET `api.crossref.org/works/{doi}?mailto=researcher@example.com`,
  6 s timeout. Dates are `published-print` → `published-online` → `issued`, **never**
  `created` (a deposit date). Zero-padded `YYYYMMDD`; missing ⇒ `0000` / `00000101`.
  First author only; family (or organisation name) plus given initials; `type` is returned
  for the document-type token.
- `getOpenLibraryIsbn(isbn)`: GET `openlibrary.org/isbn/{isbn}.json`, then the first
  author record for the family name.
- Unpaywall: GET `api.unpaywall.org/v2/{doi}?email=…`, returning
  `best_oa_location.url_for_pdf` or `null`. The Unpaywall row exists only when a URL comes
  back, and its cross-origin URL goes through the worker.

## 17. Library Domains

`background.js` owns the model; `actions.js` consumes it; `options.html` edits it.

- **Seeds are code** (`SEED_DOMAINS`), ordered and never fetched for adoption. Sci-Hub:
  `sci-hub.st`, `sci-hub.ru`, `sci-hub.se`. Libgen: `libgen.li`, `libgen.la`, `libgen.bz`.
  Anna's Archive: `annas-archive.gl`, `.org`, `.pk`, `.gd`. Z-Library: `z-library.im`,
  `z-library.sk`, `1lib.sk`.
- **One storage object** `libraryDomains`: `sciHub`, `libgen`, `annas`, `zLibrary`, each
  `{value, source: "user"|"auto"|"seed", checkedAt}` plus the runtime's `validated`.
- **Migration keys off absence** (`migrateLibraryDomains`): a non-empty legacy
  `sciHubDomain` / `libgenDomain` / `annasDomain` becomes `source: "user"`; an empty one
  becomes the first seed; `zLibrary` starts at its first seed.
- **A user override outranks validation** (`resolveLibraryDomain`): it is never replaced,
  even when it fails; that case is `validated: false` plus a `suggestion` the user may
  accept in one click.
- **Validation is a content marker**, never a status code (`probeDomain` with
  `DOMAIN_MARKERS`): 4 s per candidate, at most two candidates, sequential.
- **Refresh is lazy**: at install, then at most once per 24 h per service, triggered when
  the popover opens. No timer, no background polling.
- **Z-Library is never probed** (`validated: null`) — a real host and a gated host answer
  alike.
- **Fail visibly**: no candidate validating leaves the row present, disabled, with its
  reason in words. Only a seed or the user's own override is ever linked.

## 18. The In-Page Surface

One shadow root, forced `direction: ltr`, sizes in px, no `!important`:

- A 44×44 tile inset 10px from the left edge's vertical centre, radius 16px, hairline plus
  one soft shadow; an accent pip while the page yields a record, and an accent border with
  a 3px halo while the panel is open.
- A 340px panel opening rightward 12px past the tile, clamped 16px from every viewport
  edge, holding a header (state pill, the 15px/600 serif title over two lines, one 11px
  mono record line), one wide accent tile for the first Save the page can honour, 76px
  square tiles for everything else, a dashed recess tile where a Save is unavailable with
  its reason in the meta slot, and the status strip across both columns.
- No collision scan, no computed-style sweep, no per-scroll frame. One measurement at
  open.
- Interaction: click/Enter/Space opens with focus on the first tile; Escape closes and
  returns focus to the tile; an outside `pointerdown` closes by subtree hit test;
  navigation, a generation change and a hidden tab close it; Tab from the last tile closes.
  There is no auto-close timer.
- State vocabulary: `Saving…`, `Saved · <filename>` for 3 s, `Failed — <reason>` for 8 s,
  and an unavailable tile carrying its reason while the panel is open. The host page is
  never rewritten: an intercepted link gets `data-paperishere` and a ring.
- The status strip is one `role="status"` element: it lives at the tile's corner while the
  panel is closed and is reparented into the panel's last row while it is open, so an
  outcome is never announced twice and never hidden behind the panel.
- Accessibility: the tile is a real `<button>` with `aria-expanded`, `aria-controls` and
  the label `PaperIsHere actions`; the panel is a non-modal `role="dialog"`, not
  `role="menu"`; every control is native; reduced motion removes the transitions.

## 19. Settings Surfaces

- **Popup** (424px, 8px gutter, sized to land under Chrome's 600px cap): "This site" (mono
  host plus three pressed segments committing on change; on a floor host the segments give
  way to the reason in words), the six naming formats as chips over one live mono sample
  (commits on change), Save folder, the AI naming switch with its verdict, the key field
  with the consent copy, and a footer with Save settings, a reserved `role="status"` line
  and an All settings link.
- **Options page**: a four-column board — masthead, service count, the in-page button
  switch, the four library domains each with its state and a `Use <seed>` button, the
  Gemini key with its hint, what is stored where, Report issue and About — over a footer
  bar that stays put while the board scrolls.
- **Validation is shape only** (`validateSettings`): a domain must parse and is normalised
  to its origin; the folder must be non-empty after stripping `/ \ : * ? " < > |`; the key
  must be non-empty when the checkbox is on. No silent default substitution: an invalid
  value blocks Save, keeps the user's text and prints a 12px danger line in a reserved
  12px slot.
- **Dirty-only writes**: the options page writes only the services the user changed, so
  saving an unrelated setting cannot promote every domain to a user override.

## 20. External Services and Integrations

| Service | Purpose | Auth | Status |
|---|---|---|---|
| api.crossref.org | DOI metadata for naming | polite `mailto=` | Working |
| openlibrary.org | ISBN → book record | none | Working |
| generativelanguage.googleapis.com (`gemini-3.8-flash`) | keyword block | user key (session storage) | Opt-in |
| api.unpaywall.org | open-access PDF location | `email=` | Working |
| Library domains (seeded) | Search Links to Sci-Hub, Libgen, Anna's Archive, Z-Library | none | Link-out only |
| t.me Nexus bot | document-request deep link | none | Link-out only |
| scholar.google.com | Search Links; DOI/text harvesting; PDF-result interception | none | Working |
| github.com/hsforhermes/PaperIsHere | issue composer with the sanitised log | none | Working |

Privacy: with AI naming on, the title and up to 2 500 characters of page text go to Google
Gemini. DOIs plus a hardcoded example email go to Crossref/Unpaywall; ISBNs to Open
Library.

## 21. Chrome APIs and Permissions

Declared: `downloads`, `storage`, `activeTab`; `host_permissions: <all_urls>`.

Used: `chrome.downloads` (`download`, `onDeterminingFilename`, `cancel`),
`chrome.storage.local` / `.session` / `onChanged`, `chrome.runtime` (messaging,
`lastError`, `onInstalled`, `openOptionsPage`), `chrome.tabs` (`query`, `get`,
`onActivated`, `onUpdated`), `chrome.action` (`setBadgeText`, `setBadgeBackgroundColor`).
`activeTab` earns its entry in the popup: the host is read after the click that grants it.

## 22. Persistent Storage Keys

`chrome.storage.local` (survives restarts):

| Key | Writer | Reader | Purpose |
|---|---|---|---|
| `saveFolder` | popup | background | Target subfolder (default `Renamed Papers`) |
| `namingStyle` | popup (on change) | background | `kebab,pascal,date-kebab,model1,model2,model3` |
| `fabEnabled` | (settings) | content | Global surface switch |
| `geminiOptIn` | popup | background | AI consent gate; `true` only |
| `nexusBotUsername` | (settings) | content | Telegram bot handle |
| `siteOverrides` | popup → background | content, background | `{hostname: "on"\|"off"}`; absent means Automatic |
| `libraryDomains` | background; options page | content, options | `{sciHub, libgen, annas, zLibrary}` → `{value, source, checkedAt, validated?}` |
| `settingsVersion` | popup, options | – | `3`, written on save |
| `systemLogs` | background | options report | Ring buffer, max 100, serialized writes |

`chrome.storage.session` (cleared when Chrome closes):

| Key | Writer | Reader | Purpose |
|---|---|---|---|
| `geminiApiKey` | popup, options | background | Gemini key; never written to local |
| `metadataByUrl` / `currentTabMetadata` / `globalLastKnownMetadata` / `activeDownloads` | background | background | MV3 survives-worker-restart state |

## 23. Runtime State and the Service Worker

In memory in `background.js`, mirrored to `chrome.storage.session` and rehydrated lazily:

- `metadataByUrl` — page URL → record, the index `item.referrer` is matched against.
- `currentTabMetadata` — per-tab record.
- `globalLastKnownMetadata` — the richest recent record; **Memory Shield** skips a same-paper
  update whose text is poor (<300 chars) while the stored text is rich (≥300 chars).
- `activeDownloads` — download URL (a blob URL for our own saves) → `{filename, expiresAt}`,
  with a 5-minute TTL, consumed by `onDeterminingFilename`.
- `namingFailureCounts` — `style:reason` → count, never anything about a document.

Chrome may terminate the idle worker at any time; session storage is what keeps the
attribution index and the registered names alive across that.
