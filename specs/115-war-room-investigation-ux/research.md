# Research: War Room Investigation UX

## R1 — Confirming the artifact-viewer gap, exactly

**Finding**: `ArtifactViewer.tsx` renders inside a generic `Modal` component
(`../../ds`), and `libs/artifacts/src/policy.ts`'s `classifySafeRenderMode()`
— the single, pure, contentType-only classifier shared by server and client
— maps `text/markdown` to `'text'` alongside plain `text/plain`/CSV/JSON
(`policy.ts:83-88`: `if (ct === 'application/json' || ct.startsWith('text/'))
return 'text';`). `ArtifactViewer.tsx`'s own `'text'` branch renders via
`<pre className="wr-artifact-text">{text}</pre>` — React's default escaping,
literal source characters, no Markdown parsing at all. This is deliberate
and documented as a SECURITY decision in the file's own header comment
("text/csv/markdown/json render as ESCAPED text (never
dangerouslySetInnerHTML)") — meaning any fix must not simply flip that
comment's guarantee off; it must find a way to render Markdown's visual
formatting WITHOUT introducing a `dangerouslySetInnerHTML` trust boundary
into the React tree.

## R2 — Render Markdown through the ALREADY-AUDITED sandboxed-iframe path, not a new one

**Decision**: Convert Markdown to an HTML string client-side, then hand that
string to the EXACT SAME sandboxed-iframe rendering path
(`safeRenderMode === 'sandboxed-iframe'`, `sandbox=""`, blob URL, opaque
origin, no `allow-scripts`/`allow-same-origin`/`allow-forms`/`allow-popups`)
that HTML artifacts already use — rather than injecting parsed Markdown into
the React tree via `dangerouslySetInnerHTML`, which would be a genuinely new
and separately-reasoned-about trust boundary.

**Rationale**: The sandboxed iframe is already the audited answer to "render
untrusted HTML safely" in this codebase — reusing it for Markdown-derived
HTML means Markdown rendering inherits an EXISTING security proof rather
than needing a new one. The only new client-side work is Markdown→HTML
string conversion, which is pure text transformation with no DOM injection
of its own.

**Buy vs. build (Principle I)**: Evaluated hand-rolling a minimal Markdown
subset parser vs. adopting a small, well-known library. Adopting `marked`
(zero dependencies of its own, ~35KB, the most widely used JS Markdown
parser, output is a plain HTML string with no execution) is the correct call
— hand-rolling CommonMark-adjacent parsing (nested lists, code fences, link
syntax, escaping edge cases) is exactly the kind of "don't build what's
already solved and widely proven" case Principle I exists for, and the
output goes into an already-sandboxed iframe regardless of which converter
produced it, so `marked`'s own HTML output needs no additional sanitization
pass beyond what the iframe sandbox already guarantees.

**Reclassification is done at RENDER time, not by changing the stored
event**: `safeRenderMode` is stamped once onto the `artifact.shared` event
payload at share time (event-sourced, immutable — Principle IV). Changing
`classifySafeRenderMode()`'s mapping for `text/markdown` only affects NEWLY
shared artifacts; a historical artifact already carries `safeRenderMode:
'text'` in its recorded event. To avoid a two-tier "old Markdown files stay
broken forever" outcome, `ArtifactViewer.tsx` decides its Markdown-specific
rendering path by checking `artifact.contentType === 'text/markdown'`
directly (a field already present on `ArtifactView`, independent of the
stored `safeRenderMode`) — so this fix reads old events correctly too,
matching the same "teach the reader, not just the writer" discipline spec
113 already established for a different artifact-related gap in this same
session. `classifySafeRenderMode()` itself is ALSO updated (to a new
`'markdown'` variant of `SafeRenderMode`) for correctness and consistency
going forward, but the frontend does not depend on that stored value alone.

## R3 — Artifacts as canvas content, not a popup: reuse `WidgetCard`'s existing idiom, don't invent a second one

**Finding**: `WidgetCard.tsx` already defines the visual idiom every other
piece of canvas content uses (surface background, left accent rail, uppercase
title, status badge, provenance footer) and is rendered inline in the same
`wr-wall` grid `ArtifactList`'s trigger button currently sits inside
(`CanvasPanel.tsx`'s `sub.widgets.map((w) => <WidgetCard .../>)` immediately
followed by `<ArtifactList artifacts={sub.artifacts} .../>`).

**Decision**: Rather than replacing `ArtifactList`'s row-of-buttons-that-
open-a-modal shape entirely, each artifact becomes an inline card in that
SAME `wr-wall` grid, sized like a widget card, showing its rendered content
directly (Markdown formatted, HTML in its sandboxed iframe, text as
`<pre>`) — no click-to-open modal step for the common case. This satisfies
FR-004 (uses real screen space) intrinsically, since a wall card is exactly
as wide as a widget card already is, and removes US1's Modal dependency
entirely rather than just enlarging it. A "view larger" affordance (e.g. for
a very tall document) can still exist as a plain expand action, but the
default state is inline-in-the-wall, not popup-first.

**Alternative considered and rejected**: Enlarging the existing `Modal`
component to fill more of the viewport. Rejected because it does not address
FR/acceptance-scenario language directly requesting artifacts live "as part
of the widgets/dashboard" — a bigger popup is still a popup, and the
underlying request is about where artifacts live in the page's information
architecture, not merely their pixel dimensions.

## R4 — The immediate-indication gap and a genuine, distinct bug it surfaced

**Finding, confirmed by reading `CanvasPanel.tsx`'s sub-investigation branch**
(lines ~220-249): `sub.widgets` render first, THEN `<ArtifactList
artifacts={sub.artifacts} title="Artifacts shared by this investigator" />`,
THEN the trail. `ArtifactList` itself (`ArtifactList.tsx:27`) returns `null`
entirely when `artifacts.length === 0` — so on a widget-heavy sub-
investigation, the artifacts section (when present) sits below however many
widget cards render first, off-screen on first paint. This directly confirms
US2/FR-005.

**A second, distinct, genuine defect found while investigating this**:
`CrewFilter.tsx`'s presence-chip list (`presence.map((p) => ...)`) uses
`key={p.humanActorId}` as BOTH the React key AND the value written to
`subTab` on click. `edge.service.ts`'s own header comment confirms
`humanActorId` "ALWAYS comes from the verified session" — i.e., it is the
SAME value across every one of a person's connected sessions/agent
instances, distinguished from each other only by a separate
`agentInstanceId` the chip list does not surface at all. The practical
result, reproduced live this session with three concurrently connected
`jhonny · edge-agent` sessions: three visually IDENTICAL, indistinguishable
chips, a React duplicate-key warning, and — because `subTab` is set to the
shared `humanActorId` regardless of which of the three identical chips is
clicked — all three necessarily resolve to the exact same merged sub-
investigation (which is, incidentally, why `sub.artifacts` already includes
artifacts from any of that person's sessions once you DO click in — FR-006 is
in that sense already true structurally, the actual defect is that the chips
give no way to tell the sessions apart or confirm which one you're looking
at). This spec's FR-006 requirement is satisfied by the EXISTING
`humanActorId`-scoped filtering; what's newly identified and worth fixing
alongside it is the chip list's own indistinguishability (a `key`
correctness + labeling fix — e.g. keying by `agentInstanceId` while grouping
the SUMMARY/indicator by `humanActorId`), recorded here so implementation
doesn't have to rediscover it from a live repro a second time.

## R5 — Cross-agent visibility (US3): a new derived section, not a new data source

**Finding**: Every OTHER investigator's findings/queries/hypotheses are
already present in the full incident `events` array `WarRoomPage.tsx` already
holds — `sub.trail` is simply that array PRE-FILTERED to one `humanActorId`
(`CanvasPanel.tsx`'s `SUB_TRAIL` filter, `WarRoomPage.tsx:126-140`). No new
backend capability, no new query, no new event type is needed — this is a
presentation-layer change: the sub-investigation view additionally derives
"everyone else's trail" by inverting that same filter (`humanActorId !==
subTab`) and further excluding the diagnosis agent's own `agent.*` event
family (already a separately-namespaced set of event types, trivially
distinguishable from `edge.*`, so FR-008's exclusion is a type-prefix check,
not a new capability).

**Decision**: A new, clearly-labeled "Other investigators" section renders
alongside the focused investigator's own trail inside the SAME sub-
investigation view (not a separate page, not a modal) — grouped per other
investigator (by `humanActorId`, reusing the same identity-resolution
`participantName()` already uses everywhere else), each entry visually
distinguished (e.g. a muted/secondary treatment vs. the focused
investigator's own primary-treatment content) so "whose work is this" stays
unambiguous, directly satisfying FR-007's "distinguishable from the focused
investigator's own contributions."

## R6 — Constitution & buy-vs-build

One new frontend dependency: `marked` (Principle I, justified in R2 —
adopting a small, proven, single-purpose library rather than hand-rolling
Markdown parsing, with its output routed through an already-audited
rendering path rather than a new one). Zero new backend dependency, zero new
event type, zero new database access — every data source this feature reads
(the incident's own `events` array, `artifact.shared`'s existing
`contentType` field, presence's existing `humanActorId`/`agentInstanceId`)
already exists. No change to Principle II (tenant isolation — presentation-
only change over already-tenant-scoped data) or Principle V (no
write/approval path touched).
