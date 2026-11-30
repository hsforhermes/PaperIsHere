# Naming and AI correctness scope for vNext

Ticket: **#6 — "Naming and AI correctness scope"**
Decided by grilling, 2026-11-30. Decisions only: no code changed by this ticket.

This is the build-ready naming contract. It replaces the naming half of
`docs/architecture.md` (§13–§15) as the authority on what a name may contain and
who may produce which part of it.

## What was measured in the code first

- `callGemini()` posts to `gemini-1.5-flash`. That model is retired (Google's
  deprecation page no longer lists 1.5; the current flash is `gemini-3.8-flash`),
  so every AI call has been a `404` → `GEMINI_HTTP_ERROR` → silent deterministic
  fallback. AI naming did not work, and nothing said so.
- `model2` and `model3` fall back to the **same** string
  (`YYYYMMDD_kw-kw-kw.pdf`): no author, no type, so two of six styles are
  indistinguishable whenever AI is off — which is always, per the line above.
- The model's reply is used verbatim. Only fences, a leading `json` and a bare
  `null` are cleaned; there is no shape check, no length cap and no rejection of
  `/`, `..` or prose, and the reply becomes `suggest({filename})` directly.
- Crossref uses `created` (record-deposit date, not publication) as a last date
  source, reads `author[0]` only, and never reads `type`.
- `STOP_WORDS` is missing the generic words the prompt itself tells the model to
  drop (`investigation`, `effect`, `impact`, `evidence`, `large-scale`); the
  tokenizer drops every token of 2 characters or fewer (`AI`, `3D`, `US`, `EU`),
  never de-duplicates, and `/[^a-zA-Z]/g` reduces a non-Latin family name to
  nothing, giving `2015--keywords.pdf`.
- `geminiApiKey` lives in `chrome.storage.session`, cleared when Chrome closes
  **and** on extension update; `geminiOptIn` renders checked for an install that
  never set it.

## Decisions

1. **Six styles stay.** No new style without a separate ticket. `model2` and
   `model3` stop being duplicates by giving `model2` a document-type token.
2. **A name is produced only from a naming signal** — a resolvable year or an
   author's family name. Without either, the sanitized original filename is kept
   and `no-signal` is counted. This retires the title-only AI path: a keyword
   block alone cannot fill a style's shape.
3. **The model owns the keyword block only.** Year, author, document type,
   extension and save folder are always deterministic. A model reply never
   contains a `/`, a year or an author.
4. **The reply is validated before use**, per style, with a hard cap; a rejected
   reply is discarded and the deterministic keywords are used. No repair retry.
5. **The key stays session-only, and its loss is visible.** `geminiOptIn !== true`
   means off (an install that never set it is off), the consent copy names the
   fields and the recipient, and a missing key is a stated state, not a silence.
6. **One stop-word list** serves both the prompt text and the tokenizer.
7. **Crossref dates** are `published-print` → `published-online` → `issued`,
   never `created`.
8. **One pinned model id**, `gemini-3.8-flash`, in one constant with a test on it.
9. **A naming failure logs `{style, reason}` only** — no DOI, title, URL or
   filename — and counts per reason in session storage.

## 1. Pipeline, in order

1. Extension from the original filename (`.php`/`.html` → `pdf`; default `pdf`).
2. Libgen shortcut: captured text containing `@book` or `Publisher:` →
   `parseLibgenText` → deterministic name, **no AI call**, unchanged.
3. DOI present → Crossref record → the record is the source of year, author, type
   and title.
4. Keyword block: AI when opted in and keyed, else deterministic tokenizer.
5. Validation of the AI block; rejection falls back to deterministic keywords.
6. Assembly per the style table (§3), then the 120-character cap.
7. Save-folder prefix, `conflictAction: 'uniquify'`, extension preserved.
8. No signal anywhere → sanitized original (§6) and one counted `no-signal`.

Naming must always settle. `callGemini()` returns a promise that resolves —
never one left pending by a throw inside a storage callback.

## 2. Reference data: what the deterministic parts may read

### Crossref date

- Precedence: `published-print` → `published-online` → `issued`. `created` and
  `indexed` are never read.
- `date-parts[0]` is `[Y]`, `[Y,M]` or `[Y,M,D]`; a `null` or missing year is
  `0000`; a missing month or day is `01`.
- Date styles (`date-kebab`, `model2`, `model3`) render 8 digits: unknown year
  `00000101`, month only `YYYYMM01`.
- Libgen records render `YYYY0101` from their `Year:` field (unchanged).

### Crossref author

- `author[0]` only. Never a second author, never `et al`.
- Family name: NFKD-fold, drop combining marks, keep ASCII letters, remove
  spaces, then capitalise the first letter only (`van der Berg` → `Vanderberg`,
  `Müller` → `Muller`). This flattening is accepted: it is stable and readable.
- If `family` yields nothing, use `name` (an organisation, `World Health
  Organization` → `WorldHealthOrganization`).
- If both yield nothing (a non-Latin script), **omit the author segment** rather
  than emit an empty one.
- Initials: the first ASCII letter of each word in `given`, uppercased; none →
  nothing appended.

### Crossref title and type

- Title: `title[0]` with HTML tags stripped. `subtitle` is not concatenated.
- Type: `item.type` mapped to one word, and this is the only source of a type
  token — never the model.

| Crossref `type` | Token |
|---|---|
| `journal-article` | `article` |
| `proceedings-article` | `proceedings` |
| `book-chapter` | `chapter` |
| `book`, `monograph`, `edited-book`, `reference-book` | `book` |
| `report`, `report-component` | `report` |
| `dissertation` | `thesis` |
| `posted-content` | `preprint` |
| `dataset` | `dataset` |
| `peer-review` | `review` |
| anything else | no token |

### Keyword block

- Whole-title tokenization when AI is off, rejected or keyless: one shared list
  (§4), 3–6 words (3–5 for `model2`/`model3`), source order, no invention.
- Tokens longer than 30 characters are dropped (URL-ish blobs).

## 3. The six styles: exactly what is produced

`YYYY` = year, `YYYYMMDD` = full date, `A` = family name + initials, `type` =
document type, `kw` = keywords, `Kw` = fused PascalCase keyword.

| Style | Deterministic shape | Keywords | Example |
|---|---|---|---|
| `kebab` (default) | `YYYY-A-kw_kw_kw` | 3–6, `_` | `2015-BelenzonS-social_context_ownership_family.pdf` |
| `pascal` | `YYYY-A-KwKwKw` | 3–6, fused | `2015-BelenzonS-SocialContextOwnershipFamily.pdf` |
| `date-kebab` | `YYYYMMDD-A-kw_kw_kw` | 3–6, `_` | `20150921-BelenzonS-social_context_ownership_family.pdf` |
| `model1` | `YYYY_A_kw-kw-kw` | 3–6, `-` | `2015_BelenzonS_social-context-ownership-family.pdf` |
| `model2` | `YYYYMMDD_kw-kw-kw_type` | 3–5, `-`, then `_type` | `20150921_social-context-ownership-family_article.pdf` |
| `model3` | `YYYYMMDD_description` | 3–5, `-` | `20150921_social-context-ownership-family.pdf` |

Assembly rules, in this order:

- An omitted segment takes its delimiter with it: no keywords →
  `2015-BelenzonS.pdf`; no author → `2015-social_context_ownership_family.pdf`;
  `model2` with no type → `20150921_social-context-ownership-family.pdf`.
- Never an empty segment, a doubled delimiter, a leading or trailing `-`/`_`.
- The type token is appended with `_` and only when Crossref supplied a mapped
  type.
- Total length ≤ 120 characters; while over, drop keywords from the end. The
  date + author + extension always fit, so the cap never empties the name.
- `model1`'s `_Vxx` versioning is **dropped from the prompt**: the model cannot
  verify a version and there is no deterministic rule. A version in the source is
  an ordinary keyword.
- The extension is the original file's, `pdf` by default. The folder prefix is
  applied by the Rename module, never by the model.

## 4. Vocabulary: one list, one tokenizer

- One exported `NAMING_STOP_WORDS`, interpolated into every style's prompt and
  used by the tokenizer. A test asserts every list entry appears in the prompt
  text, so the two cannot drift again.
- The list covers articles and prepositions (`the`, `a`, `an`, `and`, `or`, `of`,
  `in`, `on`, `with`, `by`, `for`, `to`, `at`, `from`, `into`, `during`, `about`,
  `towards`, `some`, `their`, `still`) and the generic study words the prompt
  already names (`field`, `study`, `review`, `analysis`, `research`, `paper`,
  `perspective`, `approach`, `mapping`, `general`, `miscellaneous`, `investigation`,
  `effect`, `impact`, `evidence`).
- Tokenizer rules: strip brackets; split on every non-alphanumeric character (so
  `large-scale` and `family/firms` split); NFKD-fold and drop diacritics; drop
  tokens of 2 characters or fewer **unless** the source token is all-caps (`AI`,
  `3D`, `US`, `EU`); drop pure-digit tokens; de-duplicate case-insensitively,
  keeping the first occurrence; keep source order.
- Metaphors (`married to the firm`) are the model's judgement, not the list's; when
  AI is off they survive as keywords, which is accepted.

## 5. The model's contract

- **Input**: title, authors, DOI, up to **2,500** characters of page text, the
  style's format rules, and `NAMING_STOP_WORDS`. One cap for every path — the
  current 1,500/2,500/4,000 split is retired. The whole prompt is capped at
  8,000 characters.
- **Output**: the keyword block alone — one line, no year, no author, no type, no
  extension, no folder.
- **Cleaning** (keep, unchanged in spirit): strip code fences, strip a leading
  `json`, convert a bare `null` token to `0000`, strip a trailing `.pdf`.
- **Validation**, after cleaning, all of:

| Check | Rule |
|---|---|
| Single line | no newline in the reply |
| Shape, kebab styles | `^[a-z0-9]+(-[a-z0-9]+){2,5}$` |
| Shape, `model1` | `^[a-z0-9]+(-[a-z0-9]+){2,5}$` |
| Shape, `pascal` | `^([A-Z][a-z0-9]*){3,6}$` |
| Block length | ≤ 80 characters |
| Forbidden | `/ \ : * ? " < > \|`, control characters, leading `.`, any `..`, leading or trailing `-`/`_` |

- A reply that fails any check is never used: log `gemini-rejected`, use the
  deterministic keywords. **No repair retry**, no second call, no retry on
  `429`/`5xx` — one attempt per naming request.

## 6. Degraded name

The floor is the sanitized original filename inside the save folder, exactly as
today (`a/b:c*?.pdf` → `a b c.pdf`). It is reached by `no-signal`, by a
deterministic failure, and by the 4,000 ms wall. It is a normal outcome, not an
error state: one reason is counted, and the name is the user's own.

## 7. Consent and the key

- **Opt-in**: AI runs only when `geminiOptIn === true`. `undefined` is off. An
  install that never opened the popup sends nothing, and a user who pastes a key
  without ticking the box sends nothing.
- **Key**: `chrome.storage.session` only, never `local`; the one-time migration
  from `local` stays and still removes the local copy.
- **Consent copy must state**: the fields sent (title, authors, DOI, first 2,500
  characters of page text), the recipient (Google Gemini), and that the key is
  forgotten when Chrome closes or the extension updates. The wording and layout
  belong to #5; the content above is required by this ticket.
- **A missing key is visible**: an "AI naming off — key needed" state, and one
  `gemini-no-key` count per session, not a silent fallback.
- **Model**: one constant `GEMINI_MODEL = 'gemini-3.8-flash'`, `v1beta`
  `generateContent`, key in `x-goog-api-key` (never in the URL). A test asserts
  the endpoint carries the constant, so a retired id cannot pass unnoticed.
  Build-time check: confirm the 3.8 request body against Google's migration guide
  before release; if `contents`/`parts` moved, amend the constant's call shape
  there and not here.
- **Timeouts**: Gemini abort at 3,500 ms, the naming wall stays at 4,000 ms, one
  attempt. The wall is longer than the AI's budget by design, so a slow model
  costs the name nothing.

## 8. Failure reasons and logging

A naming failure logs and counts `{style, reason}` — no DOI, title, URL or
filename. The reasons are closed:

| Reason | When |
|---|---|
| `no-signal` | no year and no author to name from |
| `crossref-miss` | DOI present, Crossref answered non-OK, timed out, or had no usable record |
| `crossref-incomplete` | record has year and author but no title; a name is still produced without keywords |
| `gemini-off` | opt-in is not `true` |
| `gemini-no-key` | opted in, no key in session storage |
| `gemini-http` | Gemini answered non-OK (with the status) |
| `gemini-rejected` | reply failed the validation table |
| `gemini-timeout` | Gemini abort at 3,500 ms |
| `naming-timeout` | the 4,000 ms wall hit first |
| `libgen-miss` | `@book`/`Publisher:` text present but unparsable |

`gemini-*` reasons are recorded only when a call was actually attempted.
Counts live in `chrome.storage.session.namingFailures` (cleared with the session)
so a surface can say "4 of 12 names fell back"; rendering them is #5's.

## 9. Acceptance criteria (the build's tests)

Extend `tests/naming.test.js`; each line is one test.

1. One exact string per style for the reference record (`2015-09-21`, Belenzon S,
   "Social context ownership and family firms investigation",
   `journal-article`), matching §3.
2. Empty segments: no keywords; no author; `model2` with no type; no doubled or
   trailing delimiter in any of them.
3. Dates: year only; month only; `[null]` year; a record whose only date is
   `created` names `00000101`, never the deposit year.
4. Authors: family only; organisation `name`; non-Latin (segment omitted);
   `Müller` → `Muller`; two authors → the first only.
5. Type: `journal-article` → `article`; an unmapped type → no token; a type is
   never taken from a model reply.
6. Tokenizer: de-duplicates; drops pure digits; drops lowercase 2-character
   tokens and keeps all-caps ones; splits hyphenated words; every
   `NAMING_STOP_WORDS` entry appears in the prompt.
7. AI: a reply with `/`, with prose, or longer than 80 characters is rejected and
   the deterministic name is used; `geminiOptIn` undefined and a missing key both
   mean no `fetch`.
8. A 3,500 ms Gemini abort and a 4,000 ms wall both yield the degraded name, and
   the log entry contains no DOI, title or filename.
9. The libgen shortcut still names without any `fetch` to Gemini.

## 10. Handoffs

- **#5** renders the consent copy (§7 says what it must contain), the
  "AI naming off — key needed" state, and the per-reason counts.
- **#7** keeps `geminiApiKey` session-only; if it later adds an explicit
  "remember my key", that is a settings decision and does not change this
  contract.
- **#4** owns whether a rename may finish after the download starts; this ticket
  needs only the 4,000/3,500 ms pair.
- The build amends `docs/architecture.md` §13–§15 and the popup's style labels;
  the glossary gains Document type, Naming signal, Keyword block and Degraded name.

## 11. Out of scope

- Any new naming style, and any redesign of what a style is for.
- Transliteration of non-Latin scripts beyond NFKD folding.
- Store-listing and onboarding copy (release shape).
- Behaviour on publishers' pages: naming consumes the record it is given.
