# Design system: one light theme, typography-led, one accessibility contract

The v3 surfaces are one light theme and one set of rules, shared by the popover, the popup
and the options page. Type is 24/18/15/13/12/11px at weights 400/500/600, with mono only
for data (filenames, DOIs, domains) and never for controls or labels — the 800/900 scale
and the per-platform icon hues are retired, and an icon draws in ink. One accent
(`#7851A9`), an ink ramp (`#111`/`#5b5b5b`/`#8a8a8a`, the last for disabled text only),
one hairline, hover `#f6f6f4`, success `#1f6f3f`, danger `#b3261e`. Colour never carries
meaning alone: every state also has a word. Space is 4/8/12/16/24/32, radius 4px on every
control and container, one soft shadow, durations 120/160ms on opacity and transform
only, and 0ms under `prefers-reduced-motion`.

The in-page surface is a 44×44 tab at the left edge's vertical centre with a 280px
rightward popover: 44px rows, a 12px horizontal padding, a 15px/500 label over at most two
lines and a 12px mono meta slot. It is not a bottom-left floating button and it does not
scan the page for collisions — the measured defects (1.08:1 on a dark host, hidden by a
cookie banner, displaced on an RTL host) all follow from a bottom-left button competing
with the page. A vertically-centred left-edge tab is outside that band.

## Decisions

| # | Decision | Rejected alternative |
|---|---|---|
| 1 | One light theme, one accent, no host-adaptive palette | Dark mode and per-site theming |
| 2 | Left-edge centred tab, 280px rightward popover | Bottom-left FAB with a collision scan |
| 3 | Fixed 44px rows rebuilt once per generation | Appending rows as answers arrive |
| 4 | One state vocabulary (`Saving…`, `Saved`, `Failed — <reason>`) | A bare FAILED with no reason |
| 5 | The host page is never rewritten; links get an attribute, words go to `role="status"` | Setting `innerHTML` on a publisher's link |
| 6 | The popover is a non-modal `role="dialog"` | `role="menu"`, the pattern the design declined |
| 7 | No auto-close timer; Escape closes and returns focus | Repairing the 15s idle close |

## Considered Options

- **`role="menu"` for the row list.** Rejected: the rows are shortcuts to different
  destinations, not commands on one object, so menu keyboard semantics would be a lie.
- **A separate page panel with article details.** Rejected: the tab's presence is the
  signal, and a page with no article is owed no chrome; when the tab is absent the popup
  carries the line `No article detected on this page`.
- **Keeping the collision scan but raising its element limit.** Rejected: it is a
  per-scroll frame that reads computed styles on up to 600 elements, and it still loses to
  a banner appended after the scan.
- **`outline: none` with a box-shadow ring.** Rejected: box shadows are not focus rings
  for high-contrast users; every surface uses `outline: 2px`.

## Consequences

`ui.css` holds the tokens for the popup and the options page; `content.js` holds the same
values inline for the shadow root, because a shadow root cannot inherit a page stylesheet.
`scripts/check.js` forbids the four idioms that would bring the removed design back: a
removed focus ring without a replacement, `!important` in a shadow or popup style block,
`role="menu"`, and a click handler on an element that is not a native control.

The geometry recorded here — radius 4px, the 280px popover, the 44px row list, the 360px
popup — is superseded by [ADR-0013](0013-bento-surfaces.md). The theme, the ink ramp, the
one accent, the state vocabulary and the accessibility contract stand.
