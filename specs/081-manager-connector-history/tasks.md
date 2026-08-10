# Tasks: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Input**: Design documents from `/specs/081-manager-connector-history/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/mcp-capabilities.md, quickstart.md

**Tests**: Included — Principle VII (test-backed delivery) and the spec's SC-005..SC-009 are
test-shaped; the pure-lib fold/dispatcher tests ARE the design's correctness argument.

**Organization**: Grouped by user story. US1 (closed-incident history + archived fix) is the
MVP; US2 (org memory) and US3 (ChatGPT aliases) layer on without touching US1's files again.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1 / US2 / US3 from spec.md

## Path Conventions

Monorepo per plan.md: pure logic in `libs/mcp-gateway/src`, I/O in
`apps/core-api/src/mcp-gateway`, integration tests in `apps/core-api/test/integration`.

---

## Phase 1: Setup

*No setup tasks — the feature extends two existing, already-wired modules. No new project,
lib, module, route, dependency, flag, or migration (plan.md "What deliberately does not
change").*

---

## Phase 2: Foundational (blocking prerequisites for all stories)

**Purpose**: the lifecycle widening and type surface every story builds on.

- [x] T001 Widen `IncidentLifecycle` with `'archived'` and add the new view types (`ClosedIncidentView`, `ClosedIncidentListView`, `MemoryMatchView`, memory-overview pass-through) plus the three new `ToolName` members and `IncidentReader` method signatures (`listClosed`, `queryMemory`, `memoryOverview`) in `libs/mcp-gateway/src/types.ts` (data-model.md shapes verbatim)
- [x] T002 Fix `lifecycleOf()` in `apps/core-api/src/mcp-gateway/incident-reader.ts`: check `includes('archived')` → `'archived'` before the existing `closed`/`resolved` branches (research D3 — the defect fix; FR-004)
- [x] T003 [P] Unit-test the widened lifecycle + ripple inertness in `libs/mcp-gateway/test/incident-ref.spec.ts`: archived ranks with closed in `rank()`, the `omitted` branch never auto-assumes an archived incident, `lifecycleOf('archived'|'ARCHIVED and done')` → `'archived'`, and statuses containing none of the four keywords remain `'ongoing'` (spec edge case)

**Checkpoint**: `pnpm nx test mcp-gateway` green; typecheck green tree-wide (the new
`IncidentReader` methods may be stubbed `throw new Error('not implemented')` in
`McpIncidentReader` only if needed to compile — removed by T007/T014).

---

## Phase 3: User Story 1 — A manager reviews past incidents (P1) 🎯 MVP

**Goal**: `list_closed_incidents` with time windows + outcome-first brief + archived
incidents out of the ongoing list (partly delivered by Phase 2's T002).

**Independent test** (spec): seed ongoing + resolved + closed + archived incidents; the
closed listing returns exactly the closed/resolved set newest-closed first with display
ids; the archived demo incident appears in no list by default; a closed incident's brief
leads with the outcome.

- [x] T004 [P] [US1] Implement the pure close-time fold `deriveClosures(rows, statusChangedEvents)` in new file `libs/mcp-gateway/src/closed-list.ts`: latest event whose payload status maps to a non-ongoing lifecycle wins → `{closedAt, closureNote}`; also the pure window filter + `CLOSED_LIST_LIMIT = 20` bound + `moreBeyondBound` computation and the input-validation helpers (`days` 1–365 XOR `from ≤ to` ISO range, `includeArchived` default false) with fixed `err()` texts (data-model.md; research D2). Export from `libs/mcp-gateway/src/index.ts`
- [x] T005 [P] [US1] Unit-test the fold exhaustively in new file `libs/mcp-gateway/test/closed-list.spec.ts`: out-of-order events, close→reopen→close (latest closing transition wins), no closing event → `closedAt` absent + `'close time not recorded'` note + included under default window but excluded from explicit windows (research D2 fallback honesty), archived excluded by default / labeled when included, window edge times, bound + `moreBeyondBound`, unrecorded closes sort last
- [x] T006 [US1] Add the `list_closed_incidents` descriptor to `READ_TOOLS` in `libs/mcp-gateway/src/tools.ts` (contract JSON verbatim: `days`/`from`/`to`/`includeArchived`, `additionalProperties: false`) — read-only, `mcp:read`
- [x] T007 [US1] Implement `listClosed(scope, window)` in `apps/core-api/src/mcp-gateway/incident-reader.ts`: query 1 = candidate incidents by closing-status `contains` filters mirroring `lifecycleOf` vocabulary (archived only when requested), explicit `tenantId` + `withTenant`, `orderBy number desc`, bounded over-fetch; query 2 = one `timelineEvent.findMany({incidentId: {in}, type: 'status.changed'})`; then `deriveClosures` + window/bound folds; respect `visible()` so an incident-pinned grant sees at most its pinned incident (FR-014); display ids only (FR-013)
- [x] T008 [US1] Dispatch `list_closed_incidents` in `libs/mcp-gateway/src/mapping.ts` as an incident-less capability (like `list_incidents`): validate args via T004's helpers → `reader.listClosed`; empty → the fixed `'No closed incidents in this window.'` note
- [x] T009 [P] [US1] Add the `outcome` block to `ManagerBriefView`/`BriefInput` in `libs/mcp-gateway/src/types.ts` and emit it FIRST from `buildManagerBrief` in `libs/mcp-gateway/src/brief.ts` when `lifecycle !== 'ongoing'` (`{lifecycle, closedAt?, how?}`, research D6); byte-identical output for ongoing incidents
- [x] T010 [US1] Feed the brief's `outcome` from the existing `resolutionOf` extraction in `apps/core-api/src/mcp-gateway/incident-reader.ts` `managerBrief()` (no new timeline read — it already rides the one bounded read)
- [x] T011 [P] [US1] Unit tests: catalog + write-gate in `libs/mcp-gateway/test/tools.spec.ts` (new name advertised with `mcp:read`, `isReadOnlyTool('list_closed_incidents') === true`, non-read-only set still exactly `{acknowledge_incident}` — SC-007); dispatch + arg validation + incident-pinned filtering in `libs/mcp-gateway/test/mapping.spec.ts`; outcome-first ordering + ongoing byte-identity in `libs/mcp-gateway/test/brief.spec.ts`
- [x] T012 [US1] Integration cases (quickstart §1.1–§1.3, §1.5-closed-listing-part, §1.7) in `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: archived-demo org → `list_incidents` empty note (the ONE existing-assertion change, SC-009/SC-003); mixed-lifecycle seed → closed listing exact set/order/window/`includeArchived`; closed brief outcome-first vs ongoing brief unchanged; pinned grant sees ≤ its incident; 30+ incidents → exact number and distinctive phrase resolve outside the 25 most recent (D4 regression test, FR-005)

**Checkpoint**: US1 fully demonstrable via MCP Inspector against local stack — SC-001
journey (listing → brief) in 2 calls.

---

## Phase 4: User Story 2 — A manager asks the organization's memory (P2)

**Goal**: standalone `query_org_memory` + `get_org_memory_summary`, org-wide grants only.

**Independent test** (spec): seeded memory entries answer a topic question with confidence
labels and display-id sources; downgraded content never appears; unknown topic → honest
nothing-on-record; overview returns counts only.

- [x] T013 [US2] Add `query_org_memory` + `get_org_memory_summary` descriptors to `READ_TOOLS` in `libs/mcp-gateway/src/tools.ts` (contract JSON verbatim, incl. the working-theory warning in the description)
- [x] T014 [US2] Implement `queryMemory(scope, topic)` and `memoryOverview(scope)` in `apps/core-api/src/mcp-gateway/incident-reader.ts` delegating to `OrgMemoryReadService.findRelevant`/`getSummary` (service untouched — FR-009 inherited); map confidence and convert `sourceIncidentIds` → display ids exactly as `getOrgHistory` does; `.catch` → the same fixed nothing-on-record note as a true empty (FR-010)
- [x] T015 [US2] Dispatch both in `libs/mcp-gateway/src/mapping.ts`: BEFORE touching the reader, refuse incident-scoped grants with the fixed text `not permitted: this connection is scoped to one incident` (research D5, FR-014); validate `topic` trimmed 2–200 chars → fixed `err()` text
- [x] T016 [P] [US2] Unit tests: catalog/write-gate additions in `libs/mcp-gateway/test/tools.spec.ts`; incident-scoped refusal (fixed bytes), topic validation, and honest-empty in `libs/mcp-gateway/test/mapping.spec.ts`
- [x] T017 [US2] Integration cases (quickstart §1.4, §1.5-memory-part) in `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: seeded established + unconfirmed + downgraded entries → two admitted returned with mapped confidence + display-id sources, downgraded absent (SC-006); unknown topic → fixed note (SC-004); overview counts only, no raw ids (SC-005); incident-pinned grant → both tools refuse with existing not-permitted shape bytes

**Checkpoint**: Stories 1+2 both demonstrable; US2 files disjoint from US1's new code
except the shared spec files.

---

## Phase 5: User Story 3 — The same questions work from ChatGPT (P3)

**Goal**: `search` alias merges incident + memory kinds behind `MCP_CHATGPT_COMPAT`.

**Independent test** (spec): compat on → `search` returns both kinds for a phrase matching
a closed incident and a memory subject; compat off → aliases refuse exactly as today.

- [x] T018 [US3] Widen the `search` alias in `libs/mcp-gateway/src/tools.ts` (description mentions past incidents + memory) and its dispatch in `libs/mcp-gateway/src/mapping.ts`: results become `{kind: 'incident'|'memory', ...}` — incident half unchanged, memory half = `queryMemory` projection of the query string, org-wide grants only (incident-pinned: incident half only); `fetch` untouched (contract "search alias — merged kinds"; research D7)
- [x] T019 [P] [US3] Unit tests in `libs/mcp-gateway/test/mapping.spec.ts` + `tools.spec.ts`: merged kinds with compat on; compat off → both aliases byte-identical unknown-tool refusal (FR-017); pinned grant → incident kind only; alias exposes nothing beyond the named capabilities (shape equality against `lookup`/`queryMemory` projections)
- [x] T020 [US3] Integration case (quickstart §1.8) in `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: compat-on server → `search` returns both kinds; SC-008 journey (find closed incident via `search`, read its brief via `fetch` with outcome first) using only the two aliases

**Checkpoint**: all three stories complete.

---

## Phase 5b: User Story 4 — Public surfacing (P3, constitution v1.1.0)

**Goal**: docs-site manager-connector guide + marketing feature card (FR-018/FR-019).

- [x] T018a [P] [US4] Add the manager-connector guide page `apps/docs/src/pages/ManagerConnector.tsx` (Aws.tsx/Coralogix.tsx conventions): connecting Claude mobile / Claude desktop / ChatGPT, org sign-in flow, what can be asked (ongoing + past incidents + org memory), read-only posture; register it in `apps/docs/src/nav.ts`, route it in `apps/docs/src/App.tsx`, and card it on `apps/docs/src/pages/DocsIndex.tsx`
- [x] T018b [P] [US4] Add the manager-on-mobile entry to the `FEATURES` array in `apps/marketing/src/App.tsx` in the existing copy voice (no new visual language)

---

## Phase 6: Polish & Cross-Cutting

- [x] T021 [P] Append the memory presentation rule (`'Memory entries describe PAST incidents — never present them as the cause of a current one; they are leads, not findings.'`) to `PRESENTATION_RULES` in `libs/mcp-gateway/src/tools.ts` and extend `CONNECTOR_INSTRUCTIONS`'s capability sentence to mention past incidents and organizational memory; pin both strings in `libs/mcp-gateway/test/tools.spec.ts`
- [x] T022 [P] Verify SC-009 explicitly: run the full pre-existing 042 suites (`pnpm nx test mcp-gateway && pnpm nx run core-api:test:integration --testPathPattern=mcp-connector`) and confirm the ONLY modified existing assertion is the archived-demo one from T012; record the confirmation in `specs/081-manager-connector-history/quickstart.md` §1
- [x] T023 Run quickstart §1 end to end as written from a clean state (`pnpm dev:up` …); fix anything that does not work exactly as documented
- [x] T024 Update `specs/081-manager-connector-history/spec.md` checklists/tasks checkboxes and add the feature to `specs/OPEN-WORK.md` follow-ups if any deviation was recorded

---

## Operator-gated (NOT dischargeable by implementation — tracked, unchecked)

- [ ] T025 [OPS] Live smoke on dev via MCP Inspector per quickstart §3 (new reads advertised; closed listing; memory query; outcome-first brief)
- [ ] T026 [OPS] Flip `MCP_CHATGPT_COMPAT = "true"` in `deploy/aws/envs/dev/main.tf` and roll out via the targeted `terraform apply -target='module.app_instance.null_resource.redeploy_compose'` (CLAUDE.md deploy rule — confirm the plan is ONLY that resource); re-run quickstart §3 with the merged `search`
- [ ] T027 [OPS] Run feature 042's still-open live three-client matrix (its quickstart §6 / T059–T067: Claude mobile, Claude desktop, ChatGPT mobile) so it exercises this feature's full surface once — requires a phone; record results in 042's quickstart, not here

---

## Dependencies

```
Phase 2 (T001–T003) ─┬─→ US1 (T004–T012) ─┬─→ US3 (T018–T020) ─→ Polish (T021–T024) ─→ OPS
                     └─→ US2 (T013–T017) ─┘
```

- T001 blocks everything (types). T002 blocks T007/T012 (lifecycle semantics).
- US1 and US2 are independent of each other after Phase 2 (disjoint new code; both touch
  `tools.ts`/`mapping.ts`/`incident-reader.ts` — sequence those specific edits, parallelize the rest).
- US3 needs US2's `queryMemory` (T014) and benefits from US1's brief (T009/T010) for SC-008.
- T025–T027 are operator tasks after merge; T026 is the deliberate compat rollout (research D8); T027 belongs to 042's runbook and is listed here only so it is not forgotten again.

## Parallel opportunities

- Phase 2: T003 alongside T002 (different files).
- US1: T004+T005 (new files) alongside T006; T009 alongside T007; T011 alongside T012.
- US2 wholly parallel to US1 except the three shared-file edit points.
- Polish: T021 and T022 in parallel.

## Implementation strategy

**MVP = Phase 2 + US1** (T001–T012): the archived-demo defect is fixed and a manager can
go from "what happened last month?" to an outcome-first brief — spec SC-001/SC-002/SC-003
all demonstrable. US2 then lights up "have we seen this before?"; US3 is a veneer whose
live value additionally depends on the operator flag flip (T026).

**Total**: 27 tasks — Foundational 3, US1 9, US2 5, US3 3, Polish 4, Operator 3.
