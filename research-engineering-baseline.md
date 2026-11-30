# Engineering professionalization baseline — repo facts for the v3 scope decisions

Ticket: **#7 — "Engineering professionalization baseline"** (Part of #1)
Target: `/Users/hosseinsamani/Projects/PaperIsHere`, working tree at `main` @ `cda0de1` (manifest **2.5.0**).
Scope: **inventory only.** No code, manifest, workflow or dependency change was made; the only
file this ticket adds is this one. Every number below is either measured by a command that is
named, or code-read at a named file/symbol.

---

## 1. How this was produced (so the numbers are auditable)

| Method | What it establishes |
|---|---|
| `npm test`, `npm run check` run locally (Node **v22.23.2**, npm **10.9.8**) | the pass/fail state of the current suites and checks, today |
| `gh run list`, `gh api .../actions/workflows`, `github_checks` for `main` | what CI runs, on which branch, and whether it has run |
| `wc -c`, `wc -l`, `ls -l` | file sizes and line counts |
| `sips -g pixelWidth -g pixelHeight -g hasAlpha` on the 4 PNGs | icon geometry and alpha channel |
| `git ls-files`, `git status --short`, `.gitignore` read | which files are tracked, ignored, and currently dirty |
| `grep` over `*.js` for `chrome.*`, `storage.*`, `systemLog(`, `activeTab` | permission use, storage keys, log call sites |
| Code read of `background.js` (session state, logging), `popup.js` (report composer), `manifest.json` | the claims that need surrounding context, not just a hit |

**Not** done here: the extension was not loaded in Chrome, nothing was measured at runtime, and
no Chrome Web Store submission was attempted. Store-asset requirements are quoted from the
publishing requirements, not observed in a dashboard.

---

## 2. Test / lint / build state (today)

### What exists and passes

| Check | Command | Result |
|---|---|---|
| Tests | `npm test` → `node --test tests/*.test.js` | **24 tests, 24 pass, 0 fail**, ~0.48 s |
| Syntax + link guard | `npm run check` | **`SYNTAX_OK`** |

`npm run check` is `node --check` on the five scripts (`background.js`, `page.js`, `save.js`,
`content.js`, `popup.js`) **and** a `grep` guard that fails if any `*.js` contains a Markdown
link to `http(s)://` (so no repository links leak into shipped code).

### What the tests actually cover

The suites load the shipped source into a `vm` sandbox (`fs.readFileSync` + `vm.runInContext`),
with hand-built fakes for `document`/`location`/`chrome`/`fetch` — no bundler, no test framework
beyond `node:test`, no browser.

| Suite | Lines | Seam under test | Untouched by it |
|---|---|---|---|
| `tests/naming.test.js` | 226 | `background.js` naming half: 6 fallback styles, Gemini sanitizer + opt-out, mirror scraper dedupe, Memory Shield, one Rename request → one folder-prefixed path, timeout/throw fallbacks | download orchestration, unpaywall, message router |
| `tests/page.test.js` | 122 | `page.js` `readPage()`: doi/isbn/title/text/pdfUrl together, URL-DOI gating, Scholar query, Restricted Access suppression + OA reopen, viewer `epdf`, title fallbacks | real DOM parsing (the adapter answers selector strings from a map) |
| `tests/save.test.js` | 110 | `save.js` `directSave()`: pending → saved/failed → restore, `logError` on failure, no-response-is-failure | the caller side (`content.js`) |

### What does not exist

- **No linter and no formatter.** No `eslint`, `prettier`, `biome` or `.editorconfig` anywhere;
  no style rule is enforced beyond "it parses" and the link guard.
- **No type checking**, no JSDoc/`tsc --checkJs`.
- **No coverage measurement** (no `c8`/`node --experimental-test-coverage` in any script).
- **No HTML/CSS validation**: `popup.html` (159 lines, 8,533 B) is inert to both scripts.
- **No manifest or asset validation**: nothing parses `manifest.json`, checks that the four
  referenced icon files exist, or checks version agreement with `package.json`.
- **No build step, no dependencies, no lockfile.** `package.json` (494 B) is `private`, has no
  `dependencies`/`devDependencies`, no `engines`; the extension loads unpacked exactly as committed.
- **No browser harness**, so the two files that hold all the DOM code are test-blind:
  `content.js` (735 lines) and `popup.js` (183 lines) — **918 lines, ~40% of shipping JS**, plus
  `popup.html`.
- **No release automation**: version is typed twice (`manifest.json` 2.5.0, `package.json` 2.5.0),
  with nothing asserting they agree.

### CI

`.github/workflows/check.yml` (11 lines): `on: [push, pull_request]`, `ubuntu-latest`,
`actions/setup-node@v4` with `node-version: 20`, then `npm test` and `npm run check`. Nothing else —
no lint, no manifest/asset check, no packaging, no store upload.

| CI fact | Value |
|---|---|
| Workflow state | `check` — **active** |
| Runs observed | 3 research-branch pushes, all **success**, 13–18 s each (e.g. run `43403288224` on `research/ui-defects`) |
| Run for `main` HEAD `cda0de1` | **none reported** — the current default branch tip has never been checked by CI, even though the workflow file is committed on it |
| Node in CI vs local | 20 vs 22.23.2; both only use `node --check` and `node:test`, so the skew is currently harmless |

Conclusion for the scope decisions: **the repo has a test runner and a CI runner, and no quality
gate.** "Professionalization" here means choosing which gates to add, not repairing a broken one.

---

## 3. Repo facts later tickets depend on

### 3.1 Sizes (tracked files)

| File | Bytes | Lines |
|---|---|---|
| `background.js` | 29,949 | 642 |
| `content.js` | 31,635 | 735 |
| `page.js` | 10,346 | 270 |
| `popup.js` | 9,162 | 183 |
| `popup.html` | 8,533 | 159 |
| `manifest.json` | 797 | 39 |
| `package.json` | 494 | 10 |
| `save.js` | 1,361 | 34 |
| `icon.png` | **1,368,093** | — |
| `icon128.png` | 12,288 | — |
| `icon48.png` | 3,030 | — |
| `icon16.png` | 1,424 | — |
| `tests/naming.test.js` | 9,577 | 226 |
| `tests/page.test.js` | 5,662 | 122 |
| `tests/save.test.js` | 4,182 | 110 |

`icon.png` alone is **1.3 MB of the repo** — 45× `background.js` — and is not referenced by the
manifest (see §5).

### 3.2 Permissions: declared vs used

`manifest.json` declares `permissions: ["downloads", "storage", "activeTab"]` and
`host_permissions: ["<all_urls>"]`.

| Declared | Used where | Verdict |
|---|---|---|
| `downloads` | `chrome.downloads.download` ×2, `onDeterminingFilename`, `cancel` (HTML Shield) — `background.js` | **used** |
| `storage` | `chrome.storage.local` (10 call sites) + `chrome.storage.session` (8) | **used** |
| `activeTab` | **zero references** in any `*.js` | **declared-but-unused** |
| `<all_urls>` (host) | content-script `matches`, plus cross-origin `fetch` from the worker (Crossref, Gemini, Unpaywall, mirrors, blob fallback) | **used** |

Why `activeTab` is not merely unused but redundant: the only tab API in the codebase is
`chrome.tabs.query({active: true, currentWindow: true})` in `background.js` (attribution
fallback), and it reads **only `tabs[0]?.id`** — no `tab.url`, no `tab.title`. A tab id needs no
permission. The host access `activeTab` would grant on a user gesture is already granted
permanently by `<all_urls>`.

Two further permission facts the engine tickets need:

- **Nothing else is needed by the current code** — no `scripting`, `notifications`, `offscreen`
  or `unlimitedStorage` call exists, so the permission list has exactly one removable entry and
  no missing one.
- **`manifest.json` declares no `run_at`**, so all three content scripts (`page.js`, `save.js`,
  `content.js`) load at Chrome's default `document_idle`. Whether the interceptor therefore loses
  listener races against third-party PDF handlers is a question for the download-engine tickets,
  *not* measured here.

### 3.3 Storage keys (inventory)

`chrome.storage.local` — survives restarts, **exposed to content scripts by default**:

| Key | Writer | Reader |
|---|---|---|
| `saveFolder`, `namingStyle`, `fabEnabled`, `geminiOptIn` | `popup.js` | `background.js`, `content.js` |
| `sciHubDomain`, `libgenDomain` | `popup.js`, `background.js` (`updateMirrors`) | `content.js`, `popup.js` |
| `annasDomain`, `nexusBotUsername` | `popup.js` | `content.js` |
| `systemLogs` | `background.js` | `background.js`, `popup.js` |
| `activeLibgenSearchContext` | `content.js:121` | **nothing — write-only** |

`chrome.storage.session` — in-memory, cleared on browser restart *and* on extension
reload/update, **not exposed to content scripts by default**:

| Key | Writer | Reader |
|---|---|---|
| `currentTabMetadata`, `globalLastKnownMetadata`, `activeDownloads` | `background.js` (`persistSessionState`) | `background.js` (`rehydrateSessionState`) |
| `geminiApiKey` | `popup.js`, `background.js` (one-time migration from local) | `background.js` |

Two facts for the docs tickets: `docs/architecture.md` §20 lists 9 local keys and omits
`activeLibgenSearchContext`, which is also **dead** — grep across `*.js` finds one write
(`content.js:121`, on the Libgen button click) and no read anywhere. And §20's claim that local
holds no key needing care is fine, but session is the sensitive one.

### 3.4 Message contract (unchanged; for cross-ticket reference)

Six `action` values, all handled in `background.js` `chrome.runtime.onMessage`:
`logError` (sync, returns `false`), `getLogsForReport`, `storeMetadata`, `checkUnpaywall`,
`pingMirrors`, `triggerDirectDownload` (async, `return true`). `save.js` is the only sender that
uses `logError`; `popup.js` is the only sender of `getLogsForReport`.

---

## 4. `chrome.storage.session` hardening status

**No `setAccessLevel()` call exists anywhere in the repo** (grep: 0 hits). That is the *secure*
state, not a gap, per the storage API reference:

> Session storage … "By default, it's not exposed to content scripts, but this behavior can be
> changed by calling `storage.session.setAccessLevel()`. The storage limit is 10 MB."
> — <https://developer.chrome.com/docs/extensions/reference/api/storage>

So today: `geminiApiKey` and the three runtime state objects are readable only by the service
worker and the popup, are never written to disk, and cannot be read by a content script or by any
page. Comments in the code (`if (!chrome.storage.session) return;`) already guard the API's
absence.

Three consequences that the later tickets must plan around, none of them a bug to fix now:

1. **The key does not survive an extension update.** Session storage is cleared when the extension
   is reloaded or updated (same reference). Every unpacked-reload and every store update drops
   `geminiApiKey` and, with it, AI naming — silently, until the user re-enters it. Any settings
   migration in the redesign has to decide whether that is acceptable or whether the key moves to
   an encrypted/`local` home.
2. **Session is not reachable from content scripts — by design**, which is why `content.js`
   persists its one piece of cross-page state into `storage.local` (`activeLibgenSearchContext`)
   instead. Do not widen the access level to "fix" that.
3. **Quota is not a risk at current sizes**: 10 MB for both `local` and `session`
   (per the same page), against a 100-entry log buffer (§7) and per-tab metadata text capped at
   3,000 chars in `page.js`. `persistSessionState()` writes the whole three-key object on every
   mutation, though, so any future growth in `currentTabMetadata` multiplies write cost.

---

## 5. Icon and asset inventory

Measured with `sips`:

| File | Bytes | Pixels | Alpha | Referenced by manifest |
|---|---|---|---|---|
| `icon16.png` | 1,424 | 16×16 | **no** | `icons.16` |
| `icon48.png` | 3,030 | 48×48 | **no** | `icons.48` **and** `action.default_icon` |
| `icon128.png` | 12,288 | 128×128 | **no** | `icons.128` |
| `icon.png` | 1,368,093 | **1217×1281** | **no** | **nothing** |

Gaps that block the editorial redesign:

- **`icon.png` is an artefact**: unreferenced, non-square (1217×1281), 1.3 MB, tracked. It is a
  source-looking file that no build consumes and no manifest names.
- **No alpha channel in any icon** — the toolbar/store icon renders as an opaque square, which
  contradicts any design language built on whitespace and hairline rules.
- **No source artwork**: no SVG, no `.icon` (Icon Composer) package, no layered file. The v3
  visual language cannot regenerate these from a source of truth; they must be redrawn.
- **No `32` size** (Chrome picks `48` and scales for HiDPI toolbar use), and `action.default_icon`
  names one size only.
- **No store-listing assets**: the Chrome Web Store requires a 128×128 store icon and asks for
  screenshots (1280×800 or 640×400), a 440×280 small promo tile and a 1400×560 marquee. None
  exist in the repo.

---

## 6. `.gitignore` and repository artefacts

`.gitignore` is 4 lines: `.DS_Store`, `node_modules/`, `*.log`, `.serena/`.

| Finding | Evidence |
|---|---|
| **`.DS_Store` is tracked** (6,148 B) even though it is ignored on line 1 | `git ls-files` lists it; ignore rules never apply to tracked paths |
| `icon.png` (1.3 MB, unreferenced) is tracked | §5 |
| No build output, no `dist`, no cache dirs are tracked | `git ls-files` (31 tracked files) |
| No env/secret file, and no rule needed for one — nothing in the build reads env | — |
| No lockfile to keep in sync (no dependencies) | `package.json` |
| `.serena/` (present locally, 2 files) is correctly ignored | `.gitignore:4` |
| Baseline working tree was already dirty, independent of this ticket | `git status --short`: `M .DS_Store`, `M AGENTS.md`, `D CONTEXT.md`, `M docs/agents/*.md`, `M docs/architecture.md`, `?? GLOSSARY.md` |

The artefact work implied by this baseline is exactly two removals (`.DS_Store`, `icon.png`) —
each a commit, therefore a later ticket, not this one.

---

## 7. Log-buffer and privacy posture

### Mechanics

- **20 `systemLog(...)` call sites, all in `background.js`**; the other scripts never log directly
  (`save.js` routes failures through the `logError` message).
- Each entry is one string: `[ISO timestamp] [TYPE] message | Details: {json}`.
- Ring buffer of **100** entries in `chrome.storage.local.systemLogs`, written through a serialized
  promise chain (`_logWriteChain`), so concurrent writes cannot lose entries.
- Reads: `getLogsForReport` (popup) and the failure paths.

### What enters the log

| Field | Enters the log? | Evidence |
|---|---|---|
| DOIs | **yes** — `{ doi }` on Crossref/Gemini failure paths | `background.js:241, 269, 448, 455` |
| Download URLs / final URLs | **yes** — `{ url }`, `{ safeUrl }` | `background.js:470, 479, 486, 564, 571, 588` |
| Original filenames | **yes** — `{ original }`, `{ file }` | `background.js:455, 635` |
| Gemini API key | **no** — masked by three regexes (`key=…`, `key%3D…`, `"AIza…"`) | `systemLog()` sanitizer |
| Page text, titles | **no** — no call site passes `text` or `title` | grep of all 20 call sites |

### Where the logs leave the machine

`popup.js:172–181`: the report button fetches all logs and builds
`https://github.com/hsforhermes/PaperIsHere/issues/new?title=…&body=…`, with the entire buffer
inside a `<details>` block. The destination is a **public** repository.

Baseline risks, stated as such and not fixed here:

1. **Consent-by-paste**: the user is publishing DOIs, download URLs and filenames of what they
   read. There is no scrub step and no preview between "click report" and "submit".
2. **URL length**: 100 entries at ~150–250 chars each is roughly 15–25 KB inside one query string.
   That is past what the `issues/new` endpoint reliably accepts, so the report path can fail
   silently at its most useful moment (a large buffer = many failures).
3. **Content-script visible**: `storage.local` is exposed to content scripts by default, so
   `systemLogs` is readable by any of this extension's content scripts on any page (the page
   itself cannot read it).
4. **Never size-capped per entry**: the only bound is the 100-entry count, so one pathological
   URL or error message can dominate the buffer.

---

## 8. The checklist: manual work that must precede the professionalization decisions

Ordered so each item unblocks a named later ticket. None of these is a code change; every one is a
decision a human has to make.

| # | Decision to make | Facts it now has | Blocks |
|---|---|---|---|
| 1 | **Adopt a lint/format gate, or explicitly keep "parses + no external links" as the only gate** | no linter, no formatter, no editorconfig; CI is `node --check` + `npm test` | #5 (component rules), release shape in #1's "Not yet specified" |
| 2 | **Decide the test strategy for the UI layer** | 918 lines of `content.js`+`popup.js` and all of `popup.html` are untested; the existing harness (`vm` sandbox + hand-built fakes) is the precedent | #5, and the #11 defect follow-ups |
| 3 | **Choose the icon source of truth** (SVG? Icon Composer `.icon`?) and who redraws it | 3 flat non-alpha PNGs, an unreferenced 1.3 MB `icon.png`, no source file, no store assets | #5 (design language), release shape |
| 4 | **Decide whether `activeTab` stays** | zero references; `<all_urls>` already grants what it would | release shape / store-listing justification |
| 5 | **Fix the log content policy** (what may enter a public issue; scrub, preview, or drop) | DOIs/URLs/filenames enter logs; report goes to a public repo; no preview step; URL-length ceiling | #6 (naming/AI correctness scope, where failure reporting lives), privacy posture for the release |
| 6 | **Decide the settings-migration policy for `geminiApiKey`** | session storage is cleared on reload/update → AI naming silently off after every update | #5 (popup vs options page, settings migration) |
| 7 | **Decide whether CI grows a real gate** (manifest schema, icon presence, version agreement, coverage floor) | version is duplicated in `manifest.json` + `package.json`; no asset check; `main` HEAD has never been checked | release shape |
| 8 | **Authorise the two artefact removals** (`.DS_Store` untracked+ignored, `icon.png` deleted) | both tracked today | repository hygiene before the v3 branch |

---

## 9. What this baseline does *not* establish

- No runtime measurement: the extension was never loaded in Chrome here, so nothing is claimed
  about load order in practice, FAB behaviour, or download success rates (that is #9's evidence).
- No store submission attempt, so store review constraints (remote-code policy, permission
  justification wording) are not verified — only the asset list is.
- Coverage is described by *which seams have tests*, not as a percentage: no coverage tool is
  installed, so no line/branch figure is claimed anywhere in this document.
