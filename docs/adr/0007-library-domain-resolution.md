# Library domains: bundled seeds, marker validation, sticky override

Third-party library addresses rot when a domain is seized or blocked, and no first-party feed exists to poll, so the extension stops scraping guide pages and resolves each library domain from a bundled ordered seed list validated by a service-specific content marker. Each service's domain lives in one `libraryDomains` object carrying its value, its source (`user` | `auto` | `seed`) and when it was last checked. A domain the user set is never overwritten automatically. Z-Library is never probed at all, because a real host and a clone both answer `307` to themselves behind the same cookie wall, so a probe there would return a number that looks like validation and is not. A domain that cannot be validated is shown as an unavailable row rather than linked.

## Considered Options

- Keep scraping `sci-hub.pub` and `librarygenesis.net` at runtime: rejected. The guide page links to these libraries for information and disclaims affiliation, the `href` patterns are brittle, and adopting arbitrary domains from a third-party page at runtime is the clone risk the whole rule exists to avoid.
- Keep the three flat storage keys and add a parallel source map: rejected. Value and provenance must be written together or a refresh and a save race, and the source then lies.
- Auto-replace a user-set domain when it fails validation: rejected. Silently rewriting the user's own choice is what makes a settings surface untrustworthy; the options page offers the validated seed as a one-click suggestion instead.
- Hide the row entirely when no domain validates: rejected. A missing row is indistinguishable from "this page has no book", so an unavailable row carries the reason instead.

## Consequences

`settingsVersion` stays `3`; the migration keys off the absence of `libraryDomains`, bringing the legacy `sciHubDomain` / `libgenDomain` / `annasDomain` strings in as user overrides. The design system's storage table is amended for those three keys and for the fifth domain field. The `fetchDynamicMirrors` / `fetchDynamicSciHubs` / `fetchDynamicLibgens` / `updateMirrors` / `findActiveMirror` path and the `pingMirrors` message are deleted, and `pingMirrors` had no sender. Z-Library's address can only be kept current by a human updating the seed list, which is the accepted cost of there being no official domain feed.
