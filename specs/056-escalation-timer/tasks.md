---

description: "Task list template for feature implementation"

---

# Tasks: Escalation Timer + Standing Pre-Approval

**Input**: Design documents from `/specs/056-escalation-timer/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/escalation-timer.md, quickstart.md

**Revision note (2026-08-19)**: this file is a full rewrite of the original T001-T031, not a patch.
The original task list (a) blocked most of Phase 6 on story #211, which never separately existed —
those tasks are now real, unblocked implementation work; (b) named pure functions
(`outstandingPages`, `isExhausted`, `resolveNextResponder`) that don't match what
`libs/oncall/src/escalation.ts` actually shipped; (c) proposed a dedicated `OnCallEscalationConfig`
table, superseded by `organizations` columns (research.md R2); (d) never included a task for
actually sending an escalation page (draft-only, research.md R9) or fixing the real
`resolutionSeq` defect (research.md R8) or the frontend rendering gap (research.md R13). All fixed
below. Where a task number below reuses an old task's *intent*, its content is rewritten in place;
task numbering restarts sequentially rather than preserving gaps for deleted tasks, to avoid
confusion between "old T014" and "new T014" meaning different things.

**Tests**: Included — Jest unit specs (fixture-based, pure functions) + Testcontainers integration
specs, matching every sibling on-call story (028/055).

**Organization**: Grouped by user story (spec.md: US1-US4 are all P1 as of the 2026-08-19 revision,
which raised US4/the standing approval from P2 to P1 — it is Principle V's precondition, not an
optional add-on).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1-US4)

## Path Conventions

Single project (NestJS monorepo) — `libs/oncall/src/`, `apps/core-api/src/oncall/`,
`libs/persistence/prisma/`, matching tests under `test/`/`test/integration/`.

---

## Phase 1: Setup

- [x] T001 Re-confirm the next available Prisma migration number against the current `dev` HEAD at
      task-start time (data-model.md notes `0044_agent_instructions` as last-confirmed 2026-08-19 —
      RE-CHECK, do not trust this number; this repo has had same-day renumbering collisions between
      concurrently-developed features). Scaffold `libs/persistence/prisma/migrations/00NN_oncall_escalation_config_and_approval/`
      (directory only, empty `migration.sql`).

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T002 **[Defect fix, research.md R8]** Fix `escalationPagedEvent` in `libs/oncall/src/events.ts`
      to accept `resolutionSeq: number` as its FIRST parameter (matching its sibling
      `escalationExhaustedEvent`'s existing shape) and include it in the payload. Extend
      `attemptedEscalationLevels` in `libs/oncall/src/escalation.ts` with an optional `resolutionSeq`
      parameter that, when supplied, filters to only events whose payload `resolutionSeq` matches —
      omitted preserves old (now-corrected-to-be-unused) behavior. Both changes are safe: confirmed
      zero non-test callers exist today (research.md R0).
- [x] T003 [P] Add `ONCALL_EVENT_TYPES.escalationRefused = 'oncall.escalation.refused'` +
      `escalationRefusedEvent(resolutionSeq, reason, at)` builder to `libs/oncall/src/events.ts`
      (data-model.md) and update `isOnCallEvent()` to recognize it.
- [x] T004 [P] Add `FallbackResponder`, `EscalationConfig`, `StandingApprovalStatus` types to
      `libs/oncall/src/types.ts` (data-model.md). Do NOT add `EscalationChainResolution`,
      `EscalationRoundState`, `StandingApprovalPort`, `EscalationPolicyPort`, or
      `AlwaysRefuseApprovalPort` — none of these match the shipped `EscalationStep`/`EscalationOutcome`/
      `EscalationChainSource` union, which is reused as-is.
- [x] T005 [P] Implement `isOutstandingPastTimeout(join, sentAt, timeoutMinutes, now)` in new file
      `libs/oncall/src/escalation-outstanding.ts` (research.md R3 — pure, no I/O, `now` passed
      explicitly). `sentAt` MUST be the page's SEND timestamp, not its draft timestamp (FR-007a,
      data-model.md) — the caller (T019) is responsible for passing the `comms.message.sent` event's
      `at`, never `comms.message.drafted`'s. Unit tests first in
      `libs/oncall/test/escalation-outstanding.spec.ts`: past-timeout + not-joined → true;
      acked-before-timeout → false; joined-present → false; boundary-exact → false;
      boundary-just-past → true; a drafted-but-never-sent page (no `comms.message.sent` event for
      that responder/round) → false, never outstanding (FR-007a regression case).
- [x] T006 [P] Implement `escalationPolicyVersionOf(config: EscalationConfig): string` in new file
      `libs/oncall/src/escalation-approval.ts` (research.md R7 — DJB2 hash, mirrors
      `libs/comms/src/messages.ts`'s `versionOf` exactly). Unit tests first in
      `libs/oncall/test/escalation-approval.spec.ts`: same config → same version, always; different
      timeout OR different fallback list → different version; responder order matters (or is
      explicitly normalized — decide and test one way).
- [x] T007 [P] Regression unit tests for T002 in `libs/oncall/test/escalation-events.spec.ts`
      (round-scoping: two rounds' `escalationPagedEvent`s with different `resolutionSeq` don't
      collide in `attemptedEscalationLevels` when filtered) and `libs/oncall/test/escalation.spec.ts`
      (a fixture reproducing the ORIGINAL bug — level 1 paged in round 1, round 2 starts fresh,
      `attemptedEscalationLevels(events, round2Seq)` returns `[]` not `[1]`). Depends on: T002.
- [x] T008 Extend `libs/persistence/prisma/schema.prisma`: `Organization` gains
      `escalationTimeoutMinutes Int? @map("escalation_timeout_minutes")` and
      `escalationFallbackResponders Json? @map("escalation_fallback_responders")`; add new model
      `OnCallEscalationApproval` (data-model.md) WITH its back-relation on `Organization`
      (`escalationApprovals OnCallEscalationApproval[]`) — a one-sided `@relation` fails Prisma
      validation (senior-review must-fix #6). Depends on: T001.
- [x] T009 Write `libs/persistence/prisma/migrations/00NN_.../migration.sql` (data-model.md's exact
      SQL): the two `organizations` columns, the `oncall_escalation_approvals` table + RLS policy
      (mirrors `0042_org_memory_citations_and_manual`), and the
      `landfall_list_open_incident_tenant_ids()` SECURITY DEFINER function (mirrors `0012`). Depends
      on: T008. Run `pnpm nx run persistence:db:generate` after.
- [x] T010 [P] Widen `OnCallService`'s API surface (research.md R11, senior-review must-fix #8):
      promote `timeline()` and `isOpen()` from `private` to `public` (or add thin public wrappers),
      and add `assembleJoinState(slug, incidentId): Promise<{resolution, presence, acked, joinStates, timeline}>`
      — a superset of the existing `getJoinStates()` assembly, additionally exposing each responder's
      page-draft timestamp so the sweep can compute `isOutstandingPastTimeout`. `getJoinStates()`
      itself is unchanged (still returns `{items}`) — this is additive, not a breaking change.
      Unit/spec coverage: extend `apps/core-api/src/oncall/oncall.controller.spec.ts` or add a
      focused spec confirming `assembleJoinState()`'s output matches `getJoinStates()`'s for the same
      input.

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 4 - Standing pre-approval (Priority: P1 — MOVED FIRST, 2026-08-19)

**Why first**: raised from P2 to P1 and moved ahead of US1 in execution order (though spec.md keeps
it as User Story 4 for narrative reasons) because US1's sweep needs a real approval service to bind
to from its first version — there is no longer a safe stub to bind instead (research.md R5: the
original `AlwaysRefuseApprovalPort` stub concept is subsumed by simply building the real thing,
which itself defaults to "no rows yet = refuse", achieving the same fail-closed property without a
separate stub class).

**Goal**: An org admin can grant/revoke a standing, audited, content-bound approval; edits to the
underlying config auto-invalidate it; the sweep can read its current validity.

**Independent Test**: Grant, verify recorded; edit config, verify auto-invalidated; revoke, verify
recorded; re-grant, verify valid again — all via the approval + config endpoints, no sweep or
incident required.

### Tests for User Story 4

- [x] T011 [P] [US4] Integration tests in NEW `apps/core-api/test/integration/oncall-escalation-approval.integration-spec.ts`
      (Testcontainers): grant records `{action:'granted', policyVersion, actorUserId, actorName}`;
      revoke records `{action:'revoked', ...}`; status fold reports `valid:true` after grant,
      `valid:false, reason:'approval-revoked'` after revoke; editing config after a grant flips
      status to `valid:false, reason:'approval-version-mismatch'` with NO explicit revoke call;
      re-granting after a version mismatch produces `valid:true` again with the new version;
      non-admin grant/revoke attempts → 403. Write first; must fail before T013/T014/T015.

### Implementation for User Story 4

- [x] T012 [US4] Implement `EscalationConfigService` in `apps/core-api/src/oncall/escalation-config.service.ts`
      — `get(tenantId)` (via `orgByTenantId`, applies documented defaults for NULL columns) and
      `set(tenantId, {timeoutMinutes, fallbackResponders})` (validates `timeoutMinutes > 0` integer,
      each fallback entry has non-empty `responderId`+`displayName`; writes via `withTenant`).
      Depends on: T009.
- [x] T013 [US4] Implement `EscalationConfigController` (`GET`/`PUT /o/:slug/oncall/escalation-config`)
      in `apps/core-api/src/oncall/escalation-config.controller.ts` — `GET` uses
      `RequirePermission('member', ...)`, `PUT` uses `RequirePermission('admin', ...)`, both behind
      `SessionAuthGuard`+`PoliciesGuard` (mirrors `oncall-egress.controller.ts`). `PUT`'s response
      includes `approvalStatus: 'invalidated'|'unchanged'` by checking T015's service before/after
      the write. Depends on: T012.
- [x] T014 [US4] Implement `EscalationApprovalService` in `apps/core-api/src/oncall/escalation-approval.service.ts`
      — `getStatus(tenantId)` (folds the latest `OnCallEscalationApproval` row against
      `escalationPolicyVersionOf(currentConfig)`, per data-model.md's validity rule), `grant(tenantId, actorUserId)`
      (resolves `actorName` server-side against `prisma.user`, mirrors `IncidentsService.appendEvent`'s
      resolution — never trusts a client-supplied name), `revoke(tenantId, actorUserId)` (idempotent
      — a no-op 200 if already revoked/absent). All inside `withTenant`. Depends on: T006, T009, T012.
- [x] T015 [US4] Implement `EscalationApprovalController` (`GET`/`POST`/`DELETE /o/:slug/oncall/escalation-approval`)
      in `apps/core-api/src/oncall/escalation-approval.controller.ts` — `GET` member-readable,
      `POST`/`DELETE` admin-only, same guard stack as T013. Depends on: T014.
- [x] T016 [US4] Register `EscalationConfigService`, `EscalationConfigController`,
      `EscalationApprovalService`, `EscalationApprovalController` in `apps/core-api/src/oncall/oncall.module.ts`.
      Depends on: T013, T015.

**Checkpoint**: Standing approval fully functional and independently testable — no sweep/incident
required. This is the constitutional precondition US1 needs.

---

## Phase 4: User Story 1 - Silence past the timeout escalates automatically (Priority: P1) 🎯 MVP

**Goal**: A periodic sweep detects a page outstanding past the org's timeout (no ack, no join),
checks the standing approval, and — only if valid — drafts, approves, and SENDS the next-level page
via the org's fallback responder list, recording the escalation on the timeline.

**Independent Test**: Page a responder, let a short configured timeout elapse with no ack/join with
a valid standing approval granted, verify the next fallback-list responder is actually paged
(delivered, not just drafted) and a timeline event records it.

### Tests for User Story 1

- [x] T017 [P] [US1] Integration tests in NEW `apps/core-api/test/integration/oncall-escalation.integration-spec.ts`:
      escalate-on-timeout via fallback list, with a granted approval, actually sends (not just
      drafts — assert `comms.message.sent`, not merely `comms.message.drafted`); no-escalate when
      acked/joined before timeout; no-escalate on a late-ack race (ack lands seconds before the
      sweep tick observes it); **with NO approval granted, confirm every above "escalates" scenario
      instead produces `oncall.escalation.refused` with `reason:'no-approval'` and zero sends** —
      proving the fail-closed default is real. Write first; must fail before T019-T021.

### Implementation for User Story 1

- [x] T018 [US1] Implement the send-path helper in `apps/core-api/src/oncall/oncall.service.ts` (or a
      new focused helper file if `oncall.service.ts` is getting large): given a responder + level +
      round, call `CommsService.draft()` with an explicit `escalationIdempotencyKey(...)` override
      (NOT the key `buildPagingNotification` would default to — collision risk, research.md R9) AND
      the FR-009 extra payload fields data-model.md specifies (`escalationLevel`, `chainRef: {source,
      policyRef?}`, `standingApprovalVersion`) passed through `draft()`'s `extra` argument the same
      way feature 028's paging already threads `idempotencyKey`/`responderId`/`dashboardUrl`
      (`comms.service.ts:85-95`) — these three fields are NOT optional additions, they are what
      FR-009 requires be recorded and what T026's frontend renderer will read. Then
      `CommsService.approve(messageId, approvedBy: <approval's granting actorUserId>)`, then
      `CommsService.send(messageId)`. On any `canSend` refusal, record it on the timeline rather than
      swallowing it. Depends on: T010.
- [x] T019 [US1] Implement `EscalationSweepService` in `apps/core-api/src/oncall/escalation-sweep.service.ts`:
      `@Cron(CronExpression.EVERY_MINUTE)`. Tenant fan-out via `landfall_list_open_incident_tenant_ids()`
      + `withTenant` per tenant (research.md R1/R2). Per tenant: `EscalationApprovalService.getStatus()`
      first — if invalid, for each incident with an outstanding page, append
      `escalationRefusedEvent(resolutionSeq, reason, at)` and STOP for that incident (never proceed
      to chain resolution when refused). If valid: for each OPEN incident (via `OnCallService.isOpen()`,
      T010) with a paged responder where `isOutstandingPastTimeout()` (T005) is true (timeout clock
      from SEND time per FR-007a, not draft time), call `buildEscalationChain({orgFallback: <T012's
      config, widened to full OnCallResponder>})` + `resolveNextEscalation()` (existing,
      round-filtered via T002's fix), then dispatch per `EscalationStep.outcome`:
        - `'next-level'`: T018's send-path, then append the FIXED `escalationPagedEvent(resolutionSeq, ...)`.
        - `'chain-exhausted'`: handled in Phase 5 (US3) — this task stubs the case, Phase 5 fills it in.
        - `'no-chain'`: no-op (FR-006), no event appended beyond what config/status already shows.
      Depends on: T002, T004, T005, T009, T014, T018.
- [x] T020 [US1] Add overlap-safety tick lock (research.md R1 addendum): copy
      `SloBurnRateCache.acquireTick()`/`releaseTick()`'s Redis compare-and-delete shape, TTL shorter
      than 60s, into `EscalationSweepService`. Cost optimization, not correctness — document this
      explicitly in the code comment (idempotency key + timeline-derived fold are the actual
      correctness guarantee). Depends on: T019.
- [x] T021 [US1] Register `EscalationSweepService` + `ScheduleModule.forRoot()` in
      `apps/core-api/src/oncall/oncall.module.ts`. Depends on: T016, T019.

**Checkpoint**: User Story 1 fully functional — fallback-list escalation, actually sends, gated by a
REAL (not stubbed) standing approval.

---

## Phase 5: User Story 2 - Chain from PagerDuty when configured, else org fallback (Priority: P1)

**Goal**: Chain resolution also follows the org's PagerDuty escalation policy when configured/resolvable.

**Independent Test**: Given a fixture PD escalation policy for one org and a fixture fallback list
for another, verify resolution picks the right source for each.

### Implementation for User Story 2

- [x] T022 [US2] Wire `EscalationSweepService` to try the PD-policy branch (`buildEscalationChain({policyLevels: <#212's readEscalationPolicy(...) output>})`)
      before falling back to the org fallback list, per FR-004/FR-005. `[BLOCKED: #212]` for binding
      the REAL adapter call (`libs/integrations/src/pagerduty-adapter.ts` has no
      `readEscalationPolicy` today, confirmed research.md R9) — until #212 lands, `policyLevels`
      stays `undefined` and every org escalates via its fallback list (US1 already fully functional
      standalone). Catch `readEscalationPolicy`'s thrown errors and record an honest `lookup-failed`
      timeline note (FR-014) — this outcome is NOT representable inside `EscalationOutcome`, so it's
      handled at this call site, not inside `libs/oncall`. When a PD lookup fails AND a fallback list
      IS configured, resolution proceeds via the fallback list per FR-005, but the timeline note MUST
      mark this as a failure-triggered substitution (e.g. `reason: 'pd-lookup-failed'`) — distinct
      from the ordinary "org has no PD policy configured at all" fallback case, which carries no such
      flag (FR-005/FR-014's honesty requirement). Depends on: T019.
- [x] T023 [US2] Integration test addition in `oncall-escalation.integration-spec.ts`: PD-unconfigured
      org still escalates via fallback list (unblocked today, already covered by T017); neither
      configured → `no-chain` recorded honestly (unblocked today); PD-configured org escalates via
      PD levels — `[BLOCKED: #212]`, added as a skipped/pending case with a comment pointing at #212
      until it lands. Depends on: T022.

**Checkpoint**: PD branch ships pre-wired, unblocks automatically once #212 lands, no rework needed.

---

## Phase 6: User Story 3 - An exhausted chain is loud, never silent (Priority: P1)

**Goal**: When every level of the resolved chain has been tried with no ack/join, append exactly one
loud `oncall.escalation.exhausted` event, AND render it visibly in the room feed.

### Implementation for User Story 3

- [x] T024 [US3] Fill in T019's `'chain-exhausted'` stub in `EscalationSweepService`: check the
      timeline for an existing `oncall.escalation.exhausted` event for that `resolutionSeq` first
      (FR-011) and only then append one via the (already-correct, unmodified) `escalationExhaustedEvent`
      builder. Depends on: T019.
- [x] T025 [US3] Integration test in `oncall-escalation.integration-spec.ts`: two-level fixture chain
      exhausts → exactly one `oncall.escalation.exhausted` event (`levelsTried` as an ascending
      ARRAY, e.g. `[1,2]`, not a count); repeated/overlapping sweep ticks after exhaustion → still
      exactly one. Depends on: T024.
- [x] T026 [US3, FR-011b, research.md R13] Add render-case entries for `oncall.escalation.paged`,
      `oncall.escalation.exhausted`, and `oncall.escalation.refused` to
      `apps/web/src/features/warroom/messageRenderers.tsx` (path confirmed via `/speckit.analyze`,
      2026-08-19 — the file currently falls through to an unrendered generic case for every
      `oncall.*` type). Each renders a short human-readable summary line (e.g. "Escalated to Level 2
      (Sam Okafor) — no answer from Level 1"). Extend `messageRenderers.test.tsx` with cases for all
      three new render entries. Depends on: T024, T003.

**Checkpoint**: US1+US2+US3+US4 — the full P1 scope — functional; escalation is never silently
swallowed (running out of chain, PD lookup failure, missing config, or missing approval all produce
a visible, honest, RENDERED outcome).

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T027 [P] Overlapping-sweep-tick idempotency test (SC-002): fire two sweep passes
      concurrently/back-to-back against the same unanswered round and assert exactly one page is
      sent per level, never two. Depends on: T020.
- [x] T028 [P] Restart-safety test (SC-005): a unit test on `isOutstandingPastTimeout()` proving it's
      computed purely from its explicit parameters, no field read from process-local/module-level
      state. Depends on: T005.
- [x] T029 Freeze-on-close regression test: `EscalationSweepService` MUST NOT evaluate or escalate an
      incident that is not OPEN (FR-012), via `OnCallService.isOpen()` (T010). Depends on: T019.
- [x] T030 Reconfigured-timeout regression test: lowering `timeoutMinutes` mid-incident is honored by
      the *next* sweep tick using the current value, not a value captured at page-send time
      (FR-013). Depends on: T019.
- [~] T031 Run `quickstart.md` end-to-end (Testcontainers harness or local) and confirm every
      numbered step's expected outcome; fix any drift found before marking this feature ready for
      review. Depends on: T011, T017, T023, T025, T026, T027, T028, T029, T030. **Honest status**:
      NOT executed as a literal live-browser/manual-curl walkthrough this pass — the equivalent
      behavior (every numbered step's scenario) is covered by the two Testcontainers integration
      specs instead, both green against real Postgres/RLS. Same class of gap this repo's convention
      already records elsewhere (CLAUDE.md's T057/T043 precedent) rather than glossed over.
- [x] T032 Full monorepo `typecheck` clean; `libs/oncall` + `core-api` unit suites green; the new
      Testcontainers integration specs green. Paste real pass counts into this file's own
      "Implementation status" note (mirrors this repo's convention — see CLAUDE.md's Active-plan
      entries for the expected format) before opening the PR. See "Implementation status" below.

---

## Implementation status (2026-08-19)

**CODE COMPLETE, 31/32 tasks done** (T031 partial — see its own note above) on branch
`20260819-121251-oncall-escalation-loop`.

Three real bugs found and fixed live during implementation, beyond the one (R8's `resolutionSeq`
defect) already found and fixed during planning:
1. **`EscalationApprovalService.grant()`'s own return value omitted `actorUserId`/`actorName`**
   (caught by `escalation-approval.spec.ts`) — a freshly-granted approval's response reported an
   empty `approvedByUserId`/`approvedByName` rather than what was actually just written.
2. **The sweep gated "outstanding past timeout" on the ORIGINAL roster's send time even after an
   escalation had already advanced past it** (caught by the integration suite's US3 exhaustion
   test) — a freshly-escalated fallback responder would have been judged "chain exhausted" on the
   very next sweep tick, with no timeout window of their own at all. Fixed: the sweep now gates on
   whichever level is CURRENTLY being waited on (the original roster if nothing has escalated yet,
   otherwise the most recent `oncall.escalation.paged` event's own timestamp for the highest
   attempted level).
3. **A genuine concurrency race**: `OnCallService.sendEscalationPage()`'s original idempotency check
   read the timeline ONCE before drafting, so two truly-concurrent sweep ticks (exercised by the
   integration suite's overlapping-tick test via `Promise.all`) could both pass the check and both
   successfully draft a duplicate page — `CommsService.draft()`'s own retry loop re-checks only its
   `expectedSeq`, never the idempotency key. Fixed: the draft step now re-reads the timeline and
   re-checks the idempotency key on EVERY retry attempt (the same shape `OnCallService.appendAckIfAbsent`
   already uses for exactly this class of race), so the loser of a race observes the winner's draft
   and returns `drafted-only` instead of appending a second one.

**Regression**: `libs/oncall` unit suite 124/124 (11 suites); `core-api` unit suite 1220/1220 (113
suites, incl. the two new `escalation-config.spec.ts`/`escalation-approval.spec.ts` and the
structural guards — `no-bare-slug-org-reads`, `app-module-graph`, `module-exports`,
`identity-lookup-shape` — all still green); `web` unit suite 291/291 (49 suites, incl. the extended
`messageRenderers.test.tsx`); the two new Testcontainers integration specs
(`oncall-escalation.integration-spec.ts` 11/11, `oncall-escalation-approval.integration-spec.ts`
7/7) both green against a real Postgres with migration `0045` applied and RLS enforced. Full
`typecheck` clean across `core-api`, `web`, `oncall`, `persistence`, plus every other
`nx --affected`-reported project (`observability`, `sandbox-worker`, `testing`, `events`, `auth`).

**Honest gaps, recorded rather than glossed over**:
- T031 (see above): no literal live/manual quickstart walkthrough this pass.
- **`EscalationSweepService.sweep()` itself (the `@Cron` tenant-discovery entrypoint) has no
  automated test coverage** — the Testcontainers harness applies the Prisma schema via `db push`
  only (never raw migration SQL), so `landfall_list_open_incident_tenant_ids()` does not exist in
  that environment. This mirrors an EXISTING, already-accepted gap in this exact codebase:
  `SloEvaluatorService.evaluateAll()` (the SLO feature's own `@Cron` tenant-discovery entrypoint,
  same SECURITY DEFINER pattern) has the identical gap — only its narrower `evaluateOne()` is
  integration-tested, exactly the split this feature's own `sweepTenant()`/`sweep()` follows.
- **Ack support for an escalated FALLBACK responder is not implemented.** `join-state.ts`'s
  `joinStates()` fold, and the room's existing `POST .../oncall/ack` endpoint, both operate only
  over the PagerDuty-resolved roster (`resolution.responders` from `oncall.resolved`) — a fallback
  responder (who exists only in `organizations.escalation_fallback_responders`, never in a PD
  resolution) has no way to acknowledge a page through the existing ack mechanism once escalated to
  them. The escalation loop still functions correctly without it (time alone gates further
  escalation past that level, and the room/Slack page still tells them what's happening), but a
  fallback responder who WANTS to actively silence the timer by acking cannot do so today — a real,
  scoped follow-up, not silently assumed to already work.
- **The PD-policy branch (User Story 2's PagerDuty half) is wired but not live-tested against a real
  adapter** — `[BLOCKED: #212]` as designed (T022/T023): `buildEscalationChain({policyLevels})`
  already accepts the shape #212 will produce, and the org-fallback path (this PR's actual, fully
  tested MVP) has zero dependency on it.


## Dependencies & Execution Order

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 4 / standing approval (Phase 3)**: Depends on Foundational only. Runs FIRST because
  US1's sweep needs a real approval service to bind to (no safe stub exists once #211 is absorbed
  directly rather than left external).
- **User Story 1 (Phase 4)**: Depends on Foundational + Phase 3 (needs `EscalationApprovalService`
  for its fail-closed gate to be real, not stubbed). Independent of US2/US3 for its own MVP
  demonstration (fallback-list-only).
- **User Story 2 (Phase 5)**: Depends on Phase 4 (extends `EscalationSweepService` US1 already
  created). Its PD-adapter-binding task is additionally `[BLOCKED: #212]`.
- **User Story 3 (Phase 6)**: Depends on Phase 4. Independent of Phase 5.
- **Polish (Phase 7)**: Depends on Phases 3-6 all complete.

### Notes on the one `[BLOCKED: #212]` task

T022/T023's PD case is written so the behavior this feature owns ships and is fully tested today;
only the literal call into #212's not-yet-existing real adapter binding is blocked. This mirrors
story #208's sequencing against #206/#207. The fallback-list path (US1, fully unblocked) is this
feature's real MVP — #212 is a pure enhancement layered on top with zero rework required when it
lands (research.md R6/R9).
