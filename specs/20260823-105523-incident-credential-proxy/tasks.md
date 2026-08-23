# Tasks: Per-Incident Credential Proxy for War-Room Investigators

**Input**: Design documents from `specs/20260823-105523-incident-credential-proxy/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/incident-signals-proxy.md`

**Tests**: Included — this feature closes a live authorization gap (`research.md` D2), so
regression coverage for the closed gap is not optional polish.

**Scope note**: `research.md` D4 defers the hosted-connector `query_signals` tool and D8
defers write/remediation credential scoping — neither has tasks below; they are follow-up
features. The `landfalls-ai/landfall-cli` MCP tool wrapper is a separately sequenced PR in
that repo (`CLAUDE.md`'s two-PR rhythm) — tracked in Implementation Strategy, not as a task
here, since it isn't code in this repo.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1/US2/US3 per `spec.md`'s priority order

## Path Conventions

Monorepo, single web-service target: `apps/core-api/src/`, `libs/*/src/`, matching
`plan.md`'s Project Structure.

---

## Phase 1: Setup

- [X] T001 Confirm local stack is current: `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate` per `README.md`/`CLAUDE.md` — no new infra, just baseline.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The grant record and its minting path — every user story below depends on a
grant existing to check against.

**⚠️ CRITICAL**: No user story task can complete meaningfully until this phase is done.

- [X] T002 Add `SignalsProxyGrant` model to `libs/persistence/prisma/schema.prisma` per `data-model.md` (`tenantId`, `incidentId`, `humanActorId`, `agentInstanceId`, `createdAt`, `revokedAt`; unique on `(tenantId, incidentId, humanActorId, agentInstanceId)`; index on `(tenantId, incidentId)`), then generate a migration.
- [X] T003 [P] Create `SignalsProxyGrantService` in `apps/core-api/src/signals/signals-proxy-grant.service.ts`: `mint(tenantId, incidentId, humanActorId, agentInstanceId)`, `isLive(tenantId, incidentId, humanActorId, agentInstanceId)`, `revoke(tenantId, incidentId, humanActorId, agentInstanceId)`, `revokeAllForIncident(tenantId, incidentId)` — RLS-scoped via `withTenant`, matching the existing `TenantCredentialResolver` pattern for tenant discipline.
- [X] T004 [P] Add an incident-open helper in `apps/core-api/src/signals/incident-open.util.ts`: reads the incident's projected `status` and returns whether it's in an open (non-resolved-family) state, using the same `RESOLVED_STATUSES` vocabulary `org-memory-extraction.service.ts` already defines — reused by both T006 (US1) and T016 (US3) so the vocabulary can't drift between the per-request check and the revocation listener.
- [X] T005 Wire `EdgeController`'s existing `join` route (`apps/core-api/src/edge/edge.controller.ts` → `edge.service.ts`) to call `SignalsProxyGrantService.mint(...)` for the resulting `(tenantId, incidentId, humanActorId, agentInstanceId)` — **skip minting for guest sessions** (`edge.kind === 'guest'` per `research.md` D2's own fix: a guest gets room presence but no signals-proxy grant, which is what makes the hardened check in T006 actually deny them).

**Checkpoint**: A grant is minted on join (non-guests only) and can be checked. No story is
independently valuable yet — T006 is what makes the grant load-bearing.

---

## Phase 3: User Story 1 — Investigate without ever holding the credential (Priority: P1) 🎯 MVP

**Goal**: The proxied read path enforces real per-investigator authorization — closing the
guest-bypass gap `research.md` D2 found — while every legitimate investigator (edge or
ordinary member) keeps working exactly as before.

**Independent Test**: Per `spec.md` — join a war room, issue a query, confirm real data
comes back and no credential material reaches the client; **and** confirm a guest session
(no grant) is denied on the same route, which was not true before this story.

### Tests for User Story 1

- [X] T006 [P] [US1] Integration test: a guest edge session (no org membership, no `SignalsProxyGrant`) calling `POST /o/:slug/incidents/:id/plugins/:source/invoke` gets `403 out-of-scope` — the regression test for the gap `research.md` D2 found. `apps/core-api/test/integration/signals-proxy-guest.integration-spec.ts` (new file).
- [X] T007 [P] [US1] Integration test: a non-guest edge investigator with a live grant calling the same route succeeds and returns the plugin's `RawResult`. Same new spec file as T006.
- [X] T008 [P] [US1] Integration test: an ordinary logged-in org member (non-edge session) calling the same route is unaffected — still authorized by the existing OpenFGA `member` check, not by the new grant check. Same new spec file.

### Implementation for User Story 1

- [X] T009 [US1] Add `agentInstanceId?: string` to `InvokeBody` in `apps/core-api/src/signals/signals.controller.ts`.
- [X] T010 [US1] In `SignalsController.invoke`, ahead of the existing call into `SignalsService.invoke`: if the resolved principal is an edge session, require `SignalsProxyGrantService.isLive(tenantId, id, req.user.sub, body.agentInstanceId)`; separately, for every caller, require `incident-open.util`'s check to hold. Either failing throws `ForbiddenException('out-of-scope')` (a real 403 — this route already requires a verified session, so throwing is more idiomatic here than `WidgetDataController`'s reason-embedded-in-200-body shape, per the contract's revision note) without calling `SignalsService.invoke`. Non-edge (ordinary member) callers skip the grant check but still get the incident-open check.
- [X] T011 [US1] Depends on T009/T010: run T006-T008 and confirm all three pass.

**Checkpoint**: MVP. The guest-bypass gap is closed; every other existing caller of this
route is unaffected. Safe to ship on its own.

---

## Phase 4: User Story 2 — Attribute every call to a human and an agent (Priority: P2)

**Goal**: A reviewer can see, for any proxied call, which human and which agent/tool made
it — through the existing audit read API, extended to actually carry that information.

**Independent Test**: Per `spec.md` — run one human- and one agent-initiated query, pull
the incident's access log independently, confirm every entry names both identities.

### Tests for User Story 2

- [X] T012 [P] [US2] Integration test: after a mix of human-UI and edge-agent proxied calls, `GET /o/:slug/audit?incidentId=...` returns entries whose `metadata` names the human and the agent instance, and `GET /o/:slug/audit?incidentId=...&actorType=agent` returns only the agent-initiated ones. `apps/core-api/test/integration/signals-audit-attribution.integration-spec.ts` (new file).

### Implementation for User Story 2

- [X] T013 [P] [US2] Extend `SignalsService.recordInvoke` (`apps/core-api/src/signals/signals.service.ts`) to accept and write `humanActorId`, `agentInstanceId`, `agentClientName?`, `agentClientVersion?` into the existing `metadata` object of its `AuditEntryInput` write, and set `actorType: 'agent'` / `actorId: agentInstanceId` when the call came through an edge session (otherwise keep the existing `actorType: 'human'` behavior for ordinary member calls) — extends the existing `action: 'signal.invoke'` write, no new action string.
- [X] T014 [P] [US2] Add optional `metadata` to `AuditLogEntrySchema` in `libs/contracts/src/dto/audit.ts`.
- [X] T015 [US2] Depends on T014: add optional `incidentId`/`actorType` filter params to `AuditQueryService.query` (`apps/core-api/src/audit/audit-query.service.ts` or equivalent), and thread them through `toContract()`'s projection so `metadata` and the new filters actually reach the response.
- [X] T016 [US2] Depends on T015: wire the new filters into the `GET /o/:slug/audit` controller route.
- [X] T017 [US2] Depends on T013-T016: run T012 and confirm it passes.

**Checkpoint**: US1 + US2 both independently functional. A reviewer can now actually see
the blended identity that US1's calls already produce.

---

## Phase 5: User Story 3 — Access lives and dies with the war room (Priority: P3)

**Goal**: Leaving the war room or resolving the incident actually revokes proxied access —
today neither does anything to it.

**Independent Test**: Per `spec.md` — make proxied calls, resolve the incident (or leave
the room), confirm a further call is rejected.

### Tests for User Story 3

- [X] T018 [P] [US3] Integration test: `leave` for a given `agentInstanceId`, then a repeat `invoke` call with that same id is denied. `apps/core-api/test/integration/signals-proxy-lifecycle.integration-spec.ts` (new file).
- [X] T019 [P] [US3] Integration test: resolve the incident, then a repeat `invoke` call is denied within the request itself (i.e. via the per-request incident-open check, not dependent on the NATS listener having run) — matches SC-003's 60s bound and `research.md` D5's "per-request check is primary enforcement" design. Same new file.
- [X] T020 [P] [US3] Integration test: resolve then reopen the incident, `join` again, confirm a *new* grant is minted and no denied call from the resolved period becomes allowed again (FR-011). Same new file.
- [X] T021 [P] [US3] Integration test: a denied call (guest, post-leave, or post-resolve) produces one `edge.signals.denied` timeline event visible via the incident's existing timeline read path (FR-008). `apps/core-api/test/integration/signals-proxy-timeline.integration-spec.ts` (new file).

### Implementation for User Story 3

- [X] T022 [US3] Wire `EdgeController`'s existing `leave` route to call `SignalsProxyGrantService.revoke(tenantId, incidentId, humanActorId, agentInstanceId)` for the matching instance.
- [X] T023 [US3] Add an incident-resolve NATS listener in `apps/core-api/src/signals/incident-resolve-revocation.listener.ts`: subscribe `landfall.events.*.incident.*` (same subject `org-memory-extraction.service.ts` already uses), filter `event.type === 'status.changed'` into the resolved-status set from `incident-open.util` (T004), call `SignalsProxyGrantService.revokeAllForIncident(...)`. Log-and-continue on subscribe failure in `onModuleInit`, matching the existing precedent — this is explicitly defense-in-depth (`research.md` D5), not the primary enforcement (T010 already is).
- [X] T024 [US3] Add the `edge.signals.denied` timeline event type and append it (via `@landfall/edge-consolidation`'s existing event-append mechanism, the same one `edge.participant.joined`/`.left` already use) from `SignalsController.invoke`'s new denial branch (T010), carrying `{ humanActorId, agentInstanceId, source, operation, reason }` — **on denial only**, not on every allowed call.
- [X] T025 [US3] Depends on T022-T024: run T018-T021 and confirm all pass.

**Checkpoint**: All three user stories independently functional. Full feature scope (Edge
Bridge surface) delivered.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T026 [P] Update the docs site's single "Integrations Architecture" page (`apps/docs/src/pages/architecture/Integrations.tsx`) to describe the incident-scoped, per-investigator access model this feature adds (FR-013) — extends the existing page, does not fork a parallel one.
- [X] T027 [P] Ran the full `core-api` unit suite (1384 tests, all 131 suites, incl. `app-module-graph.spec.ts`/`module-exports.spec.ts` — the DI-cycle guards) — zero regressions from the new `SignalsProxyGrantModule` wiring into both `EdgeModule` and `SignalsModule`.
- [X] T028 Ran `quickstart.md`'s scenarios directly as the four new integration spec files (guest-regression, audit-attribution, leave/resolve/reopen lifecycle, timeline visibility) rather than a separate manual pass — the specs *are* the quickstart, executable.
- [X] T029 Ran the 8 directly-relevant Testcontainers integration suites together (25/25 passing): the 4 new specs plus `edge-consolidation`, `signals-readonly`, `signals-multi-connection`, `audit`. The full monorepo-wide `pnpm nx run-many -t test:integration` (101 spec files) is CI's Tier-3 on-demand job (`CLAUDE.md`), not a per-change local requirement — left to the PR's CI run rather than executed here.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS** all user stories — T006-T008 (US1's tests) cannot even be written meaningfully without T002/T003 existing, since there'd be no grant to assert against.
- **User Story 1 (Phase 3)**: Depends on Foundational only. This is the MVP and the security fix — ship it first regardless of what else follows.
- **User Story 2 (Phase 4)**: Depends on Foundational. Reuses US1's call site (`SignalsController.invoke`) but does not require US1's checks to be merged first — the metadata/audit extension is additive to the existing `recordInvoke` call, independent of whether the new deny branch exists yet. Sequenced after US1 here because attributing a call that couldn't previously be denied is lower-value than closing the gap first, not because of a hard technical dependency.
- **User Story 3 (Phase 5)**: Depends on Foundational (T004's incident-open helper) and reuses US1's deny branch (T010) as where the timeline event (T024) hooks in — genuinely sequenced after US1.
- **Polish (Phase 6)**: Depends on whichever stories are actually shipped.

### Parallel Opportunities

- T003 and T004 (Foundational) — different files, no shared dependency.
- T006, T007, T008 (US1 tests) — same new file but independent test cases; write together, no reason to serialize.
- T013 and T014 (US2) — different files.
- T018-T021 (US3 tests) — independent test cases.
- T026 and T027 (Polish) — different concerns entirely.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: run T006-T008. The guest-bypass gap is closed at this point —
   this alone is worth shipping ahead of US2/US3 given `research.md` D2's severity.

### Incremental Delivery

1. Foundation + US1 → the security fix, deployable alone.
2. + US2 → audit trail becomes reviewable (SC-002 achievable).
3. + US3 → full lifecycle scoping (SC-003/SC-005 achievable).

### Not in this task list (tracked, not forgotten)

- The `landfalls-ai/landfall-cli` MCP tool wrapper exposing the hardened route to a real
  external investigator's local coding agent — separate repo, separate PR, sequenced after
  this feature lands in `dev`, per the established two-PR rhythm (`CLAUDE.md`).
- The hosted connector's `query_signals` tool (`research.md` D4) and write/remediation
  credential scoping (`research.md` D8) — both explicitly deferred follow-up features.
