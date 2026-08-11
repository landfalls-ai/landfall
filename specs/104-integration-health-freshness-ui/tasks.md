---
description: "Task list for Integration Health Freshness in the UI"
---

# Tasks: Integration Health Freshness in the UI

**Input**: Design documents from `/specs/104-integration-health-freshness-ui/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included — the spec's SC-002 ("zero connections render an unqualified ✓ healthy for
a stale check") and FR-006 ("the client computes no thresholds of its own") are directly
verifiable properties of the pure derivation function, and this codebase's existing convention
(`OrgMemoryPanel.test.tsx`'s `statusTone` block) is to unit-test this class of pure helper.

**Organization**: Tasks are grouped by user story (US1/US2/US3 map to spec.md's three
priorities) so each can be implemented and verified independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)
- File paths are exact and relative to the repo root.

## Path Conventions

Frontend-only, single existing project (`apps/web`) — no backend, no new top-level directory.
All new/changed files live under `apps/web/src/features/integrations/`.

---

## Phase 1: Setup

**Purpose**: Create the new module this feature adds, with its types only (no logic yet).

- [ ] T001 Create `apps/web/src/features/integrations/health-badge.ts` and export the
  `HealthBadgeState = 'fresh' | 'stale' | 'failing' | 'never'` and `HealthBadge { state:
  HealthBadgeState; ageLabel?: string }` types exactly as specified in `data-model.md`'s "New
  derived type" section. No implementation logic in this task — types only.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared, pure derivation + presentation-lookup logic every user story's UI
wiring and tests depend on. **No user story task can start until this phase is complete** — all
four states (including `failing` and `never`, which US2/US3 test) are produced by one total
function, so the function must exist complete before any story can safely wire or test a slice
of it.

- [ ] T002 [P] In `apps/web/src/features/integrations/health-badge.ts`, implement `formatAge(ageMs: number): string`
  per `research.md` R4 / `data-model.md`'s "Age label derivation" table (`<1m ago` under a
  minute, `{n}m ago` under an hour, `{n}h ago` under a day, else `{n}d ago`), pure and taking no
  implicit clock.
- [ ] T003 In `apps/web/src/features/integrations/health-badge.ts`, implement
  `healthBadgeState(provider: Pick<Provider, 'lastHealthStatus' | 'lastHealthCheckAt' |
  'healthFreshness'>, nowMs: number): HealthBadge`, covering all four derivation rules from
  `data-model.md`'s "Derivation rules" section in this exact precedence order: (1)
  `lastHealthStatus === 'failed'` → `failing`, no age; (2) `lastHealthStatus == null` → `never`,
  no age; (3) `healthFreshness === 'fresh'` → `fresh`, `ageLabel` from `formatAge`; (4)
  `healthFreshness === 'stale'` → `stale`, `ageLabel` from `formatAge`. Depends on T002. Do not
  read or hardcode a staleness threshold — `healthFreshness` is read as given (FR-006).
- [ ] T004 [P] In `apps/web/src/features/integrations/health-badge.ts`, add the lookup tables
  `HEALTH_BADGE_TONE: Record<HealthBadgeState, Tone>` and `HEALTH_BADGE_TEXT: Record<HealthBadgeState,
  string>` per `research.md` R3's table: `fresh → 'success' / 'healthy'`, `stale → 'warning' /
  'stale'`, `failing → 'danger' / 'failing'`, `never → 'neutral' / 'not checked'`. Import `Tone`
  from `apps/web/src/ds/Chip.tsx`.

**Checkpoint**: `health-badge.ts` fully implemented and exported (types, `formatAge`,
`healthBadgeState`, tone/text lookup tables). Every user story below only adds tests and UI
wiring on top of this.

---

## Phase 3: User Story 1 - Tell a fresh check from a stale one (Priority: P1) 🎯 MVP

**Goal**: A configured connection's health badge shows its age, and a stale-but-passing
connection is visually distinct from a fresh one — closing the story's core complaint.

**Independent Test**: Render the integrations panel with one fixture provider whose
`healthFreshness` is `'fresh'` and one whose `healthFreshness` is `'stale'` (both
`lastHealthStatus: 'connected'`); confirm distinct tones and that both show an age, never a bare
"✓ healthy".

### Tests for User Story 1

- [ ] T005 [P] [US1] In `apps/web/src/features/integrations/health-badge.test.ts` (new file),
  unit-test `healthBadgeState` for the `fresh` and `stale` cases: a recent `lastHealthCheckAt`
  with `healthFreshness: 'fresh'` yields `{state: 'fresh', ageLabel: ...}`; an old one with
  `healthFreshness: 'stale'` yields `{state: 'stale', ageLabel: ...}`; also cover the
  future-timestamp / clock-skew edge case from `spec.md`'s Edge Cases (age clamps to a
  non-negative, non-nonsensical label). Also unit-test `formatAge` at its minute/hour/day
  boundaries.

### Implementation for User Story 1

- [ ] T006 [US1] In `apps/web/src/features/integrations/IntegrationsPanel.tsx`, replace the
  `CatalogCard`'s existing bare health render (today: `{provider.lastHealthStatus && <span>...✓
  healthy / ✗ failing</span>}` at `:48-50`) with a call to `healthBadgeState(provider,
  Date.now())` gated on `provider.configured` (per FR-009 — no badge at all for an unconfigured
  connection, unchanged from today), rendering a `Badge` (from `apps/web/src/ds/Badge.tsx`) with
  `tone={HEALTH_BADGE_TONE[badge.state]}` and text `{HEALTH_BADGE_TEXT[badge.state]}{badge.ageLabel
  ? ' · ' + badge.ageLabel : ''}`. Depends on T003, T004.

**Checkpoint**: Fresh vs. stale is now visually distinguishable with an age in the UI. Because
`healthBadgeState` is total (Phase 2), `failing` and `never` providers already render sensibly
here too — US2/US3 below add their own explicit test coverage for those two states rather than
new render logic.

---

## Phase 4: User Story 2 - Distinguish "stale" from "failing" (Priority: P1)

**Goal**: A failing connection is never visually confusable with a stale-but-passing one.

**Independent Test**: Render the panel with one fixture provider whose last check failed and one
whose last passing check is stale; confirm the two use different tones and different text.

### Tests for User Story 2

- [ ] T007 [P] [US2] In `apps/web/src/features/integrations/health-badge.test.ts`, unit-test that
  `lastHealthStatus: 'failed'` always yields `{state: 'failing'}` **regardless of
  `healthFreshness`'s value** (precedence rule 1 from `data-model.md` — a failed check must never
  be reported as `stale`), and assert `HEALTH_BADGE_TONE.failing !== HEALTH_BADGE_TONE.stale` and
  `HEALTH_BADGE_TEXT.failing !== HEALTH_BADGE_TEXT.stale`.
- [ ] T008 [US2] Create `apps/web/src/features/integrations/IntegrationsPanel.test.tsx` (new
  file, following `OrgMemoryPanel.test.tsx`'s `renderToStaticMarkup`-no-jsdom convention and
  mocking `../../api`) with a smoke test rendering two `CatalogCard`-shaped fixture providers
  side by side — one `stale`, one `failing` — asserting the rendered HTML contains two distinct
  badge tone classes and never the literal bare string `"✓ healthy"` for the failing fixture.
  Depends on T006.

**Checkpoint**: Stale and failing are both live in the UI and provably distinct.

---

## Phase 5: User Story 3 - See "not yet checked" as its own state (Priority: P2)

**Goal**: A configured connection with no recorded health check shows an explicit "not checked"
badge instead of no badge at all.

**Independent Test**: Render the panel with a configured fixture provider carrying no
`lastHealthStatus`/`lastHealthCheckAt`; confirm an explicit "not checked" badge renders.

### Tests for User Story 3

- [ ] T009 [P] [US3] In `apps/web/src/features/integrations/health-badge.test.ts`, unit-test that
  `lastHealthStatus: null, lastHealthCheckAt: undefined, healthFreshness: 'never'` yields
  `{state: 'never'}` with no `ageLabel`.
- [ ] T010 [US3] Extend `IntegrationsPanel.test.tsx` (from T008) with a third fixture provider
  that is `configured: true` but has never been health-checked, asserting the "not checked"
  badge (`HEALTH_BADGE_TEXT.never`) renders rather than the badge being absent from the markup.
  Depends on T008.

**Checkpoint**: All four states (`fresh`, `stale`, `failing`, `never`) are implemented, tested,
and rendered — every acceptance scenario in `spec.md` is covered.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification against the spec's success criteria and the constitution's
zero-API-change constraint.

- [ ] T011 [P] Run `pnpm nx test web` and `pnpm nx lint web`; fix any failures introduced by
  T001-T010.
- [ ] T012 Walk through `quickstart.md`'s manual smoke-test steps against a local dev stack and
  confirm: (a) FR-009 — an unconfigured connection's card is byte-identical to before this
  feature; (b) FR-007/SC-004 — `git diff` against `apps/core-api` and
  `apps/web/src/api/integrations.ts` is empty (no API/schema/contract touched by this feature).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup (T001) — BLOCKS every user story (T005-T010 all
  read from `health-badge.ts`'s exports).
- **User Stories (Phase 3-5)**: All depend on Foundational (Phase 2) completion. US1's
  implementation task (T006) is also a soft prerequisite for US2/US3's test files (T008, T010)
  since they extend the same `IntegrationsPanel.test.tsx` file T008 creates — so within this
  feature, delivery order is US1 → US2 → US3 even though the three stories are conceptually
  independent (each tests a different pair of the same four states).
- **Polish (Phase 6)**: Depends on all three user stories.

### Parallel Opportunities

- T002 and T004 can run in parallel (different concerns within the same new file, no
  interdependency — T003 depends on T002 only).
- T005, T007, T009 (all pure unit tests in `health-badge.test.ts`) can be written in parallel
  once Phase 2 lands, since they test independent branches of the same already-complete
  function.
- T011 can run in parallel with T012 (lint/test vs. manual verification).

---

## Parallel Example: Foundational Phase

```bash
# T002 and T004 touch the same new file but independent exports — safe to author in parallel,
# then merge before T003 (which needs formatAge from T002):
Task: "Implement formatAge(ageMs) in apps/web/src/features/integrations/health-badge.ts"
Task: "Implement HEALTH_BADGE_TONE/HEALTH_BADGE_TEXT lookup tables in apps/web/src/features/integrations/health-badge.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (T001) + Phase 2 (T002-T004) — the full derivation function, since it's a
   total function over all four states.
2. Complete Phase 3 (T005-T006) — fresh vs. stale distinguishable with an age in the UI.
3. **STOP and VALIDATE**: `pnpm nx test web`, then the quickstart.md manual smoke test for the
   fresh/stale case. This alone already fixes the story's headline complaint (a green tick that
   doesn't say when).

### Incremental Delivery

1. Setup + Foundational → the pure module is done and independently unit-testable.
2. US1 (T005-T006) → fresh vs. stale in the UI → demo-able.
3. US2 (T007-T008) → failing is now provably distinct from stale → demo-able.
4. US3 (T009-T010) → never-checked has its own explicit state → demo-able, closes FR-005/SC-003.
5. Polish (T011-T012) → final regression + zero-API-diff check.

## Notes

- This is a small, frontend-only feature (one new file + one edited component + two test
  files) — the task count is intentionally low rather than artificially subdivided.
- [P] tasks touch different files or independent, non-overlapping exports within
  `health-badge.ts`.
- No task in this file touches `apps/core-api` or any Prisma/migration file — that absence is
  itself the FR-007 regression gate, verified explicitly in T012.
