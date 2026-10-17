# Tasks: Business-process impact mapping

**Input**: `specs/20261017-business-process-impact/` (plan.md, spec.md, research.md, data-model.md, contracts/business-impact.md, quickstart.md)
**Tests**: included. The spec's determinism, trust and tenancy claims are testable and the constitution requires test-backed delivery. Tests are written first and must fail before the code that satisfies them.
**Order**: pure logic first (no infrastructure), then the brief, then the database and store, then routes, then seeding, then the widget.
**Format**: `- [ ] T### [P?] [US?] description with path`. `[P]` = can run in parallel with other `[P]` tasks in the same phase (different files, no unfinished dependency).

## Phase 1: Setup

- [x] T001 Add `BUSINESS_IMPACT_ENABLED` (boolean, default `false`) to the core-api config schema in `apps/core-api/src/config/` next to `SELFMON_ENABLED`, and document it in `deploy/` env docs where `VOICE_AUDIO_ENABLED` is listed
- [x] T002 [P] Widen `libs/architecture-map/src/types.ts`: add `'business_process'` to `ArchitectureElementType`, add `'element.profile_updated'` to `ArchitectureEventType`, add `ProcessProfile`, `AffectedProcess`, `BusinessImpact` types exactly as in `data-model.md`
- [x] T003 [P] Add `'business'` to `ArchitectureDomain` in `libs/architecture-map/src/policy.ts` and its policy test

## Phase 2: Foundational (blocks all stories)

- [x] T004 Filter `business_process` out of the agent-context read path in `apps/core-api/src/architecture-map/postgres-architecture-relevance.ts` and make `elementSubjectType` in `libs/architecture-map/src/relevance-adapter.ts` throw or skip it, so diagnosis context is unchanged (FR-018)
- [x] T005 [P] Test for T004 in `libs/architecture-map/test/relevance-adapter.spec.ts`: a map containing processes yields the same adapted entries as one without
- [x] T006 Confirm and record in `research.md` R3 which reader exposes admitted-finding typed entities to `apps/core-api/src/mcp-gateway/incident-reader.ts` (`managerBrief`, near line 649); if none, record the canvas-entities-only fallback

**Checkpoint**: vocabulary widened, agent context protected, flag exists.

## Phase 3: User Story 1 - A manager sees which business processes an incident affects (P1) 🎯 MVP

**Goal**: affected processes, labeled and explained, in the brief and the room.
**Independent test**: with a small catalog, mark one service affected and confirm the brief and widget list exactly the dependent processes with labels and paths (quickstart §1, §3).

### Tests first

- [x] T007 [P] [US1] `libs/architecture-map/test/impact.spec.ts`: 3-hop chain reaches the process; cycle terminates; shortest path wins; shared resource lists each process once; depth cap 6, visit cap 2000 and 25-process cap set `truncated` and `omittedCount`; output order identical across 100 shuffled input orders; deleted elements and relationships are skipped; `state` is `not-known` / `none-mapped` / `impacted` per data-model.md
- [x] T008 [P] [US1] `libs/architecture-map/test/impact-labels.spec.ts`: `at-risk` with no evidence; `observed` from a member report; `observed` from an admitted observation claim naming the process; resource-level claim alone stays `at-risk`; withdrawn report removes `observed`; `established` requires established process, every path edge established, and established evidence
- [x] T009 [P] [US1] `libs/mcp-gateway/test/brief-business-impact.spec.ts`: section present with fixed wording; same input twice is byte-identical; absent `businessImpact` input leaves the whole brief byte-identical to a stored snapshot (FR-018); empty catalog says business impact is not known; `none-mapped` wording; truncation note

### Implementation

- [x] T010 [US1] Implement `libs/architecture-map/src/impact.ts`: pure `computeBusinessImpact({ elements, relationships, affectedElementIds, impactReports, observationClaims })` per research.md R2 and R4; export from `libs/architecture-map/src/index.ts`. Makes T007 and T008 pass
- [x] T011 [US1] Add local structural types `BusinessImpactInput` and `ManagerBriefView.businessImpact?` in `libs/mcp-gateway/src/types.ts` (no `@landfall/*` import), per `contracts/business-impact.md`
- [x] T012 [US1] Add the deterministic Business impact section and the optional `businessImpact` field on `BriefInput` in `libs/mcp-gateway/src/brief.ts`; fixed templates only, `at-risk` and unconfirmed entries labeled `working-theory`. Makes T009 pass
- [x] T013 [US1] Prisma model `BusinessProcessProfile` in `libs/persistence/prisma/schema.prisma` and migration `libs/persistence/prisma/migrations/0077_business_process_profiles/migration.sql` copying the `0059_architecture_map` RLS block verbatim (`ENABLE` + `FORCE ROW LEVEL SECURITY`, `tenant_isolation`, `GRANT ... TO landfall_app`), checks for tier 1..4 and rto > 0
- [x] T014 [US1] Profile and process store methods in `apps/core-api/src/architecture-map/postgres-architecture-map-store.ts` and the port in `libs/architecture-map/src/ports.ts`: `listProcesses`, `getProfile`, `setProfile` (appends `element.profile_updated`, redacts text fields with the existing redactor, caps length 1000)
- [x] T015 [US1] Timeline event `process.impact_reported` (append, withdraw, latest-per-`(processId, reportedBy)` projection) in the incident events module under `apps/core-api/src/incidents/`, with a unit test beside it; a member may only withdraw their own report
- [x] T016 [US1] `ArchitectureMapService.computeBusinessImpact(slug/tenant, incident)` in `apps/core-api/src/architecture-map/architecture-map.service.ts`: two tenant-scoped reads, resolve incident entities to elements with `findObservedElement`, call the pure function; returns `not-known` when the flag is off
- [x] T017 [US1] Pass the result into the brief in `apps/core-api/src/mcp-gateway/incident-reader.ts` next to `orgHistory` (near line 731); omit the field entirely when the flag is off
- [x] T018 [US1] Flagged routes `GET /o/:slug/incidents/:incidentId/business-impact` and `POST /o/:slug/incidents/:incidentId/process-impact` in `apps/core-api/src/architecture-map/architecture-map.controller.ts` (member guard, not registered when the flag is off)
- [x] T019 [P] [US1] Widget `w-business-impact` in `libs/warroom-ui/src/` following `libs/dual-track/src/widget.ts` for the plan entry: list, label pills, why-path, Report as affected / Withdraw, empty states from `state`; component test beside it
- [x] T020 [US1] Integration spec `apps/core-api/test/integration/business-impact.integration-spec.ts` (US1 part): quickstart §3 scenario end to end, flag off returns 404 and a pre-feature brief

**Checkpoint**: MVP. A hand-entered catalog already produces the manager view.

## Phase 4: User Story 3 - Only trustworthy statements reach people who forward them (P1)

**Goal**: the forwardable paragraph names only established, observed business areas.
**Independent test**: one established-observed, one inferred-observed, one established-at-risk process; only the first can appear (quickstart §1).

- [x] T021 [P] [US3] Adversarial tests in `libs/mcp-gateway/test/brief-business-impact-trust.spec.ts`: inferred link observed is absent from `stakeholderUpdate`; at-risk absent; corroboration gate off means claim evidence never establishes, member report does; mixed list keeps only the first; no sentence added when none qualify
- [x] T022 [US3] Add the single sentence `Business areas affected: A, B.` to the stakeholder paragraph in `libs/mcp-gateway/src/brief.ts` under the rule in `contracts/business-impact.md`. Makes T021 pass
- [x] T023 [P] [US3] Integration test (US3 part) in `business-impact.integration-spec.ts`: a quarantined claim adds neither evidence nor links (FR-015); contested claim stops counting

## Phase 5: User Story 2 - An organization builds its catalog without a blank page (P1)

**Goal**: processes from documents, a questionnaire, and past incidents; admins confirm.
**Independent test**: upload a document naming three processes and their systems; three linked processes appear with the document as source (quickstart §2).

### Tests first

- [x] T024 [P] [US2] Extraction validation tests in `libs/architecture-map/test/process-extraction.spec.ts`: processes and links not stated in the document are dropped; instruction-shaped text creates nothing extra; explicit statements are `established`; business domain only
- [x] T025 [P] [US2] Questionnaire tests in `apps/core-api/src/architecture-map/test/process-questionnaire.spec.ts`: each answer line creates one `unconfirmed` candidate; duplicates by normalized key merge; empty lines ignored; no model call
- [ ] T026 [P] [US2] (DEFERRED, see research.md R14) Learning-draft test in `libs/org-memory/test/` for optional `processes[]`: absent means output identical to today; present creates `unconfirmed` incident-origin processes via `observeFromIncident`

### Implementation

- [x] T027 [US2] Extend the extraction schema and validator used by `apps/core-api/src/architecture-map/architecture-ingest-consumer.service.ts` with `processes[]` (name, summary, attributes, `dependsOn[]`) for `domain: business`; reuse supersede, duplicate and conflict flows unchanged
- [x] T028 [US2] Catalog service methods in `architecture-map.service.ts`: create, edit, confirm process; create, confirm, delete link; questionnaire import. Each appends the existing element and relationship events and respects `humanCorrected`
- [x] T029 [US2] Flagged admin routes from `contracts/business-impact.md` in `architecture-map.controller.ts`, using the same `PoliciesGuard` + `@RequirePermission` as `POST elements`; non-admin gets the existing 403 body
- [ ] T030 [US2] (DEFERRED, see research.md R14) Additive `processes[]` in `libs/org-memory/src/learning.ts` draft and `validateLearningDraft`, written only when the flag is on; wire through `observeFromIncident`
- [x] T031 [US2] Web: catalog page and questionnaire form under the second-brain area of `apps/web` (list, create, edit profile, confirm inferred, link picker); component tests
- [x] T032 [US2] Integration tests (US2 part): document upload end to end, questionnaire, admin-only enforcement, confirm turns working-theory into established

## Phase 6: User Story 4 - Tenants and sensitivity (P2)

- [x] T033 [P] [US4] Integration tests in `business-impact.integration-spec.ts`: two organizations with the same process name never see each other's rows or briefs under `FORCE RLS` with the least-privilege role; cross-tenant process id returns the same 404 as unknown
- [x] T034 [P] [US4] Redaction test: profile `workaround`, `owner` and `affected_who` containing a secret or an email are redacted on write using the existing architecture redactor

## Phase 7: Polish and cross-cutting

- [x] T035 [P] Structural test that `libs/architecture-map/src/impact.ts` imports no model client, clock, or I/O module, and that `libs/mcp-gateway` still imports nothing from `@landfall/*`
- [x] T036 [P] Performance check: 200 processes, 3000 relationships, 20 affected elements computes in well under 50 ms in a unit benchmark (SC-002)
- [ ] T037 Run `pnpm nx run-many -t lint,typecheck,test -p architecture-map,mcp-gateway,org-memory,warroom-ui,core-api` and the integration suite one spec at a time with the heap flag; record any suite that cannot run locally
- [x] T038 Update `specs/20261017-business-process-impact/spec.md` status line, `specs/NEXT-SPEC.md` with the Phase 2 and 3 follow-ups, and add docs-site text for the catalog page

## Dependencies and order

- Phase 1 then Phase 2, then US1. US1 tests (T007-T009) precede T010-T012; the pure and brief work (T010-T012) needs no database.
- T013 (migration) before T014; T014, T015 before T016; T016 before T017, T018.
- US3 depends on US1 (brief section). US2 depends on T013, T014 (store) and can run alongside US3. US4 depends on US1 and US2 tables being in place.
- Parallel groups: {T002, T003}; {T007, T008, T009}; {T019 with T017/T018}; {T021, T023}; {T024, T025, T026}; {T033, T034}; {T035, T036}.

## Implementation strategy

MVP is Phase 1 through Phase 3 (a hand-entered catalog, the brief and the widget behind the flag). Then US3 to lock the forwarding rule before anyone is encouraged to forward, then US2 to remove the blank page, then US4 hardening. Phases 2 and 3 of the product (learning calibration, recovery-time clock, external signals, import) are out of this task list.

## Status as built

Done: everything except T026 and T030 (proposals from past incidents).
T034 is covered by the pure profile test and the service spec rather than a separate integration case.
T037: all unit suites for the touched projects pass (core-api 359 suites / 3,866 tests, architecture-map 92, contracts 307, config 57, warroom-ui 1,546, org-ui 514), all typechecks are clean, and the integration specs `business-impact`, `business-impact-off` and `architecture-map` pass. Earlier notes: unit suites for architecture-map, contracts, config, mcp-gateway (brief), warroom-ui, org-ui and the touched core-api areas pass; the integration specs `business-impact`, `business-impact-off` and `architecture-map` pass (27 tests). Five mcp-gateway suites that import `@landfall/widget-catalog` fail identically on a clean baseline in this environment.
T038: spec status, NEXT-SPEC and the docs-site section (`apps/docs/src/pages/integrations/ArchitectureMap.tsx`, "Business processes") are updated.
