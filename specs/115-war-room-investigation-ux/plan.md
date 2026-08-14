# Implementation Plan: War Room Investigation UX — Artifact Viewing & Cross-Agent Visibility

**Branch**: `115-war-room-investigation-ux` | **Date**: 2026-08-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/115-war-room-investigation-ux/spec.md`

## Summary

Live UX validation of the artifacts pipeline (spec 112/113 follow-up) surfaced
three real gaps, all confirmed by reading the actual rendering code rather than
inferred: (1) `ArtifactViewer.tsx` renders Markdown as raw escaped text inside a
small modal — `classifySafeRenderMode()` maps `text/markdown` to the same
plain-`'text'` bucket as CSV/JSON; (2) a sub-investigation's artifact section
sits below that investigator's full widget wall with nothing indicating its
presence up front; (3) the sub-investigation view is fully isolated to one
investigator, with no visibility into what other concurrently-connected
investigators (human or edge agent) found. A fourth, genuine defect was found
while investigating (2): the presence-chip list keys and filters purely by
`humanActorId`, so multiple sessions from the same person render as
indistinguishable duplicate chips.

The fix reuses existing, already-audited mechanisms wherever one exists:
Markdown renders through the SAME sandboxed-iframe path HTML artifacts already
use (via a `marked`-converted HTML string, not a new `dangerouslySetInnerHTML`
trust boundary); artifacts become inline `wr-wall` cards using the existing
`WidgetCard` visual idiom instead of a popup; the "other investigators" section
is a presentation-layer re-filter of the SAME `events` array already in memory
(no new query, no new event type); the chip-identity fix keys chips by
`agentInstanceId` while still grouping the shared indicator by `humanActorId`.

## Technical Context

**Language/Version**: TypeScript / React (Vite SPA, matches the rest of `apps/web`)
**Primary Dependencies**: **New**: `marked` (Markdown → HTML string conversion; see research.md R2 for why adopted over hand-rolling). Everything else reuses existing components (`WidgetCard`, the sandboxed-iframe pattern, `participantName()`, `CrewFilter`).
**Storage**: N/A — no backend/database change. `classifySafeRenderMode()` (`libs/artifacts/src/policy.ts`, a pure shared function) gains one new `SafeRenderMode` variant (`'markdown'`) for newly-shared artifacts going forward; historical artifacts are handled client-side (research.md R2).
**Testing**: `apps/web` unit tests (React Testing Library, matching existing `ArtifactViewer`/`CanvasPanel` test conventions) + `libs/artifacts` unit tests for the `classifySafeRenderMode()` addition.
**Target Platform**: `apps/web` only. No `apps/core-api` change beyond the one pure-function addition in `libs/artifacts` (shared lib, already consumed by core-api's artifact-share endpoint).
**Project Type**: Web application frontend change, one shared-lib pure-function addition.
**Performance Goals**: N/A beyond "no regression" — Markdown conversion happens once per artifact open, client-side, on already-fetched bytes.
**Constraints**: FR-009/SC-005 — zero regression to the existing sandboxed-iframe security guarantee; FR-008 — diagnosis-agent activity never enters the cross-referenced "other investigators" set.
**Scale/Scope**: Three independently-shippable user stories (US1 rendering/layout, US2 immediate indicator + chip-identity fix, US3 cross-agent visibility), confined to `apps/web/src/features/warroom/` + `apps/web/src/widgets/` + one `libs/artifacts` function.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/adopt over build)**: One new dependency (`marked`), explicitly justified in research.md R2 against hand-rolling Markdown parsing. PASS.
- **Principle II (Security & multi-tenant isolation)**: No change to what data is reachable by whom — presentation-only over already-tenant-scoped, already-fetched data. PASS.
- **Principle III (Scale from day one)**: No new backend load — all three user stories are client-side re-presentations of data already fetched. PASS.
- **Principle IV (Event-sourced truth)**: `artifact.shared`'s stored `safeRenderMode` stays immutable per event (Markdown reclassification for historical events is read-time, not a rewrite) — consistent with how spec 113 treated the same event family in this session. PASS.
- **Principle V (Human-in-the-loop)**: N/A — no write/approval path touched. PASS.
- **Principle VI (Monorepo & NestJS discipline)**: Confined to `apps/web` + one function in the existing `libs/artifacts` shared lib; no new app, no new service. PASS.
- **Principle VII (Test-backed delivery)**: New unit coverage for `classifySafeRenderMode('text/markdown')`, the Markdown-render path, the immediate-indicator visibility, the chip key/grouping fix, and the "other investigators" section's exclusion of `agent.*` events — see quickstart.md. PASS.

No violations. Complexity Tracking table omitted.

## Project Structure

### Documentation (this feature)

```text
specs/115-war-room-investigation-ux/
├── plan.md              # This file
├── research.md          # Phase 0 output — R1-R6
├── data-model.md         # Phase 1 output — SafeRenderMode addition + derived view shapes
├── quickstart.md         # Phase 1 output — verification steps per user story
└── tasks.md              # Phase 2 output (/speckit-tasks — NOT generated; plan-first review, matching specs 112/113/114 this session)
```

### Source Code (repository root)

```text
libs/artifacts/src/
├── policy.ts             # MODIFIED — classifySafeRenderMode(): 'text/markdown' → new 'markdown' variant
├── types.ts               # MODIFIED — SafeRenderMode gains 'markdown'
└── policy.spec.ts         # MODIFIED — new case

apps/web/src/features/warroom/
├── ArtifactViewer.tsx     # MODIFIED (or retired — see US1 design detail) — markdown-via-sandboxed-iframe rendering
├── ArtifactCard.tsx        # NEW — inline wr-wall card (US1), reusing WidgetCard's visual idiom
├── ArtifactList.tsx        # MODIFIED — becomes a thin adapter feeding ArtifactCard into the wall, or retired
├── CanvasPanel.tsx         # MODIFIED — sub-investigation head gains the immediate artifact-count indicator (US2) + the "Other investigators" section (US3)
├── CrewFilter.tsx          # MODIFIED — chip key/identity fix (US2's discovered bug)
└── markdownToSafeHtml.ts   # NEW — the marked() call + the shared blob/iframe wiring, reused by ArtifactCard

apps/web/src/widgets/
└── projectArtifacts.ts     # Reference only — no change expected (already correctly humanActorId-scoped, research.md R4)
```

**Structure Decision**: All three user stories are confined to `apps/web/src/features/warroom/` (+ `apps/web/src/widgets/` for the new card) plus one pure-function change in the existing `libs/artifacts` shared lib. No new Nx project.

## Design detail (Phase 1)

### US1 — Markdown rendering + inline wall placement

`markdownToSafeHtml.ts` exports one function: `marked.parse(text)` → an HTML
string, fed into a blob URL and rendered through the identical
`sandbox=""` iframe JSX `ArtifactViewer.tsx` already uses for
`'sandboxed-iframe'` mode — no new sandbox configuration to design or audit.
`ArtifactCard.tsx` is a new component with `WidgetCard`'s visual shell
(rail, uppercase title, provenance footer) wrapping: the sandboxed iframe for
`'sandboxed-iframe'`/markdown content, `<pre>` for plain text, `<img>`/
`<object>` for inline images/PDF — i.e. `ArtifactViewer`'s existing per-mode
branches, relocated into an always-visible wall card instead of a
click-to-open modal. The Markdown-vs-plain-text decision reads
`artifact.contentType === 'text/markdown'` directly (research.md R2), not
solely the stored `safeRenderMode`, so historical artifacts render correctly
too.

### US2 — Immediate indicator + chip identity fix

`CanvasPanel.tsx`'s sub-investigation head (`wr-canvas-head`, currently just
the "Sub-investigation · {who}" label + back button) gains an artifact count
badge computed from `sub.artifacts.length` — already available at that point
in the component, zero new data fetch — rendered in the SAME header row, so
it is on-screen before any scrolling regardless of how many widgets that
investigator built. `CrewFilter.tsx`'s chip `key` changes from
`p.humanActorId` to `p.agentInstanceId` (assuming presence rows carry it —
confirmed by `edge.service.ts`'s `ActorRef` shape) so multiple sessions from
one person render as distinct, clickable chips (e.g. a small session-count
badge or connected-timestamp differentiator, exact visual TBD at task time);
clicking any of them still sets `subTab` to the shared `humanActorId` (US2's
own FR-006 requirement — the MERGED view is correct behavior, only the chip
list's own indistinguishability was the bug).

### US3 — Other-investigators section

`CanvasPanel.tsx`'s sub-investigation branch gains a derived list: `events
.filter(e => e.type.startsWith('edge.') && humanActorId(e) !== subTab)`,
grouped by `humanActorId` (reusing `participantName()` per group), rendered
as a visually distinct ("Other investigators found:") section within the
same view — never merging into the focused investigator's own `sub.trail`
array, so FR-007's "distinguishable from the focused investigator's own
contributions" holds by construction (a separate list, not a merged one).
`agent.*` events (the diagnosis agent's own family) are excluded by the
`edge.` prefix filter alone — no denylist needed, satisfying FR-008 for free.

## Complexity Tracking

*No violations — table omitted.*
