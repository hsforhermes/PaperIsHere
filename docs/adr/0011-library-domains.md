# Library domains: seeds in code, one storage object, a user override that always wins

The v2 extension scraped guide pages for library addresses and probed them with `HEAD`,
then presented the first entry as active when every probe failed. The scraped domain came
from a page that disclaims affiliation with the library it lists; the probe could not tell
a real host from a parked clone; and the fallback made a dead address look alive.

v3 ships an ordered **Seed list per service in code**, stored as one `libraryDomains`
object keyed `sciHub`, `libgen`, `annas`, `zLibrary`, each `{value, source, checkedAt}`
plus the runtime's `validated`. `source` is `user`, `auto` or `seed`, and value and
provenance are written together so they can never disagree. Migration keys off absence: a
non-empty legacy domain string becomes the user's, because it cannot be proven to be the
user's but the conservative reading is the safer one; an empty one becomes the first seed.

Validation is a **content marker on the homepage**, never a status code: a `200` is not
proof and a redirect to self is not failure. Four seconds per candidate, at most two
candidates per service, sequential. Refresh is lazy and rare — at install, then at most
once per 24 hours per service, triggered only when the popover opens; validation never
runs inside a render, so rows draw from stored values and a change lands in the next
generation. A user override outranks validation entirely: it is never replaced, even when
it fails, because a correction the user made outranks the extension's guess; that case is
an Unverified row plus a one-click suggestion. Z-Library is never probed at all: its seeds
answer identically behind a cookie wall, so a probe would produce a number that looks like
validation.

## Decisions

| # | Decision | Rejected alternative |
|---|---|---|
| 1 | Ordered seeds in code | Scraping a guide page for addresses |
| 2 | One `libraryDomains` object with provenance | Separate value and source keys |
| 3 | Validation by content marker, 4s, two candidates | `HEAD` plus `response.ok` |
| 4 | A user value is never overwritten | Auto-repairing a failing user value |
| 5 | Z-Library is never probed and says so | Probing it and reporting a 307 as health |
| 6 | Fail visibly: row disabled with a reason | Presenting the first candidate as active |
| 7 | Only a seed or the user's override is linked | Linking a domain seen on a guide |

## Considered Options

- **A background poller refreshing the list hourly.** Rejected: it spends the user's
  network on a question whose answer changes a few times a year, and it makes an idle
  extension audible.
- **Treating a redirect to the same origin as failure.** Rejected: several real hosts
  redirect `/` to a locale path; the marker still arrives.
- **Removing a service whose seeds all fail.** Rejected: a user's own network can reach a
  host the research network could not (Anna's Archive `.org` did not resolve from the
  research network, which is why it is a seed and not the first one).

## Consequences

`SEED_DOMAINS`, `migrateLibraryDomains` and `resolveLibraryDomain` live in
`background.js`; `buildActions` in `actions.js` turns a stored entry into a row and marks
an unvalidated one unavailable rather than linking it. The options page writes only the
fields the user changed, so saving an unrelated setting cannot promote every domain to a
user override. The scraper, the liveness probe, the link checker and the ping handler are
deleted with the rest of the scrape path.
