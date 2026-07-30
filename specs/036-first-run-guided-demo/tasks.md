# Tasks: First-Run Guided Demo

**Input**: Design documents from `specs/036-first-run-guided-demo/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/demo-api.md, quickstart.md

**Tests**: Not explicitly requested in the spec beyond the acceptance scenarios themselves; a small
number of targeted unit/integration tests are included where a requirement is easy to silently
regress (idempotency, the dual-connection gate, metrics exclusion) — not a full TDD suite.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Add `sandbox_domain` variable to `deploy/aws/modules/app_instance/variables.tf` (e.g. `sandbox-dev.landfalls.ai` / `sandbox.landfalls.ai`), following the existing `api_domain`/`keycloak_hostname` pattern
- [ ] T002 [P] Add `firstRunDemoEnabled` getter to `libs/config/src/app-config.service.ts` (new `FIRST_RUN_DEMO_ENABLED` env var, default `false` — FR-008, mirrors the existing `seedDemoIncidents` posture) and register the env var in the config schema
- [ ] T003 [P] Add `AWS_ENDPOINT_URL` for the hosted sandbox to `deploy/aws/envs/dev/main.tf`'s core-api environment (currently unset/dead per research.md — this activates `AppConfigService.aws` for real)

**Checkpoint**: Terraform variables and app config exist; no runtime behavior changes yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Infra + backend scaffolding every user story needs. No user story is independently testable until this phase is done.

- [ ] T004 Add a `localstack` service (official `localstack/localstack` image) to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`, dev-environment only, following the existing service block conventions (restart policy, no custom build)
- [ ] T005 Add a `${sandbox_domain}` Caddy `handle` block to `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl` reverse-proxying to `localstack:4566`, with its own `rate_limit` zone (20 events/10s per IP — stricter than the existing `dynamic_api` zone, per research.md Decision 2)
- [ ] T006 Wire `var.sandbox_domain` through `deploy/aws/modules/app_instance/main.tf`'s `templatefile()` calls for both the docker-compose and Caddyfile locals, and add the corresponding `aws_route53_record` in `deploy/aws/envs/dev/main.tf` (or wherever DNS records for this env are declared)
- [ ] T007 Create `apps/core-api/src/demo/demo.module.ts` (empty NestJS module skeleton) and register it in `apps/core-api/src/app.module.ts`
- [ ] T008 [P] Add a `synthetic` boolean field to the incident projection fold in `apps/core-api/src/incidents/incident-events.ts` (`readBoolean(event.payload, 'synthetic') ?? state.synthetic ?? false` — data-model.md), defaulting to `false` for every existing/real incident

**Checkpoint**: Foundation ready — LocalStack is reachable at `https://${sandbox_domain}` once deployed, `demo` module exists, incident state carries `synthetic`. User story work can begin.

---

## Phase 3: User Story 1 — A seeded demo incident exists the moment the org does (Priority: P1) 🎯

**Goal**: On first organization creation, exactly one synthetic demo incident (022's cloudfront-5xx chain) exists, and the shared LocalStack is seeded with its flags.

**Independent Test**: Create a new org; `GET /o/:slug/demo` (once built in US3) or a direct DB/timeline check shows exactly one incident tagged `synthetic: true`; `aws s3 ls s3://landfall-ctf-config --endpoint-url https://${sandbox_domain}` shows the planted bucket.

- [ ] T009 [US1] Implement `DemoSeedService.seedFirstRunDemo(slug, ownerUserId)` in `apps/core-api/src/demo/demo-seed.service.ts`: creates one incident via `IncidentsService.create()`/`appendEvent()`, appends `{ type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }` as the first event, then calls `plantCtfFlags()` (`@landfall/simulation`) against `AppConfigService.aws`. Best-effort: catches and logs, never throws past the caller (mirrors `IncidentsService.seedDemoIncidents()`'s per-incident try/catch)
- [ ] T010 [US1] Call `DemoSeedService.seedFirstRunDemo()` from `apps/core-api/src/organizations/organizations.service.ts`'s `create()`, immediately after the `withTenant` transaction commits, gated by `config.firstRunDemoEnabled` (T002), fire-and-forget (does not block the `create()` response — FR-001/US1)
- [ ] T011 [US1] Idempotency guard in `DemoSeedService`: before seeding, check whether this tenant already has a `synthetic` incident (via the projection from T008) and skip if so — a retried/duplicate `create()` call never produces a second demo incident (FR-001)
- [ ] T012 [US1] Exclude `synthetic` incidents from `IncidentsService.getOrgMetrics()` in `apps/core-api/src/incidents/incidents.service.ts` — filter them out of every MTTR/MTTA/count aggregate, unconditionally (FR-013, no "unless explicitly included" exception)
- [ ] T013 [P] [US1] Unit test in `apps/core-api/src/demo/demo-seed.service.spec.ts`: seeding twice for the same tenant produces exactly one synthetic incident (FR-001); a second org's seeding never references the first org's incident id

**Checkpoint**: A new org has exactly one synthetic, metrics-excluded demo incident with LocalStack flags planted. Independently verifiable without any wizard UI.

---

## Phase 4: User Story 3 — Connect your CLI and your coding agent; investigation begins only once both are live (Priority: P1)

**Goal**: Two required, independently-verifiable connection gates block investigation start; both green triggers the investigator.

**Independent Test**: Against a freshly-seeded demo incident, confirm the diagnosis agent has NOT started; run the CLI setup commands and confirm `/_localstack/health` becomes reachable; join via the agent share link and confirm presence shows the agent; confirm the investigator now starts (timeline shows `agent.*` events appearing only after both signals were true).

- [ ] T014 [US3] Implement `GET /o/:slug/demo` in a new `apps/core-api/src/demo/demo.controller.ts` (session-guarded, member of `:slug`): returns `{ incidentId, status }` for the tenant's synthetic incident, `404` if none exists (contracts/demo-api.md)
- [ ] T015 [US3] Implement `DemoConnectionService.checkAndMaybeStart(slug, incidentId)` in `apps/core-api/src/demo/demo-connection.service.ts`: reads the incident's edge presence (reusing `presenceFromTimeline()` from `apps/core-api/src/oncall/oncall-presence.ts`) for the agent-join signal, and calls `DiagnosisService.startRun(slug, incidentId, actorId)` (same direct call `triggers.service.ts` already uses) exactly once, the first time both the agent-presence signal and an explicit "LocalStack confirmed" flag from the client are true (FR-009)
- [ ] T016 [US3] Add `POST /o/:slug/demo/:incidentId/localstack-confirmed` (or fold into T014's polling response) in `demo.controller.ts` for the web wizard to report "my client-side `/_localstack/health` check passed" — core-api cannot observe that fetch itself (research.md Decision 3), so the client reports it and the server treats it as one of the two gate signals
- [ ] T017 [US3] Web: `apps/web/src/features/demo-wizard/ConnectLocalStackStep.tsx` — renders the exact copy-pasteable `aws configure`/`--endpoint-url https://${sandbox_domain}` commands (FR-010, no placeholders — interpolate the real domain), polls `GET https://${sandbox_domain}/_localstack/health` client-side on an interval, reports success to T016's endpoint once green
- [ ] T018 [US3] Web: `apps/web/src/features/demo-wizard/ConnectAgentStep.tsx` — calls the existing `POST /o/:slug/incidents/:incidentId/edge/share-link` (021, unmodified) to get the real share URL + instructions (FR-010), polls the existing `GET /o/:slug/incidents/:incidentId/edge/presence` for a non-empty roster
- [ ] T019 [P] [US3] Integration test in `apps/core-api/src/demo/demo-connection.service.spec.ts`: `startRun` is NOT called when only one signal is true; IS called exactly once when both become true, even if checked repeatedly (no duplicate diagnosis runs)

**Checkpoint**: Both connection gates work end-to-end and correctly block/unblock investigation start. Testable independently of the wizard's narration UI (US2).

---

## Phase 5: User Story 2 — A wizard that frames the situation, then narrates connection and handoff (Priority: P1)

**Goal**: Progressive-disclosure wizard shell: environment → what's wrong → "this is simulated, safe to explore" → the two US3 connection steps → entering the war room.

**Independent Test**: Load a fresh org's dashboard; the wizard appears in the documented order, correctly reflects US3's live connection state at each step, and does not narrate investigation findings (US4's job, not this one).

- [ ] T020 [US2] Web: `apps/web/src/features/demo-wizard/DemoWizard.tsx` — progressive-disclosure shell with the five stages from spec US2 (environment, what's wrong, simulated/safe framing, connection steps embedding `ConnectLocalStackStep`/`ConnectAgentStep` from T017/T018, entering-the-war-room transition); does NOT show "invite your team" (FR-006)
- [ ] T021 [P] [US2] Web: `apps/web/src/features/demo-wizard/api.ts` — typed client for `GET /o/:slug/demo` and the finish endpoint (T024)
- [ ] T022 [US2] Wire `DemoWizard` into the org/dashboard entry route: show it only when `GET /o/:slug/demo` returns an `active` demo incident; skip silently (no wizard) if `404` or already `archived`

**Checkpoint**: The full US1+US2+US3 first-run story is deliverable end-to-end (this is the MVP slice per spec's "How to take this forward").

---

## Phase 6: User Story 4 — Converge, propose a fix, then reveal the team (Priority: P2)

**Goal**: The investigator reaches root cause and proposes a dry-run-only remediation through the existing 007 approval gate; on approval/dismissal, the postmortem drafts itself, the demo incident auto-archives, and "invite your team" appears.

**Independent Test**: Let a connected demo run to completion (or explicitly skip); confirm a proposal appeared through the ordinary approval UI (unmodified), confirm the incident is `archived` afterward, confirm "invite your team" now appears where it was previously hidden.

- [ ] T023 [US4] Verification-only: confirm no demo-specific code path exists in the remediation proposal/approval flow (`libs/remediation`, `SimulationWriteAdapter`) — the demo incident goes through the exact same propose-only dry-run gate as any real incident (FR-004); fix any accidental special-casing found
- [ ] T024 [US4] Implement `POST /o/:slug/demo/:incidentId/finish` in `demo.controller.ts` (contracts/demo-api.md): appends `{ type: 'status.changed', payload: { status: 'archived', reason } }` via `IncidentsService.appendEvent()`
- [ ] T025 [US4] Web: call the T024 finish endpoint when the wizard reaches its natural end (postmortem drafted) or when the user explicitly skips at any step (FR-005/FR-012) — skipping must never leave a half-seeded org (SC-005)
- [ ] T026 [US4] Web: gate the "invite your team" surface behind US4 completion or explicit skip (FR-006) — check wherever that surface currently renders unconditionally and add the demo-incident-state check

**Checkpoint**: All four user stories work end-to-end; SC-001 through SC-005 are verifiable.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T027 [P] Update `deploy/aws/README.md` with the new `sandbox_domain`/LocalStack container (what it's for, that it's public+rate-limited, how to reseed manually if needed)
- [ ] T028 Run `specs/036-first-run-guided-demo/quickstart.md` end-to-end against the real deployed dev environment (no LocalStack-in-CI path — research.md Decision 1) and fix anything it surfaces
- [ ] T029 [P] Automated check for SC-003 ("the demo incident is distinguishable from a real one by an automated check over the event stream alone") — a small script or test asserting `synthetic` is present/absent correctly across both incident types

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies
- **Foundational (Phase 2)**: depends on Setup — BLOCKS all user stories (LocalStack must be reachable and `synthetic` must be foldable before any story can be verified)
- **US1 (Phase 3)**: depends on Foundational only
- **US3 (Phase 4)**: depends on Foundational; its backend (T014-T016) does not depend on US1's seeding logic itself, but needs a demo incident to test against, so practically follows US1
- **US2 (Phase 5)**: depends on US3's endpoints/components (T014, T017, T018) — the wizard shell wraps them
- **US4 (Phase 6)**: depends on US1 (an incident to converge on) and US3 (investigation must have started)
- **Polish (Phase 7)**: depends on all four stories

### Parallel Opportunities

- T002/T003 (Setup) in parallel
- T008 (Foundational) in parallel with T004-T007 (different files)
- T013 (US1 test) in parallel with T012 once T009-T011 land
- T017/T018 (US3 web steps) in parallel — different files, both consume already-built T014-T016 endpoints
- T021 (US2) in parallel with T020
- T027/T029 (Polish) in parallel

---

## Implementation Strategy

### MVP First

Setup → Foundational → US1 → US3 → US2 gives the full "create org → guided dual-connection → investigation starts" story (spec's own stated MVP: "Ship US1+US2+US3 as the first slice"). US4 (Phase 6) is P2 and can follow.

### Incremental Delivery

1. Setup + Foundational → LocalStack reachable, `synthetic` field exists
2. US1 → demo incident seeding verifiable directly (no UI needed)
3. US3 → dual-connection gate verifiable directly (curl + presence check, no wizard UI needed)
4. US2 → the actual guided wizard experience ships (MVP complete)
5. US4 → convergence, remediation, archive, team-invite reveal
6. Polish
