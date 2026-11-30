# Naming: deterministic facts, a model that names only the keyword block, and a name only when there is a signal

The extension keeps its six naming styles and hands the model a smaller job. Year, family name, document type, extension and save folder are read from Crossref or the libgen record and are never written by the model; the model produces the keyword block alone, one line of 3–6 lowercase words, which is validated against the style's own shape before use and discarded for the deterministic keywords when it fails. `model2` stops duplicating `model3` by gaining a type token mapped from Crossref `type` (`journal-article` → `article`, `book-chapter` → `chapter`, `posted-content` → `preprint`, and the rest as in the contract), and every style states its empty-segment rule so no name carries `--` or a trailing delimiter. A name is produced only when a naming signal exists — a resolvable year or an author's family name — which retires the title-only Gemini path: a keyword block cannot fill a style's shape, and the sanitized original filename is a better floor than a name with no year and no author. Crossref dates are `published-print` → `published-online` → `issued` and never `created`, which is the record's deposit date. One stop-word list feeds both the prompt text and the tokenizer, so the prompt can no longer tell the model to drop words the tokenizer keeps. AI naming is off unless `geminiOptIn === true`, the key stays in session storage (lost on Chrome close and on extension update, stated in the UI, counted as `gemini-no-key` rather than passed over in silence), 2,500 characters of page text is the one cap, and the model id is pinned to a live one — `gemini-3.8-flash` — in a single constant, because `gemini-1.5-flash` has been retired and every AI call since has been a silent `404`. A naming failure logs and counts `{style, reason}` from a closed vocabulary of ten, never the DOI, title, URL or filename that currently reach a public issue.

## Decisions

| # | Decision | Rejected alternative |
|---|---|---|
| 1 | Six styles kept; `model2` gains a type token | Merging `model3` into `model2` |
| 2 | Rename only with a year or an author; else degraded name | Always renaming from keywords alone |
| 3 | The model names the keyword block only | The model naming the whole filename |
| 4 | Per-style validation, no repair retry | Sanitizing only, as today |
| 5 | `geminiOptIn === true` required; key session-only, loss visible | Opt-in assumed from a pasted key |
| 6 | One stop-word list for prompt and tokenizer | Two lists kept in sync by hand |
| 7 | Crossref dates without `created` | `created` as a last resort |
| 8 | One pinned model id, asserted in a test | A model picker in the popup |
| 9 | Failures log `{style, reason}` and count per reason | Logging DOI and filename for a report |

## Considered Options

- **Merge `model2` and `model3`.** Rejected: it breaks a stored `namingStyle` and changes a listing's style names, and the type token makes the two honestly distinct for the price of one coarse vocabulary.
- **The model returns the whole name, validated.** Rejected: validation would have to accept a year and an author from the model, so a paraphrase of correct Crossref data would pass the shape check and still be wrong.
- **Deterministic first, AI only for incomplete records.** Rejected: it silently ignores the opt-in the user gave, and keyword selection is exactly where the model beats a stop-word list.
- **Raise the naming wall to 9 s** so the model may use its full 8 s budget. Rejected: it puts up to 9 s in front of a download; the wall stays at 4 s and the model's budget drops to 3,500 ms.
- **Rename asynchronously after the download starts.** Rejected here: it is the download engine's question (#4), not a naming decision.
- **Persist the key so it survives an update.** Rejected for now: a key on disk is a privacy trade the user has not asked for; #7 may reopen it as a settings decision without changing this contract.
- **Keep `created` as a fallback date.** Rejected: it is a deposit date, and a wrong year is worse than `0000` in a name a user files by.
- **A repair retry on a rejected reply.** Rejected: a second call doubles latency for a name that already has a deterministic answer.

## Consequences

`docs/architecture.md` §13–§15 are amended by the build: the style table gains the type token and the empty-segment rules, the Gemini section loses the whole-name reply and the three text caps, and the Crossref section loses `created` and gains `type`. `GLOSSARY.md` gains Document type, Naming signal, Keyword block and Degraded name. `tests/naming.test.js` grows one case per acceptance criterion in the contract, driven through the same seams it uses today — no browser needed.

The user-visible promise changes in two places. A file with no year and no author is no longer renamed at all, so its original name is kept and the count says why. AI naming becomes something the user turns on deliberately, and its being off is stated rather than inferred from a silent fallback. The gain is that a name is reproducible: the same record and style give the same name whether or not a model answered, and the model can no longer overwrite a fact it was given.
