# Activation detection: when should the extension become active (Ticket #2, Map #1)

Question: how should PaperIsHere decide it is active on a site?
Scope: audit current gating only. Override UI itself is ticket #8 (out of scope here).

## 1. Current gating — code facts

All claims verified against `content.js`, `popup.js`, `manifest.json` at branch `research/activation-detection`.

### 1a. Two gates in series, not one

There are two independent gates, and both must pass before a FAB appears:

1. **Metadata gate** in `initializeExtension` (`content.js:856-901`): extracts `doi` (`extractDoiStrict`, `content.js:109-151`), `isbn` (`extractIsbnStrict`, `content.js:153-179`), `publisherPdfUrl` (`extractNativePdfUrlStrict`, `content.js:245-272`). If `!doi && !isbn && !publisherPdfUrl && !isLibgenDownloadPage && !isPublisherViewerPage` (`content.js:877`), it does NOT inject — it schedules a single 1s metadata retry (`content.js:880-886`) and returns. Only after passing does it call `injectButtons` (`content.js:898`).
2. **Display gate** in `shouldShowFAB` (`content.js:61-96`), re-checked inside `injectButtons` (`content.js:843-852`): returns true if `hasDoi || hasIsbn || hasPdfUrl` (`content.js:83-85`), else if on-publisher + academic-path (`content.js:87-89`), else if SAGE viewer page (`content.js:91-93`). Otherwise false.

Effect: `shouldShowFAB` alone is permissive (metadata alone suffices anywhere), but `initializeExtension` already requires metadata first — so the effective rule today is **metadata-first, domain/path only as a secondary path that still requires metadata to have been found** (except the two hardcoded viewer exceptions).

### 1b. Domain allowlist (`content.js:15-59`)

`ACADEMIC_PUBLISHER_DOMAINS`: ~44 entries (SAGE, ScienceDirect, Springer, Nature, Wiley, T&F, OUP x2, Cambridge, JSTOR, ACM, IEEE, APS, AMS, Annual Reviews, Cell, PNAS, BMJ, NEJM, Lancet, Emerald, De Gruyter, Frontiers, MDPI, PLOS, Royal Society, EBSCO, ProQuest, arXiv, bioRxiv, medRxiv, SSRN, ResearchGate, Academia, Scholar, PubMed/NIH, ACS, RSC, AAAS/Science, Karger, Thieme). Matched by suffix in `hostMatches` (`content.js:10-13`).

Role: only consulted in the second disjunct of `shouldShowFAB` (`content.js:81,87`). Never sufficient alone — still needs `hasAcademicPath`.

### 1c. URL-shape heuristics (`content.js:71-79`)

Academic path = `/doi/`, `/article/`, `/abs/`, `/reader/`, `/full/`, `/epdf/`, `/epub/`, `/pdf/`, or `jstor.org/stable/`. Case-insensitive on pathname/href. Plus SAGE viewer flag `isPublisherViewerPage` (`content.js:6`, `/doi/epdf/`, `/doi/epub/`), which force-activates (`content.js:91-93`, `content.js:877`) and triggers an epub→epdf redirect (`content.js:98-100`).

### 1d. Metadata signals (generic, domain-independent)

- DOI: `citation_doi` / `prism.doi` / `dc.identifier` meta → regex `10.xxxx/...` (`content.js:110-114`); JSTOR stable-ID synthesis `10.2307/{id}` (`content.js:116-119`); URL DOI when path contains `/doi/`, `/article/`, `abs`, or Sci-Hub (`content.js:121-127`); Scholar `?q=` param + search-box value (`content.js:129-140`); body-text DOI / doi.org link / BibTeX `doi=` in first 10k chars (`content.js:142-148`).
- ISBN: `citation_isbn` / `isbn` property / `prism.isbn` (`content.js:154-158`); 13-digit path match (`content.js:160-161`); body-text ISBN first 5k chars (`content.js:163-168`); LibGen full-body scan (`content.js:170-176`).
- Title (non-gating, used for naming/Search Links): `citation_title` / `DC.Title` / `prism.title` / `og:title` → h1 → document.title (`content.js:181-191`).
- PDF URL: `citation_pdf_url` meta first (`content.js:248-249`); ResearchGate/Academia special-cases (`content.js:251-255`); generic anchor scan for `/doi/pdf|epdf|epub|reader/` or link text `download pdf` / `article pdf` / `pdf/epub` (`content.js:257-268`); SAGE viewer synthesis from DOI (`content.js:270`).

### 1e. Suppressors

- `IGNORED_HOSTS` (`content.js:8`): gemini, chatgpt, chat.openai, claude, perplexity — hard return in both `shouldShowFAB` (`content.js:62`) and `initializeExtension` (`content.js:857`), plus `injectButtons` substring check (`content.js:844`). Note inconsistency: `shouldShowFAB` uses exact/suffix `hostMatches`, the other two use substring `includes` (broader).
- `isRestrictedAccess` (`content.js:203-233`): paywall/login string + selector signals suppress **Direct Save only** — `extractNativePdfUrlStrict` returns null when restricted (`content.js:246`), Wiley anchor loop skips `doi/pdf/` links when restricted (`content.js:264`). It does NOT suppress activation itself: a page with DOI but restricted still passes the metadata gate and shows the FAB (with Search Links). Open-access badge/text (`content.js:214-222`) forces non-restricted. Per CONTEXT.md legal boundary, this is suppressive-only; no bypass anywhere.
- Global kill-switch `fabEnabled` (default true): popup dropdown persists `fabEnabled` to `chrome.storage.local` (`popup.js:144,148-157`, loaded `popup.js:94,110-116`); `initializeExtension` reads it each run (`content.js:860-867`, destroys FAB when false); `FABManager.update/destroy` (`content.js:804-840`); live sync via `storage.onChanged` (`content.js:903-908`). This is global on/off, not per-site.
- Manifest: content script matches `<all_urls>` (`manifest.json:27-36`), action popup `popup.html` (`manifest.json:14-18`). So the extension *runs* everywhere; "active" currently means FAB visible + metadata stored (`storeMetadata`, `content.js:894-896`).

## 2. Failure modes

### False negatives (FAB missing where it should show)

1. **Unknown publisher, no standard meta.** New/small publishers without `citation_*`/`prism`/`dc` meta, DOI only behind JS render or in a JSON-LD blob the extractors don't read → all three signals null → retry once after 1s then give up. Single retry (`content.js:880-886`) is the only SPA tolerance; slow-render article pages (Wiley, Cambridge) can miss permanently. Source: `content.js:877-887`.
2. **Allowlist gap + generic path gap.** A publisher not in the 44-domain list is still caught *if* DOI/ISBN/PDF-URL metadata exists (first disjunct) — but if metadata is weak AND path is exotic (`/view/`, `/document/`, `/chapter/`, query-param articles), both disjuncts fail. The allowlist therefore only helps the narrow case "known domain + standard path but metadata missed".
3. **Restricted Access over-suppression of Direct Save.** `isRestrictedAccess` scans only the first 4000 chars of body text plus a handful of Wiley-flavored selectors (`content.js:204-212`) and lock icons (`content.js:224`). False-positive strings ("Purchase article" in a sidebar, `.icon-lock` for unrelated UI) null the publisher PDF URL → Direct Save disappears even though activation (FAB) remains. Conversely pages showing paywall signals phrased differently are missed → Direct Save offered on a dead link.
4. **epub redirect race.** Any URL containing `/doi/epub/` is force-replaced with `/doi/epdf/` on script run (`content.js:98-100`) with no allowlist check — a non-SAGE site using that path segment would be wrongly navigated.
5. **LibGen carve-out fragility.** `ads.php`/`get.php` hostname-`includes("libgen")` checks (`content.js:846,875`) depend on mirror hostnames containing "libgen"; mirrors under other names fall back to generic metadata gating.

### False positives (FAB showing where it should not)

1. **Metadata alone activates anywhere.** `hasDoi || hasIsbn || hasPdfUrl → true` (`content.js:83-85`) with no domain check: any blog, news page, or syllabus that embeds a `citation_doi` meta, DOI string in first 10k chars (`content.js:142-148`), or a "Download PDF" anchor (`content.js:267`) triggers the FAB. Body-text DOI scan is the leakiest: `DOI: 10.x/...` in a news article about a paper activates fully.
2. **`og:title`/h1 title fallback inflates confidence downstream** but does not gate — noted only because naming/Search Links then operate on a non-article title (`content.js:181-191`).
3. **Substring IGNORED_HOSTS gaps.** `shouldShowFAB` suffix-matches while callers substring-match; a subdomain trick (`notclaude.ai.evil.com`) is handled by suffix logic but regional AI subdomains not in the 5-entry list (e.g. new AI chat hosts) run the full pipeline including the 10k-char body scan on every chat page.
4. **Anchor-text PDF heuristic.** Any link whose text is exactly "download pdf"/"article pdf" yields a `publisherPdfUrl` (`content.js:267`) → activates — including non-academic PDF links (course syllabi, whitepapers, marketing PDFs).

## 3. Options survey

### A. Publisher-domain allowlist (status quo, tighten or expand)

- *What:* keep `ACADEMIC_PUBLISHER_DOMAINS` as the trust anchor; activation = on-list (+path) OR strong metadata.
- *Pros:* predictable, no FP on random blogs; matches map "prioritized publisher list" open question (map #1 Not-yet-specified).
- *Cons:* false negatives on every long-tail publisher, institutional repository (DSpace/EPrints), thesis servers; list rots (domain changes, new OA publishers); 44 entries already mix publishers, aggregators (EBSCO/ProQuest), academic networks (ResearchGate/Academia), and a bare `nih.gov` (huge non-article surface).
- *Cost:* ongoing curation; needs top-10/15 prioritization per map notes.

### B. Generic `citation_*` meta detection (Highwire Press tags as primary signal)

- *What:* activate on presence of `citation_title` + (`citation_doi` | `citation_isbn` | `citation_pdf_url` | `citation_author`), regardless of domain. This is the de-facto standard (Google Scholar inclusion requires Highwire tags), so coverage extends to any compliant publisher/repo/thesis server for free.
- *Pros:* kills long-tail FN without list maintenance; self-describing (page declares itself academic); already 80% implemented — extractors read these tags first.
- *Cons:* requires a quorum rule (single `citation_title` or `og:title` alone is too weak — blogs set those); pages without tags (JS-rendered, tag-less PDFs viewers) still missed; tag spam possible but rare.
- *Recommendation:* make `citation_doi|citation_isbn|citation_pdf_url` (+ title) the **primary activator**, demote domain list to a secondary/booster role.

### C. URL-shape heuristics (path patterns as booster, never sole trigger)

- *What:* keep `/doi/|/article/|/abs/|...` patterns as corroborating evidence.
- *Pros:* cheap, catches tag-less publisher pages.
- *Cons:* weakest signal alone — `/full/`, `/pdf/`, `/article/` collide with news/CMS routes; cannot distinguish article from issue/landing page.
- *Recommendation:* URL shape should never activate alone; require metadata quorum or allowlist membership alongside.

### D. Override-compensated (manual force on/off — ticket #8 owns the UI)

What the override must compensate for, so #8 scopes correctly:

1. **Force-ON must inject the full pipeline, not just the FAB.** Today `initializeExtension` returns pre-extraction when gating fails; a force-ON path must skip the `gatingResult` early-return (`content.js:877-887`), run extraction anyway, and call `storeMetadata` + `injectButtons` even with null DOI/ISBN (title + URL Search Links still useful).
2. **Force-ON must bypass `isRestrictedAccess` suppression selectively.** Restricted nulls `publisherPdfUrl` (`content.js:246`) — override should offer Search Links regardless and mark Direct Save unavailable, never bypass.
3. **Force-OFF must be per-site, persistent.** Current `fabEnabled` is global (`popup.js:144`); per-site OFF needs host-keyed storage + a check at the top of `initializeExtension` before any extraction (saves the body scans on AI chats too — extends `IGNORED_HOSTS` semantics).
4. **SPA/retry interaction.** Force-ON state must survive the MutationObserver re-init (`content.js:920-929`) and the 1s retry loop without flipping back to auto-gated result.

## 4. Recommendation for #8 / vNext route

- Primary: activate on Highwire quorum (`citation_title` + one of DOI/ISBN/PDF-URL) on any domain.
- Secondary: allowlisted domain + academic path + (weak metadata: DOI-in-URL/text or PDF anchor) → activate with Search-Links-first posture.
- Never alone: bare URL shape, bare `og:title`/h1, bare "Download PDF" anchor text.
- Harden: unify `IGNORED_HOSTS` matching (one function everywhere); expand `isRestrictedAccess` OA/restricted vocabularies with per-publisher selectors; raise SPA retry (e.g. bounded retries to ~5s or MutationObserver-triggered re-extract); scope the epub→epdf redirect to SAGE hosts.
- 手动 override (#8) covers the residual long tail in both directions per §3D.

## Sources

- `content.js:6-96` — viewer flag, IGNORED_HOSTS, hostMatches, ACADEMIC_PUBLISHER_DOMAINS, shouldShowFAB.
- `content.js:98-100` — epub→epdf redirect.
- `content.js:109-191` — extractDoiStrict, extractIsbnStrict, extractTitleFallback.
- `content.js:203-272` — isRestrictedAccess, sanitizePublisherUrl, extractNativePdfUrlStrict.
- `content.js:804-852` — FABManager.update/destroy, injectButtons re-gating.
- `content.js:856-929` — initializeExtension gating + retry, storage listener, MutationObserver.
- `popup.js:94-116,144-157` — fabEnabled global toggle.
- `manifest.json:14-18,27-36` — action popup, <all_urls> content script.
- Map #1 Destination/Notes/legal boundary; CONTEXT.md vocabulary (Direct Save, Search Link, Viewer Hijack Bypass, Restricted Access, Passive Rename, Memory Shield).
