---
description: "Task list for 639-incident-classification"
---

# Tasks: Incident classification — security vs. infra/app "color"

**Input**: Design documents from `specs/639-incident-classification/` (spec.md, plan.md,
research.md, data-model.md, contracts/incident-category-read-contract.md, quickstart.md) — all
post senior-design-review revision (2026-09-10, 5 must-fix/5 should-fix/6 nits, all fixed).

**Tests**: Included — the spec's Success Criteria and the review's must-fix findings (especially
M4) are only verifiable with regression coverage, and quickstart.md §8 explicitly enumerates the
required tests.

**Organization**: Tasks are grouped by user story (US1 = auto-suggestion at trigger-ingest time,
US2 = the visible badge + human override), preceded by Setup/Foundational phases the contracts
package work belongs to (both stories depend on the vocabulary + event types existing first).

**Status**: All tasks below are already implemented and checked off — this file was generated
after implementation (the review's fixes were made directly, then this task breakdown recorded
what was built) rather than before it, per the operator's continue-in-one-pass instruction. Every
task lists the file(s) it touches so a reviewer can verify each checkbox against a real diff.

## Phase 1: Setup

- [X] T001 Confirm next Prisma migration number (`0060`) and reserve it: `libs/persistence/prisma/migrations/0060_incident_category/`

## Phase 2: Foundational (blocking prerequisites for both user stories)

**Purpose**: The classification vocabulary, event types, and Prisma columns both user stories
depend on.

- [X] T002 [P] Create `IncidentCategory` vocabulary + `TRIGGER_SOURCE_CATEGORY_MAP` +
      `suggestCategoryForSource` in `libs/contracts/src/incident-category.ts`
- [X] T003 [P] Add `category.suggested` to `TRIGGER_EVENT_TYPES` + `CategorySuggestedPayloadSchema`
      in `libs/contracts/src/trigger-events.ts`
- [X] T004 [P] Add `category.changed` to `HUMAN_ONLY_EVENT_TYPES` + `CategoryChangedPayloadSchema`
      in `libs/contracts/src/dto/incidents.ts`
- [X] T005 Export the new `incident-category` module from `libs/contracts/src/index.ts`
- [X] T006 [P] Add `Incident.category`/`Incident.categoryConfirmed` columns to
      `libs/persistence/prisma/schema.prisma` and migration
      `libs/persistence/prisma/migrations/0060_incident_category/migration.sql`
- [X] T007 [P] Add `category`/`categoryConfirmed` to `IncidentState` + `emptyState()`, the
      `readCategory` fold guard (M4), and the `category.suggested`/`category.changed` `applyEvent`
      cases in `apps/core-api/src/incidents/incident-events.ts`
- [X] T008 [P] Regression tests for T007's fold (asymmetric suggestion, human-decision override,
      cross-field independence, and the M4 malformed-payload no-op cases) in
      `apps/core-api/src/incidents/incident-events.spec.ts`
- [X] T009 [P] Update the hardcoded exhaustive `HUMAN_ONLY_EVENT_TYPES` list assertion (M2) in
      `libs/contracts/test/human-only-events.spec.ts`
- [X] T010 [P] Contract test for the mapping table (every `TRIGGER_SOURCES` member exercised) in
      `libs/contracts/test/incident-category.spec.ts`

**Checkpoint**: Vocabulary, event types, and Prisma columns exist and fold correctly — both user
stories can now be implemented.

---

## Phase 3: User Story 1 — A new incident carries an honest, auto-suggested classification (Priority: P1) 🎯 MVP

**Goal**: An incident opened from a mapped trigger source carries an auto-suggested `category` the
moment it exists; an incident from an unmapped source, or hand-declared, is honestly unclassified.

**Independent Test**: Trigger incidents from several sources (Sentry, CloudWatch, an
unmapped/internal source) via the existing multi-source ingest path, read each incident's state,
and confirm the classification matches (or is `null`).

### Implementation for User Story 1

- [X] T011 [US1] Seed `category.suggested` (non-fatal, S3) inside `TriggersService.ingest()` in
      `apps/core-api/src/triggers/triggers.service.ts`, immediately after the existing
      `severity.proposed` append
- [X] T012 [US1] Extend `IncidentView`, `toIncidentView` (M1 — the actual missing consumer),
      `listIncidents`'s Prisma `select`, and `refreshProjections`'s write in
      `apps/core-api/src/incidents/incidents.service.ts` so `category`/`categoryConfirmed` reach
      every response `IncidentView` backs

**Checkpoint**: `GET .../state`, `GET .../incidents`, and `POST .../incidents` all carry accurate
`category`/`categoryConfirmed` — User Story 1 is independently verifiable via the API alone, no UI
needed (matches spec.md's own Independent Test).

---

## Phase 4: User Story 2 — A responder sees the classification at a glance, and can confirm or correct it in one action (Priority: P1)

**Goal**: The war-room header and the incident list both show a visually distinct classification
badge (unclassified / suggested-unconfirmed / confirmed — M3's text-prefix treatment), and a
responder can confirm or override it in one action, recorded on the timeline.

**Independent Test**: Open an incident with an auto-suggested category, confirm both surfaces show
the right badge state, exercise the override control, confirm the badge updates and the timeline
records actor/timestamp/before/after.

### Implementation for User Story 2

- [X] T013 [P] [US2] Add `category`/`categoryConfirmed` to `Incident` and
      `IncidentState.state` + `setIncidentCategory()` in `libs/warroom-ui/src/api/incidents.ts`
- [X] T014 [P] [US2] Create the label map + option list in
      `libs/warroom-ui/src/lib/incidentCategoryLabel.ts` (M1 correction: lives in `libs/warroom-ui`,
      not `apps/web`, since `CategoryBadge` — a shared component — needs it)
- [X] T015 [P] [US2] Unit test for T014 in `libs/warroom-ui/src/lib/incidentCategoryLabel.test.ts`
- [X] T016 [US2] Create `CategoryBadge` (M3 — text-prefix "Suggested: " treatment, no `Badge`/`Tone`
      variant) in `libs/warroom-ui/src/warroom/CategoryBadge.tsx` (depends on T014)
- [X] T017 [P] [US2] Component test for T016's three visual states in
      `libs/warroom-ui/src/warroom/CategoryBadge.test.tsx`
- [X] T018 [US2] Create `useCategoryOverride` hook in
      `libs/warroom-ui/src/warroom/hooks/useCategoryOverride.ts` (depends on T013)
- [X] T019 [US2] Create `CategoryOverrideControl` in
      `libs/warroom-ui/src/warroom/CategoryOverrideControl.tsx` (S4: mirrors `ResolveControl.tsx`
      and `StageControl.tsx`; depends on T014, T018)
- [X] T020 [P] [US2] Component test for T019 in
      `libs/warroom-ui/src/warroom/CategoryOverrideControl.test.tsx`
- [X] T021 [US2] Export `CategoryBadge`/`categoryTone`/`CategoryOverrideControl`/
      `useCategoryOverride`/the label-map module from `libs/warroom-ui/src/index.ts`
- [X] T022 [US2] Add `category`/`categoryConfirmed`/`categorySlot` props to `WarRoomHeaderProps`
      (N3: export the interface) and render `CategoryBadge` in
      `libs/warroom-ui/src/warroom/WarRoomHeader.tsx` (depends on T016, T021)
- [X] T023 [P] [US2] New describe block for the classification badge/slot in
      `libs/warroom-ui/src/warroom/WarRoomHeader.test.tsx`
- [X] T024 [US2] Add `category`/`categoryConfirmed` to `IncidentMeta` in
      `libs/warroom-ui/src/warroom/hooks/useIncidentMeta.ts` (M1 — the actual data source
      `WarRoomHeader` reads from; without this the badge is permanently `undefined` regardless of
      every backend fix)
- [X] T025 [US2] Compose `meta.category`/`meta.categoryConfirmed` into `WarRoomHeader` and wire
      `categorySlot`/`useCategoryOverride` in `apps/web/src/pages/WarRoomPage.tsx` (depends on
      T021, T022, T024)
- [X] T026 [US2] Render `CategoryBadge` (imported from `@landfall/warroom-ui`) in `IncidentRow` in
      `apps/web/src/pages/OrgDashboardPage.tsx` (depends on T021; badge always renders, including
      unclassified, per spec.md Acceptance Scenario 2.3)

**Checkpoint**: Both surfaces show the badge; the override control confirms or changes the
classification in one action; the change is on the timeline. Full feature (both user stories) is
end-to-end functional.

---

## Phase 5: Polish & documentation

- [X] T027 [P] Rewrite `contracts/incident-category-read-contract.md` to be airtight for #640/#641
      (M4/M5 resolution: `category` typed `string | null` everywhere, `categoryConfirmed`'s
      invariant stated as fold-enforced not conventional, S1/S2/S5 scope calls stated explicitly)
- [X] T028 [P] Update `data-model.md`, `research.md`, `spec.md` with the review's fixes inline
      (M1-M5, S1-S5, N1-N6 all marked at their point of relevance)
- [X] T029 [P] Update `plan.md`'s file list and Integration DoD table (S1's reasoned item-2 entry)
      to match what was actually built

---

## Dependencies

- Phase 2 (Foundational) blocks both Phase 3 (US1) and Phase 4 (US2) — the vocabulary/event
  types/columns must exist first.
- Phase 3 (US1) and Phase 4 (US2) are independently testable once Phase 2 is done — US1 is
  API-only (no UI dependency), US2 depends on US1's data existing to have something to render, but
  its own component work (T013-T023) has no code dependency on T011/T012 beyond needing real data
  to manually exercise end-to-end.
- Phase 5 (Polish) has no code dependency — it is documentation, done alongside implementation in
  practice.

## Implementation strategy

**MVP = Phase 1 + 2 + 3 (User Story 1)**: an incident's classification exists, is auto-suggested
correctly, and is readable through the general-purpose state/list surfaces — this alone satisfies
FR-001 through FR-005 and is independently verifiable via API calls with no UI change, and is what
the published read contract promises to #640/#641 regardless of whether the UI ships in the same
PR. Phase 4 (User Story 2) is the visible/actionable half (FR-006 through FR-011) and was
implemented in the same PR here, but could ship as a fast-follow if ever needed.
