# Bento surfaces: a warm canvas under white tiles

The four surfaces are one board. A warm canvas (`#F1EFEA`) sits under white tiles of two
sizes — a 16px radius on a tile, 11px on a control inside it, 20px on the in-page panel —
one soft shadow, a serif for display only, and the same ink ramp, one accent (`#7851A9`),
one light theme and the same state vocabulary as ADR-0010. Geometry: the popup is 424
wide with an 8px gutter and a 6px gap, sized to land under Chrome's 600px popup cap; the
in-page surface is a 44×44 tile set 10px in from the left edge's vertical centre, opening
a 340px panel of two columns and 7px gaps; the options page is a four-column board of named
areas at 980.

This ADR supersedes the geometry of ADR-0010 and keeps its contract.

## Decisions

| # | Decision | Rejected alternative |
|---|---|---|
| 1 | A warm canvas under white tiles; radius 20/16/11/8 | A white page with hairline rules, which hides the grid |
| 2 | Tiles of two sizes: the save is wide and accented, the searches sit two to a row | One uniform row list of equal weight |
| 3 | A serif for display only — the wordmark, one figure, the paper title | A serif for controls, which reads as a magazine, not a tool |
| 4 | The three-way site choice is a segmented control of pressed buttons | A native select, whose popup cannot be styled or read at a glance |
| 5 | The six naming formats are chips over one live mono sample | A select whose option text is a filename nobody compares |
| 6 | The panel is 340 wide with a header (state pill, title, record line) | A 280 row list with no header, which never said what it was about |
| 7 | An unavailable Save is a dashed recess tile carrying its reason | Omitting the Save silently |
| 8 | One status strip that moves into the panel when it opens | Two strips, or one strip covered by the panel |

## Considered Options

- **Keeping 4px radius and adding only the canvas.** Rejected: a tile has to read as an
  object on the canvas, and 4px never will; the grid only becomes visible as a grid.
- **A 44px tab flush to the edge.** Rejected: the bento direction draws the control as a
  tile the page hosts, so it is inset 10px and rounded on all four corners. The ADR-0010
  argument still holds — the tab is at the vertical centre, outside the bottom-left band
  where cookie banners live, so no collision scan returns.
- **A dark mode to match the tiles.** Rejected for the same reason as ADR-0010: one theme,
  one accent, no host-adaptive palette.
- **Two status strips (one in the panel, one at the corner).** Rejected: two `role="status"`
  live regions announce every outcome twice. The strip is reparented instead, so one live
  region follows the surface it speaks for.

## Consequences

`ui.css` holds the tokens for the popup and the options page; `content.js` holds the same
values inline for the shadow root, because a shadow root cannot inherit a page stylesheet.
The popup is measured against Chrome's 600px cap, so its tiles use an 8px padding and 6px
gaps and the site state line appears only when it carries a reason. The four grep guards in
`scripts/check.js` are unchanged and still hold: no removed focus ring, no `!important`,
no `role="menu"`, no click handler on a control that is not native.

Nothing in the storage contract moved: the site segments still send
`setSiteOverride { hostname, value }`, the format chips still write `namingStyle` on change,
and the options page still writes only the fields the user changed.
