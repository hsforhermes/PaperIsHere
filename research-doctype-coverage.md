# Research ticket #3: Document-type metadata coverage

Part of map #1. Question: what identifiers/metadata exist per in-scope document
type, which sources cover them, and where only sanitized-original fallback is possible.

Code anchors audited: `content.js:109` (`extractDoiStrict`), `content.js:153`
(`extractIsbnStrict`), `content.js:181` (`extractTitleFallback`),
`background.js:197` (`parseLibgenText`), `background.js:232` (`getCrossref`),
`background.js:275` (`generateFallbackName`, 6 styles: kebab/pascal/date-kebab/
model1/model2/model3), `background.js:382` (`generateFinalFilename` chain:
Libgen-text → DOI+Crossref → title/text+Gemini → sanitized-original fallback).

Key pipeline fact: `generateFallbackName` needs exactly
`{year, full_date, last_name, other_names, title}`. Any source that yields
author + year + title can feed all 6 naming styles with no pipeline change.
Anything below that degrades to sanitized-original fallback
(`background.js:431-434`).

## Per-type table

| Type | Identifier shape | Best metadata source | Realistic naming inputs | Gaps / fallback-only |
|---|---|---|---|---|
| Journal/conference papers | DOI `10.xxxx/...` (meta `citation_doi`/`prism.doi`, URL, page text) | Crossref `/works/{doi}` (current `getCrossref`); OpenAlex equivalent by DOI | author+date+title → all 6 styles | None major; non-DOI preprints fall to title/text path |
| Books | ISBN-10/13 (meta `citation_isbn`, URL, page text); Libgen BibTeX/plain text | Current: Libgen text only. Crossref has `book`/`monograph`/`book-chapter` types but requires a DOI, which most books lack. ISBN lookup gap: Open Library (`openlibrary.org/isbn/{isbn}.json`, free, no key) or Google Books API are the natural ISBN→author/title/year sources; neither is wired up | ISBN→(Open Library/Google Books)→author+year+title; Libgen text→same shape | Books with neither ISBN in page nor Libgen text → sanitized-original fallback |
| Theses / dissertations | DOI common but not universal (university repos mint via DataCite/Crossref, e.g. `10.26153/...`); else ProQuest/NDLTD/hdl.handle.net IDs, no single API | Crossref HAS `dissertation` type (verified live against `api.crossref.org/types`); OpenAlex indexes `type:dissertation` (~11M works, verified live, includes DOI + title + repository landing page); DataCite mints thesis DOIs (`resourceTypeGeneral: Text/Dissertation`, verified live via `api.datacite.org`) | DOI present → existing Crossref path works unchanged (same response shape). No DOI → OpenAlex title search or `citation_title`/`citation_author`/`citation_date` meta → author+year+title | ProQuest-gated or handle-only theses with no meta tags → fallback |
| Magazines / trade press | Usually NO DOI; ISSN identifies the serial, not the article | No registry key. Crossref `journal-article` covers only DOI-minted magazine content. OpenAlex coverage of magazines is spotty. Realistic: `citation_*` meta or `extractTitleFallback` (og:title/H1) + page date | title (+date/author if meta present); author often missing → `generateFallbackName` requires `last_name`, so author-less items need a no-author naming variant or fallback | Most magazine pages → sanitized-original fallback unless `citation_title` exists |
| Guidelines (clinical/practice, standards, WHO/NICE) | Often no DOI; org IDs (NICE `NGxxx`, WHO ISBN, `standard` numbers) are not globally resolvable | Crossref has `posted-content`/`report`/`standard` types but only for DOI-minted items. No single guidelines API. Realistic: publisher `citation_*` meta + title fallback; org + year parsed from page for the name | title+org-as-author+year (e.g. `2024-WHO-guideline-keywords`); needs org→author mapping, currently absent | Guideline pages without `citation_title` → fallback |
| Paper attachments / supplements | No standalone identifier. Crossref has `component` type for supplementary material linked to a parent DOI, but component DOIs are rarely surfaced on landing pages. DataCite `relatedIdentifiers` link supplements to parents but are not queryable from the page | Parent-document metadata (inherit parent DOI → Crossref), plus original filename as disambiguator | parent author+year+title + suffix token from original filename (`-supplement`, `-appendix`, `-table-s1`) | Generic names (`suppl.pdf`, `mmc1.pdf`) with unresolvable parent → fallback. Collision risk with parent file is the Memory Shield-relevant hazard: supplement names MUST carry a suffix token so they never overwrite the parent |

## Source cheat-sheet (verified live 2026-09-23 unless noted)

- Crossref type vocabulary (`GET https://api.crossref.org/types`): includes
  `journal-article`, `book`, `monograph`, `book-chapter`, `dissertation`,
  `report`, `standard`, `posted-content`, `component`, `dataset`, `proceedings-article`.
  Implication: the existing `getCrossref` response parser already handles
  dissertations/reports/standards/books that HAVE DOIs — no parser change needed.
- OpenAlex works (`GET https://api.openalex.org/works?filter=type:dissertation`):
  indexes dissertations with DOI + title + repository landing page; usable as
  no-DOI fallback via title search (`search=` param) or DOI lookup. Docs:
  https://docs.openalex.org/api-entities/works (fetch returned app shell;
  endpoint behavior verified live).
- DataCite (`GET https://api.datacite.org/dois?resource-type-id=text&query=thesis`):
  mints findable thesis/dataset DOIs (e.g. Zenodo `10.5281/...`) with
  creator/title/publisher/publicationYear — a thesis metadata source when the
  page exposes the DOI. Schema: DataCite Metadata Schema 4.x, `resourceTypeGeneral`.
- ISBN→metadata (not yet verified live, standard public APIs): Open Library
  `https://openlibrary.org/isbn/{isbn}.json` (free, no key, spotty date/author);
  Google Books `volumes?q=isbn:{isbn}` (key optional at low quota). Either closes
  the book gap; Open Library is the zero-dependency pick.
- Publisher meta (`citation_title`/`citation_author`/`citation_date`/`citation_doi`/
  `citation_isbn`, Highwire Press convention, de-facto standard): already the
  extraction backbone in `content.js`; covers theses (DSpace/EPrints expose them),
  guidelines, and magazines whenever the publisher bothers.

## Recommendations for build handoff

1. Theses: zero pipeline work when a DOI exists (Crossref `dissertation` parses
   identically). Add OpenAlex title-search fallback for handle-only theses.
2. Books: wire Open Library ISBN lookup; keep Libgen-text path as backup.
3. Magazines/guidelines: treat as "title-first" types — `citation_title` + page
   date + org-as-author; define a no-author naming variant (model2/model3
   already omit author: `fDate_keywords`).
4. Supplements: inherit parent metadata + mandatory suffix token from the
   original filename; never let a supplement resolve to the bare parent name
   (Memory Shield implication).

Sources: repo code (`content.js`, `background.js`); live API responses from
`api.crossref.org/types`, `api.openalex.org/works`, `api.datacite.org/dois`
(2026-09-23). Open Library / Google Books / NICE / WHO specifics are
well-known public API facts, not live-verified here — confirm before build.
