# Site overrides: a per-host trust decision in local storage, and a floor it cannot lift

Activation used to be one heuristic over the page, with no way to correct it when it
misfired in either direction: a blog with a DOI-shaped string got a surface, and an unknown
publisher with `citation_*` metadata got none. v3 decides activation from the page's own
record (`decide(page, override)`), and the override is the user's correction.

`siteOverrides` lives in `chrome.storage.local` as `{hostname: "on" | "off"}`. An absent
host is Automatic, so resetting is a delete and the store only ever holds decisions the
user made. The key is the **exact hostname with `www.` stripped**, never an eTLD+1:
forcing one publisher's article pages on must not force a sibling subdomain on. It is local
storage, not session, because it is a trust decision about a site and it outlives a
browser restart; it does not join the global FAB switch, which stays the switch for
everyone.

The control is a "This site" group at the top of the popup — the mono hostname and one
native select committing on change. It is not in the in-page popover, because the tab
exists only when the display gate passed and the control must be reachable exactly when
the gate failed; the popover only reports the state. **Forced on** skips the gating early
return, reads the page, writes the record and shows the rows the page can honour — it never
restores Direct Save on a Restricted Access page and never arms the interceptor where
Restricted Access disarmed it. **Forced off** also disarms the capture-phase interceptor:
skipping initialisation alone would still download a clicked PDF on a silenced site.

The ignored-host list and Chrome pages are a **floor the override cannot lift**: the row is
present, the select is disabled, and the reason is in words.

## Decisions

| # | Decision | Rejected alternative |
|---|---|---|
| 1 | `siteOverrides` in local storage, absent = Automatic | A tri-state stored per host |
| 2 | Exact hostname with `www.` stripped | eTLD+1 |
| 3 | Commits on change | A Save button for a single choice |
| 4 | Forced off disarms the interceptor | Only skipping initialisation |
| 5 | AI-chat hosts and Chrome pages are a disabled floor | Letting the override lift any host |
| 6 | The badge is derived per tab (`ON`/`OFF`/nothing) | A stored badge state |

## Considered Options

- **Putting the control in the in-page popover.** Rejected: the popover only exists when
  the page already activated, which is exactly when the control is not needed.
- **A `tabs` permission to read the active tab in the popup.** Rejected: `activeTab` is
  granted by the click that opens the popup, so the host is readable with no new
  permission and no host collection.
- **Storing the badge instead of deriving it.** Rejected: a derived badge cannot drift from
  the store, and it is repainted on tab activation, URL change and storage change.

## Consequences

`decide` returns `badge` and `control`; the content script reads the override from storage
for its own decision, and the background worker derives the badge from the same store. The
options page lists only the hosts that have a setting, each with a Reset — a delete, not a
stored "automatic".
