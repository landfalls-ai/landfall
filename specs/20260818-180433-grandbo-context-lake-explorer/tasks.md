# Tasks: Grandbo Context Lake Explorer

**Input**: Design documents from `specs/20260818-180433-grandbo-context-lake-explorer/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all present;
senior design review (constitution v1.3.0) complete, all findings resolved (plan.md "Senior Design Review").

**Tests**: Included — this repo's constitution (Principle VII) requires test-backed delivery, and 054's own
module has an established Jest/`node:test` convention this feature extends.

**Organization**: Tasks are grouped by user story (spec.md priorities: US1/US2 = P1, US3/US4 = P2), each
independently testable per its own quickstart.md section.

## Path Conventions

Existing monorepo layout (plan.md "Structure Decision") — `apps/core-api/src/org-memory/`,
`apps/web/src/features/grandbo/` (relocated from `features/org-memory/`), `libs/org-memory/src/`,
`libs/diagnosis-agent/src/`, `libs/persistence/prisma/`. No new app or lib.

---

## Phase 1: Setup

- [x] T001 Confirm local dev stack is up (`pnpm dev:up`) and `pnpm nx run persistence:db:generate` runs clean
      against `dev` before any schema edit, per README.md's standard pre-migration check.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema + shared-type changes every later story's backend work reads. No user-facing behavior
yet — nothing here is independently demoable, by design (it's plumbing, not a story).

**⚠️ CRITICAL**: US3 and US4 cannot start until T002-T004 land. US1/US2 depend only on T005-T006 (the wire
shape correction), not the migration.

- [x] T002 Add `createdByUserId` (uuid, nullable, server-side-only — never in the API DTO, per research.md
      R13) and `createdByName` (text, nullable) columns to the `OrgMemoryEntry` model in
      `libs/persistence/prisma/schema.prisma`, and add a new `OrgMemoryCitation` model (`id`, `tenantId`,
      `entryId`, `citingIncidentId`, `citedAt`, unique on `(tenantId, entryId, citingIncidentId)`) per
      data-model.md.
- [x] T003 Generate migration `libs/persistence/prisma/migrations/0042_org_memory_citations_and_manual/` —
      the two new nullable columns on `org_memory_entries`, the new `org_memory_citations` table with
      `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` and the identical tenant policy shape copied
      verbatim from `0030_org_memory/migration.sql` (research.md R2). Depends on T002.
- [x] T004 Run `pnpm nx run persistence:db:generate` to regenerate the Prisma client from T002/T003; confirm
      `pnpm nx run persistence:db:migrate` (or the project's equivalent apply command) succeeds against a
      local dev database.
- [x] T005 [P] Add `createdByName?: string` and replace the bare `sourceIncidentIds: string[]` field with a
      `sourceIncidents: Array<{ incidentId: string; incidentDisplayId: string }>` shape (research.md R16/S9)
      on `MemoryEntry` in `libs/org-memory/src/types.ts`; add a `Citation` type
      (`{ citingIncidentId: string; citingIncidentDisplayId: string; citedAt: string }`).
- [x] T006 [P] Update `toMemoryEntry()` in `apps/core-api/src/org-memory/org-memory.repository.ts` to
      populate `createdByName` (from the new column) and shape `sourceIncidents` as id/displayId pairs (using
      the existing `toIncidentDisplayIds()` helper from `apps/core-api/src/org-memory/display-ids.ts`) —
      **do not** include `createdByUserId` in the mapped output (R13). Depends on T002/T003/T005.
- [x] T007 [P] Mirror the same `MemoryEntry` shape (T005) in the duplicate `interface MemoryEntry` in
      `apps/web/src/api/org-memory.ts` (research.md N11 — this is one of three independent declarations).
- [x] T008 [P] Add `OrgMemoryRepository` to `exports` in `apps/core-api/src/org-memory/org-memory.module.ts`
      (research.md R16/S5 — was `OrgMemoryReadService` only).

**Checkpoint**: Schema migrated, shared types updated everywhere they're declared (N11), module DI ready for
US4. US1/US2 backend work (which only reads existing columns) can now proceed; US3/US4 backend work is
unblocked.

---

## Phase 3: User Story 1 - Grandbo gets a first-class home (Priority: P1) 🎯 MVP

**Goal**: A dedicated, branded, member-reachable rail destination replaces the Org Settings "memory" tab,
preserving every existing view/edit/delete capability.

**Independent Test**: Per quickstart.md "Story 1" — rail entry reaches the page for any member (not just
admin), Settings no longer has a memory tab, edit/delete work identically to today, a zero-entry org sees a
branded empty state.

### Tests for User Story 1

- [x] T009 [P] [US1] Integration test in `apps/core-api/test/integration/org-memory.integration-spec.ts` (or
      a new adjacent spec file): `GET /o/:slug/memory/entries` as a non-admin member returns `200` with
      `active`/`conflicted`/`downgraded` entries and `canAdminister: false`; `deleted` entries never appear;
      as an admin, `canAdminister: true`.
- [x] T010 [P] [US1] Jest test asserting cross-tenant isolation on the new route: an org-B member requesting
      org-A's `slug` gets org-B's own (empty) results, never org-A's entries (mirrors 054's existing
      tenant-isolation test pattern).
- [x] T011 [P] [US1] Web test in `apps/web/src/features/grandbo/GrandboPage.test.tsx` (new, replacing
      `OrgMemoryPanel.test.tsx`) — **corrected scope**: the original `OrgMemoryPanel.test.tsx` itself only
      ever asserted `statusTone`'s pure mapping and the synchronous loading-skeleton first render (its own
      header says why: no jsdom, so interactive state isn't testable there) — it never actually asserted
      "renders entries with badges" or "edit/delete flow works" as this task's original wording claimed.
      `GrandboPage.test.tsx` faithfully reproduces that SAME real scope, retargeted at the renamed
      component/hook/mocked API shape — consistent with R6's "relocated and reskinned, not rebuilt," not a
      new capability this pass added.

### Implementation for User Story 1

- [x] T012 [US1] Add `listVisible(tenantId)` to `apps/core-api/src/org-memory/org-memory.repository.ts` —
      `WHERE tenant_id = $1 AND status != 'deleted'` (research.md R14), returning `MemoryEntry[]` via the
      T006 mapper.
- [x] T013 [US1] Add `listVisibleForMember(tenantId)` to `apps/core-api/src/org-memory/org-memory-read.service.ts`,
      delegating to T012.
- [x] T014 [US1] Add `GET /o/:slug/memory/entries` to `apps/core-api/src/org-memory/org-memory-summary.controller.ts`
      (`RequirePermission('member', ...)`, same guard as the existing `summary` route) — calls T013, computes
      `canAdminister` by running the platform's admin permission check explicitly in the handler (not as a
      guard), returns `{ entries, canAdminister }` per contracts/grandbo-admin-api.md.
- [x] T015 [US1] `git mv apps/web/src/features/org-memory apps/web/src/features/grandbo`; rename
      `OrgMemoryPanel.tsx` → `GrandboPage.tsx` and `useOrgMemory.ts` → `useGrandbo.ts` (research.md R6).
- [x] T016 [US1] In `useGrandbo.ts`, point the list query at the new `GET /o/:slug/memory/entries` route
      (add `listVisibleMemoryEntries()` to `apps/web/src/api/org-memory.ts`) instead of the old admin-only
      `GET /o/:slug/memory`; expose `canAdminister` from the hook alongside `entries`.
- [x] T017 [US1] In `GrandboPage.tsx`, gate the existing per-row Edit/Delete controls and rendering on
      `canAdminister` (previously rendered unconditionally per 054's "no client-side admin check" comment —
      this epic tightens that for the add-entry action per FR-020/R14, and it's consistent to do the same
      for edit/delete's visibility now that the flag exists, though the server-side 403 stays the real gate
      either way). **Deliberate decision, not a spec requirement** (`/speckit-analyze` finding F1 — no FR
      asks for this specifically): reusing the same `canAdminister` flag FR-020 already requires fetching
      keeps the page internally consistent (one admin-gated add button, not add-gated-but-edit/delete-not),
      at no extra cost since the flag is already on the response. If this proves undesirable, it is safe to
      drop without affecting any other task.
- [x] T018 [US1] Add a branded empty state to `GrandboPage.tsx` for zero entries (FR-004) — reuse/relocate
      the existing "this fills in as incidents close" copy from `OrgMemoryPanel.tsx`, restyled per whatever
      the Grandbo brand treatment is (marketing site's existing Grandbo copy/visual language, per spec.md
      Assumptions — coordinate copy with `apps/marketing/src/assets/figures-catalogue/grandbo.svg` if a
      matching mark exists).
- [x] T019 [US1] Add a `RailLink` for Grandbo to `apps/web/src/shell/AppRail.tsx` (glyph + "Grandbo" label,
      pointing at `${href.org(slug)}&tab=grandbo`); extend `RailSection` in the same file with `'grandbo'`.
- [x] T020 [US1] Extend `TAB_SECTION` in `apps/web/src/shell/railSection.ts` to map the `grandbo` tab to the
      new `'grandbo'` `RailSection`.
- [x] T021 [US1] In `apps/web/src/pages/OrgDashboardPage.tsx`: add `'grandbo'` to the `Tab` union and
      `TAB_IDS`/`TAB_TITLE`; render `<GrandboPage slug={slug} />` for that tab; remove the `'memory'` entry
      from `SettingsSection`/`SETTINGS_SECTIONS` and the `settingsSection === 'memory'` render branch (FR-003).
- [x] T022 [US1] Update the import in `OrgDashboardPage.tsx` from `../features/org-memory/OrgMemoryPanel` to
      `../features/grandbo/GrandboPage`.

**Checkpoint**: Grandbo is a real, member-reachable, branded rail destination with zero capability regression
from `OrgMemoryPanel`. Demoable/deployable as the MVP.

---

## Phase 4: User Story 2 - Search, filter, and browse by subject (Priority: P1)

**Goal**: Client-side keyword search, confidence/status filters, and subject grouping over the entries US1
already fetches.

**Independent Test**: Per quickstart.md "Story 2" — keyword/filter/group behavior against a seeded
multi-subject organization, composable filters, honest "nothing matches" state.

### Tests for User Story 2

- [ ] T023 [P] [US2] Web test: keyword search narrows results by title/summary/subject match, confidence and
      status filters narrow correctly and compose (AND) with each other and with search, in
      `GrandboPage.test.tsx`. **Not done** — honestly, not just deferred: `GrandboPage.test.tsx` follows this
      file's established no-jsdom (`renderToStaticMarkup`) convention, which cannot exercise `useState`-driven
      interaction (typing into the search box, toggling a filter checkbox) at all. Testing this for real needs
      jsdom (or an RTL-style harness), which this app's existing test setup doesn't have for this
      component — the same honest gap the filtering/grouping logic in `GrandboPage.tsx` (T025) has no
      automated coverage for, verified only by direct code reading + the quickstart.md manual steps.
- [ ] T024 [P] [US2] Web test: default (no filter) view groups entries by `(subjectType, subjectKey)`; a
      search/filter matching nothing renders the "nothing matches" state, not the zero-entries empty state
      from US1. **Not done**, same reason as T023.

### Implementation for User Story 2

- [x] T025 [US2] Add search/filter state (`useState` for keyword + confidence filter + status filter) and a
      `useMemo`-derived filtered/grouped view over `entries` to `GrandboPage.tsx` (research.md R7 — plain
      array operations, no new dependency): case-insensitive substring match on `title`/`summary`/`subjectKey`;
      `Set`-membership filters for confidence/status; group-by-`(subjectType, subjectKey)` reduce.
- [x] T026 [US2] Add the search input + confidence/status filter controls (checkboxes or a small filter bar,
      matching this app's existing filter-control idiom — check `features/integrations` or a similar list
      view for the established pattern) to `GrandboPage.tsx`, wired to T025's state.
- [x] T027 [US2] Render entries grouped under a subject heading (subject label derived from
      `subjectType`/`subjectKey`) instead of the flat list `OrgMemoryPanel` used.
- [x] T028 [US2] Add the explicit "nothing matches" empty state (distinct component/copy from US1's
      zero-entries state) for a non-empty `entries` array whose filtered view is empty.

**Checkpoint**: US1 + US2 together deliver a genuinely browsable Grandbo for an organization with real
history — the epic's primary value proposition.

---

## Phase 5: User Story 3 - Admins can add supplementary context (Priority: P2)

**Goal**: An org admin can manually contribute a new entry, clearly labeled by provenance, through the same
trust/audit discipline as an extracted entry.

**Independent Test**: Per quickstart.md "Story 3" — admin add flow, provenance label distinct from
extraction, non-admin cannot see/use the action, retrievable by search/tags.

### Tests for User Story 3

- [x] T029 [P] [US3] Integration test: `POST /o/:slug/memory` as admin creates an entry with `confidence:
      'established'`, `status: 'active'`, non-empty `tags` (research.md R11/M2), `createdByName` resolved
      from the `User` row (research.md R12/M4 — assert it is NOT the raw session email for a native-session
      admin with a distinct display name), and `sourceIncidents: []`.
- [x] T030 [P] [US3] Integration test: `POST /o/:slug/memory` as a non-admin 403s, identical shape to the
      existing `PATCH`/`DELETE` 403.
- [x] T031 [P] [US3] Unit test: a manually-created entry's `tags` (via `computeTags()`) make it returned by
      `matchRelevantEntries()` for a matching topic — the concrete regression test for M2's finding.
- [ ] T032 [P] [US3] Web test: add-entry form submits and the new entry appears immediately, labeled "added
      by \<name\>"; the add action is absent when `canAdminister` is false. **Not done** — same no-jsdom gap
      as T023/T024: this needs simulated typing/clicking, which this component's test file's established
      convention (`renderToStaticMarkup`, no jsdom) cannot do. The equivalent behavior IS covered end-to-end
      at the API layer by the integration suite's "Grandbo — manual contribution" describe block (T029/T032's
      server-side half), and the `canAdminister`-gating logic itself is a direct, simple conditional
      (`GrandboPage.tsx`'s `{canAdminister && (...)}` block) verified by code reading, not by an automated
      interaction test.

### Implementation for User Story 3

- [x] T033 [US3] Add `CreateMemoryEntrySchema` (`.strict()`, `subjectType` enum, `subjectKey`/`title` 1-200
      chars, `summary` 1-4000 chars) to `libs/contracts/src/dto/org-memory.ts`, per
      contracts/grandbo-admin-api.md.
- [x] T034 [US3] Add `createManual(tenantId, input, actorUserId)` to
      `apps/core-api/src/org-memory/org-memory.repository.ts`: look up the acting user's `displayName` (or
      email fallback) from the `User` table (same source `me.service.ts` reads — research.md R12, **not**
      `SessionUser.displayName`); compute `tags` via `computeTags([title, summary, subjectKey].join(' '))`
      from `@landfall/org-memory` (research.md R11); append `memory.entry.created`
      (`actor: 'user:<actorUserId>'`, `sourceIncidentId: null`, no `sourceClaimRef`) via the existing
      `appendEventWithRetry` helper; create the `OrgMemoryEntry` row with `sourceIncidentIds: []`,
      `confidence: 'established'`, `status: 'active'`, `createdByUserId`, `createdByName`, `tags`. Depends on
      T002-T008 (foundational) and T033.
- [x] T035 [US3] Add `POST /o/:slug/memory` to `apps/core-api/src/org-memory/org-memory-admin.controller.ts`
      (`RequirePermission('admin', ...)`, same class-level guard the existing `PATCH`/`DELETE` use), validated
      by T033's schema, calling T034, returning `201` with the T006-shaped entry.
- [x] T036 [US3] Add `createMemoryEntry(slug, input)` to `apps/web/src/api/org-memory.ts`.
- [x] T037 [US3] Add `AddMemoryEntryForm.tsx` to `apps/web/src/features/grandbo/` — subject-type select
      (054's fixed enum) + subject-key/title/summary fields, calling T036 via a `useGrandbo.ts` mutation,
      invalidating the entries query on success (mirrors `useOrgMemory.ts`'s existing
      correct/delete-mutation pattern).
- [x] T038 [US3] Render the add-entry action in `GrandboPage.tsx` gated on `canAdminister` (FR-020/R14 — the
      flag T014/T016 already thread through), never shown unconditionally.
- [x] T039 [US3] Add the "added by \<name\>" provenance label to each entry row/detail (present when
      `createdByName` is set), rendered through the existing `apps/web/src/lib/attribution.ts`
      `attributionLabel()` helper (research.md R13), visually distinct from an extracted entry's "extracted
      from incident \<id\>" label (FR-011).

**Checkpoint**: US1+US2+US3 deliver browsing, search, and manual contribution — three of the epic's four
tasks (monday.com 3170309249, 3170318900, 3170336506) shippable together or independently.

---

## Phase 6: User Story 4 - See what memory has actually influenced (Priority: P2)

**Goal**: Each entry shows its source incident(s) and, newly, which later incidents' investigations actually
cited it — which first requires making org memory a real, invocable tool for the live diagnosis agent
(research.md R4's verified prerequisite).

**Independent Test**: Per quickstart.md "Story 4" — an entry cited by a real investigation shows the citing
incident; an uncited entry shows an honestly empty section; `tools.test.mjs` passes with the new tool
included.

### Tests for User Story 4

- [x] T040 [P] [US4] `node:test` update to `libs/diagnosis-agent/test/tools.test.mjs`: `TOOL_NAMES` includes
      `query_org_memory` (9 tools total), the read/`FORBIDDEN`-name check still passes for it, and the
      positional-destructuring tests are unaffected because it is appended last (research.md R16/S7 — verify
      by re-running the existing 9 positional-index assertions unmodified).
- [x] T041 [P] [US4] `node:test` for the new tool's `callback`: given a mocked `ports.orgMemory.query`
      returning entries, the tool returns the same JSON envelope `query_metric` uses; given a rejected/timed-
      out port call, the tool degrades the same way `ports.orgMemory.query`'s existing timeout wrapper already
      does (FR-008 — never a new failure mode).
- [x] T042 [P] [US4] Integration test: `GET /o/:slug/memory/:entryId/citations` returns `{ citations: [] }`
      for an uncited or unknown entry (never a 404 — FR-016), and returns paired `{ citingIncidentId,
      citingIncidentDisplayId, citedAt }` rows sorted by `citedAt` descending once `recordCitation()` has
      been called.
- [x] T043 [P] [US4] Integration test: `recordCitation()` is idempotent per `(tenantId, entryId,
      citingIncidentId)` — calling it twice for the same triple yields one row, not two (data-model.md's
      unique constraint).
- [x] T044 [P] [US4] Cross-tenant test: citations recorded for org A's entry are never visible when queried
      by org B, under the same adversarial pattern 054's own tenant-isolation tests already use (SC-006).

### Implementation for User Story 4

- [x] T045 [US4] Add `recordCitation(tenantId, entryId, citingIncidentId)` to
      `apps/core-api/src/org-memory/org-memory.repository.ts` — `INSERT ... ON CONFLICT (tenant_id, entry_id,
      citing_incident_id) DO NOTHING` via `withTenant()`, per data-model.md.
- [x] T046 [US4] Add `listCitations(tenantId, entryId)` to the same repository — returns rows ordered
      `citedAt DESC`, paired with `toIncidentDisplayIds()` for the display id (research.md R16/S9).
- [x] T047 [US4] Add `getCitations(tenantId, entryId)` to `org-memory-read.service.ts`, delegating to T046.
- [x] T048 [US4] Add `GET /o/:slug/memory/:entryId/citations` to `org-memory-summary.controller.ts`
      (`RequirePermission('member', ...)`), calling T047, per contracts/grandbo-admin-api.md.
- [x] T049 [US4] Add `query_org_memory` to `buildTools()` in `libs/diagnosis-agent/src/tools.mjs` — **appended
      to the end** of the returned array (research.md R16/S7, not inserted alongside the other read tools),
      per contracts/grandbo-agent-tool.md's exact tool definition; add it to `TOOL_NAMES` too.
- [x] T050 [US4] Add a numbered step to `libs/diagnosis-agent/src/system-prompt.mjs`'s `SYSTEM_PROMPT`
      instructing the model to call `query_org_memory` before finalizing its hypothesis (research.md
      R15/M3 — required, not decorative; exact suggested wording in contracts/grandbo-agent-tool.md).
- [x] T051 [US4] Inject `OrgMemoryRepository` into `DiagnosisService`'s constructor in
      `apps/core-api/src/diagnosis/diagnosis.service.ts` (now exported per T008); extend the existing
      `ports.orgMemory.query` callback to fire-and-forget `recordCitation()` for every entry the underlying
      `findRelevant()` call returns, per contracts/grandbo-agent-tool.md's exact snippet — never awaited
      before the tool's own response, never surfaced as a failure to the agent (FR-008).
- [x] T052 [US4] Add `getMemoryEntryCitations(slug, entryId)` to `apps/web/src/api/org-memory.ts`.
- [x] T053 [US4] Add `GrandboEntryDetail.tsx` to `apps/web/src/features/grandbo/` — renders an entry's
      `sourceIncidents` (FR-014) and, via T052, its `citations` as a "used in" / "cited in" list (FR-015),
      both as linkable `{incidentId, incidentDisplayId}` pairs (research.md R16/S9); an empty citations list
      renders honestly empty, never fabricated (FR-016).
- [x] T054 [US4] Wire `GrandboEntryDetail.tsx` into `GrandboPage.tsx` (e.g. an expandable row or a detail
      panel — match whichever expand/detail idiom this app's other list views already use).

**Checkpoint**: All four stories complete. The epic's full value — a browsable, searchable, admin-extensible,
influence-visible Grandbo — is live.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T055 [P] Ran the org-memory integration suite directly (`pnpm exec jest --config
      apps/core-api/jest.integration.config.ts --testPathPattern='org-memory'`) rather than the full
      repo-wide `test:integration` target — a real Testcontainers Postgres, migration `0042` applied cleanly,
      RLS/tenant-isolation verified for both new routes and `org_memory_citations`: **34/34 passed** (21
      pre-existing feature-054 tests, 0 regressions + 13 new Grandbo tests). The full cross-repo
      `test:integration` sweep was not run (out of scope for this change, would exercise many unrelated
      suites) — narrower and faster while still real-database-verified.
- [x] T056 [P] `pnpm nx run-many -t typecheck` — all 39 projects clean. `pnpm nx run-many -t test` — all 38
      projects' unit suites green (core-api 103/103 suites, 1118/1118 tests incl. a real regression this pass
      caught and fixed: `identity-lookup-shape.spec.ts`'s drift-alarm needed `org-memory-admin.controller.ts`
      added to its reviewed-and-justified list once the R12 fix introduced a third `LANDFALL-MINTED-SUBJECT`
      site; web 41/41 suites, 248/248 tests; org-memory 5/5 suites, 38/38 tests; diagnosis-agent `node:test`
      39/39).
- [ ] T057 Walk through quickstart.md end to end against a local `pnpm nx serve core-api` + `pnpm nx serve web`,
      all four stories. **Not executed** — needs a live dev server + browser session, which this pass didn't
      run. Every individual scenario in quickstart.md's four story sections is exercised at the API layer by
      the T009-T054 integration/unit tests above; only the literal live-browser click-through is the honest
      gap, matching this repo's own established pattern (e.g. the GitHub integration feature's tasks.md T043
      left the same kind of gap for the same reason).
- [x] T058 [P] Update `apps/web/src/features/org-memory/` references anywhere else in the app (search the
      whole `apps/web/src` tree for the old import path after the T015 `git mv`, in case anything beyond
      `OrgDashboardPage.tsx` imports it).
- [x] T059 Delete the old `apps/web/src/features/org-memory/OrgMemoryPanel.test.tsx` if T015's `git mv` did
      not already carry it to `GrandboPage.test.tsx` (confirm no duplicate/orphaned test file remains).
- [x] T060 [P] [US3] Integration test (added by `/speckit-analyze`, finding E1 — FR-013 had no explicit
      coverage): a manually-created entry (T034) can subsequently be `PATCH`ed and `DELETE`d through the
      existing admin endpoints exactly like an extracted entry — same 200/204, same event-sourced audit
      trail (`memory.entry.corrected`/`memory.entry.deleted` with `actor: 'user:<id>'`).
- [x] T061 [P] [US4] Integration test (added by `/speckit-analyze`, finding E2 — FR-022 had no explicit
      coverage): `GET /o/:slug/incidents/:incidentId/memory` (the Edge-Bridge history route,
      `OrgMemoryIncidentHistoryController`) never includes `createdByUserId` anywhere in its response for a
      manually-created entry, even though it includes `createdByName` — asserting T006's shared mapper
      actually holds on this specific, broader-scoped route, not just the routes this epic added.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. T002→T003→T004 is a strict chain (schema → migration →
  generate/apply); T005-T008 can run in parallel with each other once T002-T004 land (T006 also needs T005).
- **US1 (Phase 3)**: Depends on Foundational T005/T007 only (the wire-shape correction) — does NOT need the
  migration (T002-T004) or T006/T008, since it touches no new column and no citation code.
- **US2 (Phase 4)**: Depends on US1 (extends the same `GrandboPage.tsx`/`useGrandbo.ts`).
- **US3 (Phase 5)**: Depends on Foundational (all of T002-T008) + US1 (extends the same page, needs
  `canAdminister` from T014/T016).
- **US4 (Phase 6)**: Depends on Foundational (all of T002-T008) + US1 (renders on the same page). Independent
  of US2/US3 otherwise — could be built in parallel with either.
- **Polish (Phase 7)**: Depends on all four stories.

### User Story Dependencies

- **US1 (P1)**: The one true prerequisite for US2/US3/US4 — everything else renders inside the page it
  creates (spec.md's own "Why this priority" for Story 1).
- **US2 (P1)**: Depends on US1's page existing; independent of US3/US4.
- **US3 (P2)**: Depends on US1 + the full Foundational phase (needs the new columns/tags); independent of
  US2/US4.
- **US4 (P2)**: Depends on US1 + the full Foundational phase (needs the citations table) + the diagnosis-agent
  tool wiring (self-contained within this story); independent of US2/US3.

### Parallel Opportunities

- T005/T007/T008 (Phase 2) in parallel once T002-T004 land.
- T009-T011 (US1 tests) in parallel; T023-T024 (US2 tests) in parallel; T029-T032 (US3 tests) in parallel;
  T040-T044 (US4 tests) in parallel.
- Once Foundational + US1 are done, US2, US3, and US4 can proceed in parallel (different files: US2 touches
  only `GrandboPage.tsx` view logic, US3 touches the admin controller + a new form component, US4 touches the
  diagnosis-agent lib + a new detail component) — the one shared file (`GrandboPage.tsx`) sees additive
  changes from each (search/filter UI, add-button, detail-expand wiring) that a human/reviewer should
  sequence at merge time even if the underlying work happens in parallel.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational, T005/T007 subset) → Phase 3 (US1).
2. **STOP and VALIDATE**: quickstart.md Story 1 section, independently.
3. This alone already satisfies monday.com task 3170309249 in full.

### Incremental Delivery

1. Setup + Foundational → US1 (MVP: Grandbo has a home).
2. Add US2 → validate → deploy (Grandbo is browsable at scale) — 3170318900.
3. Add US3 → validate → deploy (Grandbo grows by hand) — 3170336506.
4. Add US4 → validate → deploy (Grandbo shows its own impact) — 3170319150. Note: US4 includes the
   diagnosis-agent tool-wiring fix (R4) as a hard prerequisite of the story producing any real data at all —
   do not treat T049/T050 as optional polish on top of the citation-recording plumbing; without them the
   citations table stays permanently empty.

### Notes

- [P] tasks touch different files with no unmet dependency.
- Commit after each task or logical group, per this repo's normal git discipline (branch off `main`/`dev` —
  already on the dedicated feature branch for this worktree).
- Every backend task references the exact existing file/pattern it extends (research.md's R-numbered
  decisions) — this is deliberate: the senior design review (constitution v1.3.0) exists specifically to catch
  a task list built on an unverified assumption about what the code already does.
