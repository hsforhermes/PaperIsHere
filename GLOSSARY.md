# PaperIsHere

Minimalist Chrome Extension (Manifest V3) that surfaces accessible PDF copies where available and renames downloaded PDFs into standardized names.

## Language

**Direct Save**:
A download the extension starts itself through the background pipeline and renames.
_Avoid_: bypass, direct download, auto-download

**Search Link**:
A deep-link the extension builds to a third-party platform for the user to continue manually.
_Avoid_: bypass, integration, mirror link

**Viewer Hijack Bypass**:
Intercepting a PDF-link click in the capture phase to prevent a third-party viewer from taking over navigation.
_Avoid_: paywall bypass, DRM bypass

**Restricted Access**:
A page showing paywall or login signals without an open-access badge.
_Avoid_: paywall, locked article

**Passive Rename**:
A rename applied to a download the user started normally.
_Avoid_: passive download, auto-rename

**Memory Shield**:
Protection that keeps rich article metadata from being overwritten by text-sparse pages of the same paper.
_Avoid_: metadata cache, abstract guard

**Library domain**:
The base origin a Search Link to a third-party library is built on.
_Avoid_: mirror, mirror link, proxy, source URL

**Seed list**:
The ordered candidate library domains shipped with the extension for one service, tried in order until one validates.
_Avoid_: fallback list, hardcoded mirrors, mirror list

**Library domain override**:
A library domain the user set themselves; it outranks every automatic result and is never replaced without their action.
_Avoid_: custom domain, manual domain, pinned domain

**Validated**:
A library domain whose homepage answered its service's content marker within the validation timeout.
_Avoid_: live, working, up, online

**Unverified**:
A library domain the extension could not check; its Search Link is shown unavailable rather than pointed at a domain that is not known to be real.
_Avoid_: dead, broken, down, offline

**Naming signal**:
The metadata a name can be built from on its own: a resolvable year, or an author's family name. Without one, the original filename is kept.
_Avoid_: confidence, score, hit

**Keyword block**:
The one part of a filename the model may produce: 3–6 lowercase words taken from the title and page text.
_Avoid_: AI name, generated name, smart name

**Document type**:
The single word a Crossref `type` maps to (`article`, `chapter`, `proceedings`, `book`, `report`, `thesis`, `preprint`, `dataset`, `review`), used as the type token in `model2`.
_Avoid_: media type, genre, doc type

**Degraded name**:
The sanitized original filename used when a naming request has no signal or fails; the normal floor, not an error state.
_Avoid_: fallback name, raw name, default name
