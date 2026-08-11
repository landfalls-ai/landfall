# Tasks: Route the Multi-Source Normalizers to the Ingest Door

**Input**: Design documents from `/specs/096-route-ingest-door/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/named-source-ingest.md,
quickstart.md — AND story #320 / spec 095 (TriggerSource vocabulary reconciliation) implemented
and merged, since a `coralogix`/`grafana`-sourced trigger cannot be persisted otherwise.

**Tests**: Included — FR-002, FR-003, FR-005, FR-006, FR-007 are test assertions.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5)

## Path Conventions

Single monorepo project. Paths are repo-relative from `/home/user/landfall`.

---

## Phase 1: Setup

**Purpose**: Confirm the hard prerequisite this whole feature rests on.

- [ ] T001 Confirm story #320 / spec 095 has landed on the branch this work builds on: `grep -n "coralogix" libs/contracts/src/trigger-events.ts` must show it inside `TriggerSourceSchema`'s accepted values. If it has not landed, STOP — do not proceed with implementation tasks; this entire feature is blocked (spec.md Assumptions, FR-009).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Resolve the one real design decision research.md deliberately left open, then build the shared adapter + severity-resolution layer every user story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Resolve research.md Decision 2's named-`datadog` consistency gap: decide whether a `POST /triggers/datadog` request routes through the pre-existing sniffed `normalizeAutomated`/`resolveTrigger` Datadog path (option a — preferred per research.md, avoids a second Datadog implementation) or through `libs/triggers`'s `normalizeDatadog` with a new `SEV-N`-aware `resolveSeverity` arm (option b). Record the choice and its one-paragraph rationale in `specs/096-route-ingest-door/research.md` (append, don't silently pick without recording).
- [ ] T003 Add `toMultiSourceTrigger(canonical: CanonicalTrigger): NormalizedTrigger` in `apps/core-api/src/triggers/triggers.service.ts` (or a new small module if that file is judged too large), mirroring the existing `toOpsgenieTrigger` function exactly: `entityHints: [canonical.entity]`, `severityHints: { priority: canonical.severity }`, `rawSummary` composed from source/signal/title, `rawPayload: canonical.raw`.
- [ ] T004 Add `resolveSeverity` arms for `'coralogix'` and `'grafana'` in `apps/core-api/src/triggers/resolve.ts`, each mirroring the existing `'opsgenie'` arm exactly: match `/^sev-([1-3])$/i` against `severityHints.priority`, translate to `sev${bucket[1]}` with `basis: '<source> priority=${priority}'`; fall back to `sev3`/`'<source> default (unmapped priority)'` on no match. If T002 selected option (b) for datadog, add the equivalent `'datadog'`-from-`CanonicalTrigger` arm here too.

**Checkpoint**: The adapter and severity-resolution layer exist and are unit-testable in isolation. User story work can now begin.

---

## Phase 3: User Story 1 - A Grafana or Coralogix alert opens a war room (Priority: P1) 🎯 MVP

**Goal**: `POST /triggers/:source` with a real Coralogix or Grafana payload creates exactly one incident with a resolved entity and a proposed severity carrying provenance.

**Independent Test**: POST a real captured Coralogix payload and a real captured Grafana payload, each with `:source` named and a valid ingest token — each creates exactly one incident with correct `source`, entity, and `severityBasis`.

- [ ] T005 [US1] Add `TriggersService.ingestMultiSource(source: TriggerSource, payload: Record<string, unknown>, org: TriggerOrg): Promise<TriggerResult>` in `apps/core-api/src/triggers/triggers.service.ts`: calls `normalizeTrigger(source, payload, new Date().toISOString())` from `@landfall/triggers`, adapts via `toMultiSourceTrigger` (T003), and calls the existing shared private `ingest()` core with `ingestPath: 'token'` and `actorId: source` (mirroring `ingestPagerDuty`'s `'pagerduty'` convention).
- [ ] T006 [US1] Add the new route handler in `apps/core-api/src/triggers/triggers.controller.ts`: `@Post(':source')` on `TriggerIngestController`, guarded by `IngestTokenGuard` (same as the existing unnamed route), calling `TriggersService.ingestMultiSource`. Catch `normalizeTrigger`'s thrown error (unknown source / unparseable body) and route it to the uniform rejection path (US3, T011) rather than letting it surface as a distinct error shape.
- [ ] T007 [P] [US1] Capture a real Coralogix alert payload and a real Grafana unified-alerting payload — from provider documentation or a live provider, not hand-synthesized — and check them in as fixtures (e.g. `apps/core-api/test/fixtures/coralogix-real-alert.json`, `.../grafana-real-alert.json`). Document the source (doc URL or capture method) in a comment/README alongside them (FR-010).
- [ ] T008 [US1] Add an integration test in `apps/core-api/test/integration/` POSTing both fixtures from T007 to `POST /triggers/:source` with a valid ingest token, asserting: exactly one incident created per POST, `incident.triggered.source` matches the named source, `severity.proposed.basis` names that source's vocabulary (not a `cloudwatch`-default fallback), and the resolved entity is non-empty/non-`'unknown'` for at least one of the two fixtures. Also assert the route requires no organization slug and resolves the tenant from the token exactly as the existing unnamed route does — a request with a token from org A cannot create an incident in org B regardless of what (if anything) is supplied elsewhere in the request (FR-004).

**Checkpoint**: User Story 1 is independently testable — the actual defect (#321) closes for Coralogix and Grafana.

---

## Phase 4: User Story 2 - Existing Datadog and CloudWatch webhooks keep working unchanged (Priority: P1)

**Goal**: The pre-existing `POST /triggers` (unnamed) path is provably unaffected by this feature.

**Independent Test**: Pre-existing Datadog webhook and CloudWatch-alarm bodies, POSTed unnamed, produce byte-identical outcomes before and after this feature; naming `datadog` explicitly produces the same severity/entity resolution as the unnamed sniffed path.

- [ ] T009 [P] [US2] Run the full pre-existing core-api trigger integration suite (every `apps/core-api/test/integration/*trigger*.integration-spec.ts`) unmodified and confirm 100% pass — this feature's explicit regression gate (FR-003, SC-002). Record the pass count in the PR description.
- [ ] T010 [US2] Add an integration test asserting `POST /triggers/datadog` (named) and `POST /triggers` (unnamed, sniffed) given the SAME Datadog webhook body produce identical `entity`, `proposedSeverity`, and `severityBasis` — the concrete regression test closing the gap T002 decided how to resolve.

**Checkpoint**: User Stories 1 AND 2 both hold — new sources work, old sources are provably unaffected, and the one real consistency risk (named `datadog`) is closed with a test, not an assumption.

---

## Phase 5: User Story 3 - Every rejection looks the same, whatever the reason (Priority: P2)

**Goal**: Unknown source, malformed body, and shape-mismatched body on the NEW named-source route are indistinguishable to the caller.

**Independent Test**: POST three different bad requests to `POST /triggers/:source`; confirm identical status/body across all three, and confirm no incident/timeline entry exists after any of them.

- [ ] T011 [US3] Add a uniform rejection helper in `apps/core-api/src/triggers/` (e.g. a small exception filter or a caught-and-remapped response) that returns one fixed HTTP status and one fixed, reason-free JSON body for: an unknown `:source`, a body that fails `normalizeTrigger`'s parse, and a body that parses but doesn't produce a valid `CanonicalTrigger`. Wire it to record each rejection via the existing `WebhookRejectionAudit` service (`apps/core-api/src/triggers/webhook-rejection-audit.ts`) — the real reason goes in the audit log only. **Do not modify** `normalizeAutomated`'s existing 422 message on the pre-existing unnamed `POST /triggers` route (research.md Decision 3 — that path's behavior is out of scope and protected by US2).
- [ ] T012 [P] [US3] Add integration tests POSTing (a) an unregistered source name, (b) a syntactically malformed body for a real source, (c) a well-formed-JSON-but-wrong-shape body for a real source — assert all three produce byte-identical status and body, and assert (via a direct DB/timeline check, not just the HTTP response) that no incident and no timeline row exists after any of the three.

**Checkpoint**: The new door cannot be used as a shape-discovery oracle.

---

## Phase 6: User Story 4 - A flood of alerts from one tenant cannot overwhelm the ingest endpoint (Priority: P2)

**Goal**: Per-tenant rate limiting protects the ingest endpoint (both routes) without cross-tenant impact.

**Independent Test**: Exceed the configured rate from one tenant's token; excess requests are rejected while a different tenant's requests keep succeeding.

- [ ] T013 [US4] Add `TriggerIngestThrottlerGuard` extending `@nestjs/throttler`'s `ThrottlerGuard` in a new `apps/core-api/src/triggers/trigger-ingest-throttler.guard.ts`, keyed by the token-resolved tenant id (`req.triggerOrg.id`, populated by `IngestTokenGuard`, which must run first in the guard chain) rather than IP — mirroring `SessionThrottlerGuard`/`McpThrottlerGuard`'s extension pattern (`apps/core-api/src/edge/session-throttle.guard.ts`, `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts`).
- [ ] T014 [US4] Apply the guard + a concrete `@Throttle({ default: { limit, ttl } })` limit to both `TriggerIngestController` routes (`POST /triggers` and `POST /triggers/:source`) in `apps/core-api/src/triggers/triggers.controller.ts`, and register the new guard as a provider in `apps/core-api/src/triggers/triggers.module.ts`. Add an integration test that sends requests past the configured limit from one tenant's token and asserts (a) excess requests receive a 429, (b) a concurrent different-tenant token's request in the same window still succeeds.

**Checkpoint**: The ingest endpoint (both routes) is rate-limited per tenant.

---

## Phase 7: User Story 5 - The preview endpoint and the ingest door never drift apart (Priority: P3)

**Goal**: A structural guarantee that both the preview endpoint and the new ingest path call the identical normalization function.

**Independent Test**: Trace both code paths to `normalizeTrigger` and confirm there is exactly one call site of the underlying per-provider mapping logic, not two.

- [ ] T015 [US5] Add a structural test (mirroring the repo's existing structural-test convention, e.g. `apps/core-api/src/diagnosis/diagnosis-scope.structural.spec.ts`) asserting that both `MultiSourceTriggersService.normalize` (the preview endpoint) and `TriggersService.ingestMultiSource` (T005) import and call `normalizeTrigger` from `@landfall/triggers` — not a re-implemented or duplicated per-provider mapping function anywhere in `apps/core-api`.

**Checkpoint**: All five user stories are independently satisfied.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T016 Resolve the constitution's integration-documentation requirement (Development Workflow & Quality Gates, v1.1.0) for this feature: decide whether this story or sibling story #323 (webhook URL/token admin UI, already separately spec-drafted per epic #319) owns updating the public docs site with "how to point your Coralogix/Grafana alert at Landfall" — record the decision explicitly (a one-line note in this feature's PR description is sufficient if #323 is judged the natural owner, since surfacing the URL/token in the UI is a prerequisite for a customer to self-serve this at all); do not silently ship neither.
- [ ] T017 Walk through `specs/096-route-ingest-door/quickstart.md` steps 2–5 manually (or as an ad-hoc script) against the finished implementation and confirm each documented command produces the stated result; correct any drift found in quickstart.md itself.
- [ ] T018 Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` repo-wide to confirm no downstream consumer broke.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies, but T001's check can BLOCK the entire feature if spec 095 hasn't landed — do not proceed past T001 if it fails.
- **Foundational (Phase 2)**: Depends on Setup. T002 (the design decision) BLOCKS T003/T004, which BLOCK every user story.
- **User Story 1 (Phase 3)**: Depends on Foundational.
- **User Story 2 (Phase 4)**: Depends on Foundational; T010 additionally depends on T002's decision being implemented (T003/T004 or the sniffed-path routing choice).
- **User Story 3 (Phase 5)**: Depends on Foundational + T006 (the route must exist for its rejection paths to be tested) — sequence after Phase 3.
- **User Story 4 (Phase 6)**: Depends on T006 (both routes must exist to guard). Can run in parallel with Phase 5 once Phase 3 is done — different files (throttler guard vs. rejection helper).
- **User Story 5 (Phase 7)**: Depends on T005 existing (there must be a real second call site to compare against the preview endpoint's).
- **Polish (Phase 8)**: Depends on Phases 3–7 being complete.

### User Story Dependencies

- **User Story 1 (P1)**: The MVP — closes the actual defect. Depends only on Foundational.
- **User Story 2 (P1)**: Independently testable from US1 (regression assertions vs. new-capability assertions), but T010 needs US1's route (T006) to exist to compare against.
- **User Story 3 (P2)**: Needs the route from US1 to exist to test rejections against.
- **User Story 4 (P2)**: Needs the route(s) from US1 (and the pre-existing unnamed route) to exist to guard.
- **User Story 5 (P3)**: Needs US1's service method (T005) to exist as the second call site being compared.

### Parallel Opportunities

- T007 (fixture capture) can run in parallel with T003/T004 (adapter/severity implementation) — no code dependency, just needs to land before T008.
- T009 (run existing suite) can run any time after Setup — no code dependency at all, though it's most useful as a final regression check.
- Phase 5 (US3) and Phase 6 (US4) can proceed in parallel once Phase 3 lands — different files (rejection helper vs. throttler guard).
- T012 tests and T014's integration test can be written in parallel — different test files.

---

## Parallel Example: Foundational + User Story 1

```bash
# After T002's decision is recorded, T003/T004 (adapter + severity arms) and
# T007 (fixture capture) can proceed together — no file overlap:
Task: "Add toMultiSourceTrigger adapter in triggers.service.ts"
Task: "Add coralogix/grafana resolveSeverity arms in resolve.ts"
Task: "Capture real Coralogix and Grafana alert payload fixtures"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001) — confirm the hard prerequisite.
2. Complete Phase 2: Foundational (T002–T004) — the design decision + adapter + severity layer.
3. Complete Phase 3: User Story 1 (T005–T008) — the actual defect (#321) closes.
4. **STOP and VALIDATE**: POST both real fixtures, confirm one incident each with correct
   provenance.

### Incremental Delivery

1. Setup + Foundational → the shared adaptation layer exists, nothing routes to it yet.
2. Add User Story 1 → Grafana/Coralogix alerts open real war rooms — mergeable increment.
3. Add User Story 2 → the regression proof (including the named-`datadog` consistency test) is
   explicit, not assumed.
4. Add User Story 3 → the new door cannot leak shape information to a prober.
5. Add User Story 4 → the endpoint survives a flood from one tenant.
6. Add User Story 5 → the no-duplication guarantee is structurally enforced, not just true today.
7. Polish → docs ownership decision, full verification.

### Parallel Team Strategy

Once Foundational (T002–T004) is done, US3 (Phase 5) and US4 (Phase 6) are independent of each
other (different files) and can be staffed in parallel; US1/US2 should land first since US3/US4
both need the route(s) they create.

---

## Notes

- [P] tasks operate on different files or are read/verify-only with no file-lock conflict.
- T002 is unusual for a "Foundational" task in being a recorded DECISION rather than only code —
  intentional, since research.md deliberately left it open rather than guessing, per this
  pipeline's own Ask-and-wait-vs-reasonable-default distinction (this is an engineering default
  with a clear preferred option, not a product/business judgment call, so it does not need human
  escalation — it needs a task that makes the choice and records why).
- This feature adds no migration and one new npm-dependency-free guard/route/adapter set — Phase
  8's repo-wide typecheck/test run (T018) is the practical proxy for "nothing outside
  `apps/core-api/src/triggers/` needed to change."
