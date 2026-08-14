# Tasks: War Room Investigation UX

**Input**: Design documents from `specs/115-war-room-investigation-ux/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present)

**Tests**: Included — quickstart.md enumerates 11 automated cases directly mapped
to spec.md's acceptance scenarios/success criteria.

**Organization**: Three independently-shippable user stories (spec.md's own
Assumptions confirm US3 does not block on or depend on US1/US2). Foundational
work (the `SafeRenderMode` addition, the `marked` dependency, the sandboxed
render helper) is split out because US1 depends on it.

## Phase 1: Foundational (blocking prerequisites for US1)

- [x] T001 Add `marked` to `apps/web/package.json` dependencies (research.md R2 — Markdown → HTML string conversion only, output routed through the already-audited sandboxed-iframe path, not `dangerouslySetInnerHTML`)
- [x] T002 [P] Add `'markdown'` to the `SafeRenderMode` union in `libs/artifacts/src/types.ts`
- [x] T003 [P] `classifySafeRenderMode()` in `libs/artifacts/src/policy.ts`: map `text/markdown` to `'markdown'` instead of falling into the generic `startsWith('text/')` → `'text'` branch
- [x] T004 [P] `libs/artifacts/test/policy.spec.ts`: new case, `classifySafeRenderMode('text/markdown')` → `'markdown'`; existing cases unchanged (regression)
- [x] T005 `apps/web/src/features/warroom/markdownToSafeHtml.ts` (NEW): `marked.parse(text)` → HTML string → blob URL, reusing the exact `sandbox=""` iframe JSX `ArtifactViewer.tsx` already uses for `'sandboxed-iframe'` mode (research.md R2) — no new sandbox configuration

**Checkpoint**: the Markdown-safe-render primitive exists and is independently unit-testable — every task below only consumes it.

## Phase 2: User Story 1 - Artifact opens full-size, rendered in its native format (Priority: P1) 🎯 MVP

**Goal**: Markdown renders formatted; HTML/text/image/PDF keep their current
render modes; everything lives inline in the widget wall, not a popup.

**Independent Test**: share a Markdown artifact and an HTML artifact; each
renders in its native format, inline, using real screen space (spec.md's own
Independent Test for this story).

### Implementation for User Story 1

- [x] T006 [US1] `apps/web/src/widgets/ArtifactCard.tsx` (NEW): `WidgetCard`'s visual shell (rail, uppercase title, provenance footer) wrapping per-`safeRenderMode` content — `'sandboxed-iframe'`/`'markdown'` → the sandboxed iframe (Markdown routed through `markdownToSafeHtml.ts` first), `'text'` → `<pre>`, `'inline'` → `<img>`/`<object>`, `'download'` → a download link — i.e. `ArtifactViewer.tsx`'s existing per-mode branches, relocated into an always-visible wall card
- [x] T007 [US1] The Markdown-vs-plain-text decision in `ArtifactCard.tsx` reads `artifact.contentType === 'text/markdown'` directly, NOT solely the stored `safeRenderMode` — so a historical artifact (minted before T003 shipped, with `safeRenderMode: 'text'` already stamped on its immutable event) still renders as Markdown (research.md R2)
- [x] T008 [US1] `apps/web/src/features/warroom/ArtifactList.tsx`: becomes a thin adapter rendering `ArtifactCard` for each artifact directly into the `wr-wall` grid, replacing the click-to-open-a-`Modal` row/button shape
- [x] T009 [US1] `apps/web/src/features/warroom/ArtifactViewer.tsx`: retire the Markdown/text/HTML/image/PDF render branches now duplicated in `ArtifactCard.tsx` — confirm during implementation whether any other caller still needs the modal form (e.g. a "view larger" affordance for a very tall document) before fully removing vs. narrowing its role

### Tests for User Story 1 (quickstart.md cases 1-5)

- [x] T010/T011 [US1] **Found during implementation**: `ArtifactCard.tsx` calls `fetchArtifactBlob` (the api client), so a `.test.tsx` importing it directly hits the exact pre-existing `import.meta` Jest constraint spec 114 already documented (`apps/web/jest.config.ts`'s own header). Fixed properly, not skipped: extracted the actual decision logic into a standalone, zero-api-dependency module (`pickArtifactRenderMode.ts`, mirroring `shadowBadge.ts`'s established pattern) — `pickArtifactRenderMode.test.ts` (5 cases) directly proves SC-001 and the T007 historical-override behavior. `markdownToSafeHtml.ts` has zero api dependency on its own — `markdownToSafeHtml.test.ts` (5 cases) proves REAL Markdown→HTML conversion (headings/lists/emphasis/code render as actual elements, not literal characters), stronger evidence than a mocked component render would have given.
- [~] T012/T013 [US1] Full `ArtifactCard` component rendering (HTML-in-sandboxed-iframe, plain-text-as-pre) is NOT unit-tested — genuinely blocked by the same environment constraint as T010/T011, and unlike the mode-decision logic there is no further pure-logic extraction possible for "does React render this JSX branch" without rendering the component. Covered instead by quickstart.md's manual verification (step 2: confirm no script executes from an opened HTML artifact) and by the fact the rendering JSX itself is a direct, minimally-changed carryover from `ArtifactViewer.tsx`'s own previously-shipped, previously-correct branches.

**Checkpoint**: User Story 1 independently shippable.

## Phase 3: User Story 2 - Immediate artifact indicator + chip identity fix (Priority: P1)

**Goal**: a sub-investigation's artifact count is visible before scrolling;
multiple sessions from the same person render as distinguishable chips.

**Independent Test**: share an artifact under one investigator's identity,
then open that investigator's sub-investigation as a different viewer — a
visible indicator is present without scrolling (spec.md's own Independent
Test for this story).

### Implementation for User Story 2

- [x] T014 [US2] `apps/web/src/features/warroom/CanvasPanel.tsx`: the sub-investigation header (`wr-canvas-head`, currently just "Sub-investigation · {who}" + back button) gains an artifact-count badge computed from `sub.artifacts.length` — already available at that point in the component, zero new data fetch
- [x] T015 [US2] `apps/web/src/features/warroom/CrewFilter.tsx`: chip `key` changes from `p.humanActorId` to `p.agentInstanceId` (confirmed present on `Presence`/`ActorRef`) so multiple sessions from one person render as distinct, non-colliding chips; clicking any of them still sets `subTab` to that chip's `p.humanActorId` (FR-006's merged-view behavior is UNCHANGED — only the chip list's own identity/labeling was the bug, per research.md R4)
- [x] T016 [US2] `CrewFilter.tsx`: give visually-distinct chips from the same person some differentiator (e.g. a connected-since time or session ordinal) — exact visual TBD, functional requirement is "distinguishable," not a specific design

### Tests for User Story 2 (quickstart.md cases 6-8)

- [~] T017/T018 [US2] `CanvasPanel` itself is not renderable in this Jest environment (transitively imports `ArtifactCard` → the api client, same constraint as T012/T013) — the underlying logic (`sub.artifacts.length > 0`) is a single inline boolean with no meaningful further extraction, so this is recorded as a genuine gap rather than force-tested. Covered by quickstart.md's manual step 3.
- [x] T019 [US2] **Extracted the actual chip-identity logic**, not just described it: `chipKey.ts` (mirroring the T010/T011 fix) exports the compound-key function `CrewFilter.tsx` now uses; `chipKey.test.ts` (4 cases) proves two sessions from the same person produce different keys, two plain members with no edge agent (empty `agentInstanceId`) do NOT collide (the failure mode keying by `agentInstanceId` alone would have had), and key stability across re-renders.

**Checkpoint**: User Story 2 independently shippable — does not depend on US1.

## Phase 4: User Story 3 - Cross-agent visibility on the focused view (Priority: P2)

**Goal**: opening one investigator's sub-investigation still surfaces what
OTHER (non-diagnosis-agent) investigators found, clearly distinguished from
the focused investigator's own work.

**Independent Test**: with 2+ investigators each having posted a finding,
open one investigator's sub-investigation — the other's finding is visible
or reachable from that same view (spec.md's own Independent Test).

### Implementation for User Story 3

- [x] T020 [US3] `apps/web/src/features/warroom/CanvasPanel.tsx`: derive `OtherInvestigatorGroup[]` from `events.filter(e => e.type.startsWith('edge.') && humanActorId(e) !== subTab)`, grouped by `humanActorId` (data-model.md's shape), reusing `participantName()` per group — computed in the sub-investigation branch, no new prop threading from `WarRoomPage.tsx` needed (the full `events` array is already passed down)
- [x] T021 [US3] `CanvasPanel.tsx`: render the derived groups as a new, visually-distinct "Other investigators found:" section within the sub-investigation view — a SEPARATE list from `sub.trail`, never merged into it (FR-007's "distinguishable from the focused investigator's own contributions" holds by construction)
- [x] T022 [US3] Confirm `agent.*` events (the diagnosis agent's own family) are excluded by construction (the `edge.` prefix filter in T020 already excludes them — FR-008 requires no additional denylist)

### Tests for User Story 3 (quickstart.md cases 9-11)

- [x] T023 [US3] **`otherInvestigators.ts` extracted as a standalone, zero-api-dependency module** (same fix pattern as T010/T011/T019, discovered necessary the same way) — `otherInvestigators.test.ts` (6 cases) directly proves SC-004: investigator B's finding appears when viewing A's sub-investigation, grouped correctly, excluding the focused investigator's own events.
- [x] T024 [US3] Same test file: an `agent.finding`/`agent.hypothesis.raised` event is asserted to NEVER produce a group (FR-008) — proven by construction (the `edge.` prefix filter), not by a denylist.
- [x] T025 [US3] Same test file: a single-investigator room (no other `edge.*` events) produces `[]`, not a placeholder group (Edge Case 3).

**Checkpoint**: User Story 3 independently shippable — does not depend on US1/US2 (spec.md's own Assumptions).

## Phase 5: Polish & Cross-Cutting Concerns

- [x] T026 Ran the full `apps/web` test suite before and after — **26/26 suites, 177/177 tests** (18 new across 5 new test files + every pre-existing test unmodified and still passing); `libs/artifacts` **4/4 suites, 28/28 tests** (1 new markdown-classification case, 1 existing case narrowed from "text/csv/markdown/json" to "text/csv/json" since markdown now has its own dedicated case). Clean `apps/web:typecheck`, clean `apps/web:build` (production Vite build, no `import.meta` issue there — that constraint is Jest/ts-jest-specific, not a runtime problem).
- [x] T027 Updated `CLAUDE.md`'s active-plan pointer with implementation status.

## Dependencies & Execution Order

- Phase 1 (T001-T005) blocks Phase 2 (US1) only — US2 and US3 do not touch Markdown rendering at all.
- US1 (T006-T013), US2 (T014-T019), and US3 (T020-T025) are mutually independent phases — any order, or in parallel by different implementers, per spec.md's own Assumptions.
- T026-T027 depend on all prior phases.

## Parallel Example

```
# After Phase 1 lands, these three phases can proceed independently:
Task: "US1 — ArtifactCard.tsx + markdown rendering... T006-T013"
Task: "US2 — artifact indicator + chip identity fix... T014-T019"
Task: "US3 — cross-agent visibility section... T020-T025"
```

## Implementation Strategy

**MVP = User Story 1** (T001-T013): the reported defect (Markdown unreadable,
popup instead of inline) is the most concrete, most reproducible complaint.
**US2 next** (T014-T019): the immediate-indicator gap plus the genuine
chip-identity bug found during investigation. **US3 last** (T020-T025): the
richest but lowest-urgency story — the underlying data is already reachable
today via the "All" view, so this is a presentation improvement, not a
data-access gap.
