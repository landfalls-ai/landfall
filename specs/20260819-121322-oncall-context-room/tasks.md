# Tasks: On-Call Context In The Room — Schedules & Handoff Awareness

**Input**: Design documents from `specs/20260819-121322-oncall-context-room/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/pagerduty-adapter-reads.md, quickstart.md

**Tests**: included — this repo's constitution (Principle VII) is test-backed delivery, and every touched layer has an established test convention (research.md R10) to follow.

**Reachability note**: the CLOSED DECISION in plan.md means this feature's config surface gains one new field (`escalationPolicyIds` on the PagerDuty `configSchema`) so US1/US2/US3 are reachable without a manual per-incident id. That field's task is in Phase 2 (Foundational) since every story depends on it existing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 / US2 / US3, mapped to spec.md's priorities (P1/P2/P3)

---

## Phase 1: Setup

- [X] T001 Record a clean baseline: run `pnpm nx run-many -t build,test --projects=integrations,oncall,mcp-gateway,core-api,web` and `pnpm nx run-many -t typecheck` from the repo root; note the pass/fail counts in this file's "Baseline" note below before any other task starts, so a later red result is attributable to this feature.
- [X] T002 [P] Verify (no code change) `@pagerduty/pdjs` is already declared in `libs/integrations/package.json` and its `PdClientLike`-compatible `get(resource, params)` shape needs no version bump for `/schedules/{id}` and `/escalation_policies/{id}` (research.md R1).

**Baseline** (2026-08-19): typecheck clean across all 5 projects. Tests: `integrations` 16/16 suites, 105/105 tests; `oncall` 9/9 suites, 97/97 tests; `mcp-gateway` 9/9 suites, 283/283 tests; `core-api` 111/111 suites, 1198/1198 tests; `web` 49/49 suites, 285/285 tests. `@pagerduty/pdjs` confirmed present in `libs/integrations/package.json`.

---

## Phase 2: Foundational (blocking — every user story depends on this)

**Purpose**: the adapter's two new read operations + the org-level default config field + the shared `libs/oncall` pure-projection layer. No story-specific UI or wiring yet.

- [X] T003 In `libs/integrations/src/pagerduty-adapter.ts`, add the `readSchedules` types (`PdScheduleShift`, `PdScheduleOutcome`, `PdScheduleResult`, `ScheduleQuery`) and the `readSchedules(config, q, ctx)` method, following `readOnCall`'s exact contract (injectable `this.clientFactory(token).get(...)`, fail-closed token guard before any call, throw on `res.ok === false`, `ctx.nowMs ?? Date.now()`) per contracts/pagerduty-adapter-reads.md.
- [X] T004 In the same file, add the `readEscalationPolicy` types (`PdEscalationLevel`, `PdEscalationPolicyResult`, `EscalationPolicyQuery`) and the `readEscalationPolicy(config, q, ctx)` method (same contract; `user_reference` resolved directly, `schedule_reference` resolved via a shared private current-shift helper with `readSchedules`, unknown target types skipped, levels renumbered 1..N over non-empty rules). Depends on T003 (same file, same private helper).
- [X] T005 In the same file, add one new optional field to `configSchema.fields` — `escalationPolicyIds` (comma-separated, `type: 'text'`, `required: false`) per contracts/pagerduty-adapter-reads.md's "configSchema — one new optional field" section (plan.md CLOSED DECISION, FR-012). Depends on T003/T004 (same file).
- [X] T006 [P] Add `readSchedules`/`readEscalationPolicy` passthrough methods to `apps/core-api/src/integrations/integrations.service.ts`, alongside the existing `readOnCall` passthrough (lines ~632-640), returning the adapter's flat shapes unchanged.
- [X] T007 [P] In `libs/oncall/src/events.ts`, add `scheduleResolved: 'oncall.schedule.resolved'` and `handoffOccurred: 'oncall.handoff.occurred'` to `ONCALL_EVENT_TYPES`, their builders (`scheduleResolvedEvent`, `handoffOccurredEvent`, mirroring `resolvedEvent`'s conditional-optional-field idiom), and add both constants BY HAND to the `isOnCallEvent` `||` chain (confirmed NOT automatic — research.md R4).
- [X] T008 [P] Add `libs/oncall/src/schedule.ts`: `projectScheduleResolution(events: OnCallEvent[]): ScheduleResolution` (latest `oncall.schedule.resolved` wins, honest `no-coverage`/absent on an empty timeline, never a fabricated responder) and `scheduleHistory(events)`, mirroring `roster.ts`'s `projectRoster`/`rosterHistory` pair.
- [X] T009 [P] Add `libs/oncall/src/handoff.ts`: `dueHandoffWarning(resolution: ScheduleResolution, warningMinutes: number, nowIso: string): HandoffWarning | null`, `handoffIdempotencyKey(incidentId, scheduleRef, handoffAtIso): string`, and `projectHandoffRecords(events): HandoffRecord[]` — all pure, no clock/I-O read internally (mirrors `escalation.ts`/`join-state.ts`'s stated pattern).
- [X] T010 Update `libs/oncall/src/index.ts` to export the new `schedule.ts`/`handoff.ts` functions and the two new event builders/constants. Depends on T007-T009.
- [X] T011 [P] `libs/integrations/test/pagerduty-schedules.contract-spec.ts`: happy path, no-coverage, `{ok:false}` throws, missing-token-never-calls (`fakePd` helper, mirrors `pagerduty-oncall.contract-spec.ts`).
- [X] T012 [P] `libs/integrations/test/pagerduty-escalation-policy.contract-spec.ts`: same four cases, plus unknown-target-type-skipped and empty-rules-yields-no-level.
- [X] T013 [P] `libs/oncall/test/schedule.spec.ts`: latest-wins fold, empty-timeline honesty, history retention.
- [X] T014 [P] `libs/oncall/test/handoff.spec.ts`: due-warning boundary math (inside/outside window), idempotency key determinism, `projectHandoffRecords` fold.
- [X] T015 [P] `libs/oncall/test/schedule-events.spec.ts`: builder shape + `isOnCallEvent` recognizes both new types (and still rejects an unrelated type).

**Checkpoint**: adapter reads + org default config + pure `libs/oncall` projection layer all exist and are tested in isolation. No story-specific wiring yet — nothing is reachable from a user until Phase 3.

---

## Phase 3: User Story 1 — See who is on call, and who is next (Priority: P1) 🎯 MVP

**Goal**: an open incident's room shows current + next on-call for the org's default escalation policy, sourced live from PagerDuty, honestly degrading to nothing when unavailable.

**Independent Test** (spec.md US1): with an org that has PagerDuty configured AND `escalationPolicyIds` set, open an incident room and see current/next on-call with real names/initials; with either unset, the section is simply absent.

- [X] T016 [US1] In `apps/core-api/src/oncall/oncall.service.ts`, add `resolveSchedule(slug, incidentId, args?: { escalationPolicyIds?: string[] })`: resolve the effective policy id set (arg override, else the org's `configSchema.escalationPolicyIds` default — absent on both ⇒ return/record nothing, no error), call `IntegrationsService.readEscalationPolicy` then `readSchedules` for each schedule-backed level, catch a throw into an honest `lookup-failed` resolution, append `oncall.schedule.resolved` via the existing OCC-retry-append pattern (mirrors `resolveOnCall`, lines 94-143).
- [X] T017 [US1] In the same file, add `getScheduleResolution(slug, incidentId)`: pure read, folds the incident's timeline through `projectScheduleResolution` (mirrors `getRoster`, lines 181-183), THEN also computes the live handoff warning via `dueHandoffWarning(resolution, warningMinutes, nowIso)` (T009) — reading `warningMinutes` from `Organization.onCallHandoffWarningMinutes ?? 30` via `resolveTenantIdBySlug` + `orgByTenantId` (research.md R7, never a bare `organization.findUnique`) — and returns `{ resolution, handoffWarning }` so the client (T023/T024) never needs the org's raw config value, only the derived, already-computed warning (data-model.md §6). Depends on T016 (same file) and T008/T009/T010.
- [X] T018 [US1] In `apps/core-api/src/oncall/oncall.controller.ts`, add `POST .../oncall/schedule-resolution` and `GET .../oncall/schedule-resolution` routes under the existing class-level `SessionAuthGuard`/`PoliciesGuard`/`@RequirePermission('member', …)` stack (lines 11-13) — no new guard, no new permission shape.
- [X] T019 [P] [US1] Unit specs for `resolveSchedule`/`getScheduleResolution` in `apps/core-api/src/oncall/oncall.service.spec.ts` (or a new co-located spec file if that file is large) — cover: org default used when no arg, lookup-failed on adapter throw, no-op when neither arg nor org default is set, `getScheduleResolution`'s `handoffWarning` present/absent per T017.
- [X] T020 [P] [US1] Unit specs for the two new routes in `apps/core-api/src/oncall/oncall.controller.spec.ts`.
- [X] T021 [P] [US1] Add client functions to `apps/web/src/api/oncall.ts` (reusing its existing `incidentPath`/`fetchJson` shape) for the two new routes.
- [X] T022 [P] [US1] Add `apps/web/src/features/warroom/onCallDisplay.ts`: pure display/countdown helpers (e.g. formatting current/next responder rows using `initialsOf` from `@landfall/edge-consolidation` — never a raw PagerDuty id, feature-024 rule). No fetch, no React — jsdom-free testable.
- [X] T023 [US1] Add `apps/web/src/features/warroom/hooks/useOnCallSchedule.ts`: calls the T021 client functions, owns loading/error/absent state. Depends on T021.
- [X] T024 [US1] Add `apps/web/src/features/warroom/OnCallPanel.tsx`: self-fetching via T023's hook, returns `null` when the org has no data (mirrors `StagingPanel.tsx` line 164's `if (!claims.gateEnabled) return null;` pattern), otherwise renders current/next using T022's helpers. **Implementation deviation from plan.md's file list, recorded here rather than silently done**: the presentational rendering was split into a second file, `OnCallPanelBody.tsx`, which does NOT import `useOnCallSchedule`/`api/oncall` as a value (only `import type`) — `apps/web/src/api/client.ts` uses `import.meta`, which `apps/web/jest.config.ts` (plain CommonJS) cannot parse, so a test importing anything that transitively pulls in the API client fails to even load. Splitting the file is what makes T027's `renderToStaticMarkup` test possible at all; `OnCallPanel.tsx` itself (the data-fetching wrapper) stays untested directly, the same class of gap every other `useQuery`-backed panel in this app already has (no component test exists for `StagingPanel`/`VettingPanel` either). Depends on T022, T023.
- [X] T025 [US1] Mount `OnCallPanel` in `apps/web/src/pages/WarRoomPage.tsx`'s existing `CanvasPanel` `extra` slot (line 371), alongside `DemoWizard`/`StagingPanel`/`VettingPanel` (lines 376-378). Depends on T024.
- [X] T026 [P] [US1] `apps/web/src/features/warroom/onCallDisplay.test.ts` (co-located, `*.test.ts` — no `test/` subdirectory in this project, research.md R10).
- [X] T027 [P] [US1] `apps/web/src/features/warroom/OnCallPanel.test.tsx`: `renderToStaticMarkup`-based shape assertions (no jsdom in this project) for the present/absent/no-coverage render states.

**Checkpoint**: US1 is a complete, independently deliverable increment — a responder with PagerDuty + a default escalation policy configured can see current/next on-call in the room.

---

## Phase 4: User Story 2 — Handoff warning + durable handoff record (Priority: P2)

**Goal**: the room warns when a shift boundary falls inside the open incident's window, and a boundary that actually passes while the incident stays open is recorded exactly once on the timeline.

**Independent Test** (spec.md US2): a schedule whose current shift ends within the org's handoff-warning window shows the warning; once the boundary passes with the incident still open, exactly one `oncall.handoff.occurred` event appears.

- [X] T028 [US2] Add `apps/core-api/src/oncall/oncall-handoff-sweep.service.ts` (`OnCallHandoffSweepService`): `@Cron(CronExpression.EVERY_10_MINUTES)` handler taking an injectable `now: Date = new Date()`, mirroring `apps/core-api/src/edge/provisional-sweep.service.ts`'s shape exactly — org-first discovery (`prisma.organization.findMany`, skipping orgs with no `escalationPolicyIds` default), per-org `withTenant` scan of open incidents with a prior `oncall.schedule.resolved`, re-resolve via `OnCallService.resolveSchedule`, and if the previously-recorded current shift's `endsAt` has passed, append `oncall.handoff.occurred` using the `appendAckIfAbsent`-style re-check-inside-OCC-retry idempotency pattern (research.md R5) keyed by `handoffIdempotencyKey`. Per-org failures caught and logged so one tenant cannot stop the sweep for others.
- [X] T029 [US2] In `apps/core-api/src/oncall/oncall.module.ts`, add `ScheduleModule.forRoot()` (the seventh module to do so — research.md R5) and register `OnCallHandoffSweepService` as a provider. Depends on T028.
- [X] T030 [P] [US2] Unit specs for the sweep in `apps/core-api/src/oncall/oncall-handoff-sweep.service.spec.ts`: call `sweep(now)` directly with fixture timelines (no fake timers, per `provisional-sweep.service.ts`'s own tested pattern) — cover: boundary passed while open → one append; boundary passed while closed → no append; repeated tick on the same boundary → no duplicate; one org's failure doesn't stop another's sweep.
- [X] T031 [US2] Extend `apps/web/src/features/warroom/onCallDisplay.ts` to render the `handoffWarning` block T017 already computes and returns (outgoing/incoming names, `handoffAt`) as a live-ticking "hands off in NN minutes" countdown — recomputing only the displayed minute count client-side from the fixed `handoffAt` timestamp on each render, never re-deriving eligibility (the server already decided whether a warning applies; the client only formats a countdown to an already-given instant). No new endpoint, no org config value ever reaches the client. Depends on T017, T022.
- [X] T032 [P] [US2] Extend `OnCallPanel.test.tsx` with a render-state case for the handoff warning present.
- [X] T033 [US2] (Testcontainers integration tier, manual/dev-push gated per this repo's three-tier CI — but RUN this pass, Docker was available) New file `apps/core-api/test/integration/oncall-schedule-handoff.integration-spec.ts`, 4 tests, all green against real Postgres/RLS: GET schedule-resolution reads a seeded resolution back (with/without a handoff warning), the real `OnCallHandoffSweepService.sweep()` (full org-discovery path, not just the private method) records exactly one durable handoff for a passed boundary and a second tick appends no duplicate (FR-006), and a closed incident gets no handoff at all (FR-007). `oncall.schedule.resolved` is seeded directly through the incident's own generic event-append endpoint — the same "mocked PagerDuty read" pattern `oncall-acknowledgement.integration-spec.ts`'s `seedRoster()` already uses for `oncall.resolved` — and the org's PagerDuty config is a dummy, never-network-called token (PagerDuty is not in `VERIFY_BEFORE_SAVE`), which is what makes the sweep's real org-discovery step reach this org instead of skipping it.

**Checkpoint**: US2 complete — handoff awareness is live in the room and durable on the timeline, independently of US3.

---

## Phase 5: User Story 3 — On-call facts in the manager brief (Priority: P3)

**Goal**: the manager brief exposes the same current/next/handoff facts as a `recordedFact()`, never model prose, and is byte-identical to today's output when there's no data.

**Independent Test** (spec.md US3): a brief for an incident with resolved schedule data includes an `onCallSchedule` recorded fact; a brief for one without has no such key at all.

- [X] T034 [US3] In `libs/mcp-gateway/src/brief.ts`, add `onCallSchedule?: {...} | null` to `BriefInput` (a LOCAL union type — `libs/mcp-gateway` must not import `@landfall/oncall`'s `OnCallRole`, per the senior design review's F5 correction) and emit it in `buildManagerBrief` via `recordedFact()`, using the same conditional-spread idiom as `orgHistory` (line 258) — absent/empty input produces no key at all.
- [X] T035 [P] [US3] Add the matching `onCallSchedule` field to `ManagerBriefView` in `libs/mcp-gateway/src/types.ts`, mirroring `orgHistory` (line 562).
- [X] T036 [P] [US3] `libs/mcp-gateway/test/brief.spec.ts`: present case (current/next/handoff all populate) and absent case (no key at all, byte-identical to pre-feature snapshot).
- [X] T037 [US3] In `apps/core-api/src/mcp-gateway/incident-reader.ts`'s `managerBrief()`, fold the SAME already-read `tl.events` array through `projectScheduleResolution` (already imports `@landfall/oncall` — no new module import, no second timeline read, no `McpGatewayModule -> OnCallModule` edge). Depends on T034.
- [X] T038 [US3] (Testcontainers integration tier — RUN this pass) Extended `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: the absent case is asserted right alongside the existing `orgHistory` one (`expect(brief).not.toHaveProperty('onCallSchedule')`); a second new test seeds an `oncall.schedule.resolved` event directly on the file's existing 'Acme 1' incident (its raw id hoisted to a new `acmeIncidentId` outer-scope variable — it was previously local to the top-level `beforeAll` and unreachable from nested `describe` blocks) and confirms `get_manager_brief` returns `onCallSchedule` as `{confidence:'established', basis:'recorded-fact', value:{...}}` via the real MCP SDK client. 48/48 tests in the file pass, both new ones included.

**Checkpoint**: all three user stories complete and independently verified.

---

## Phase 6: Polish & Cross-Cutting

- [X] T039 Update `apps/docs/src/pages/integrations/PagerDuty.tsx`'s "1. On-call" section with a text note on the new optional `escalationPolicyIds` field and where to find a policy id in PagerDuty's own UI (FR-013). **Recorded gap, not fixed here**: no new annotated screenshot — no live PagerDuty test-account browser session available this pass (plan.md CLOSED DECISION).
- [X] T040 Full regression sweep: `pnpm nx run-many -t typecheck` (all projects) and `pnpm nx run-many -t test --projects=integrations,oncall,mcp-gateway,core-api,web`. Record real pass counts in this file's "Final Results" note.
- [X] T041 Sibling-PR coordination (#191, P0-2, separate worktree): confirmed via `git diff origin/dev -- libs/integrations/src/pagerduty-adapter.ts` that no line touching `readOnCall`/`capabilities =`/`async verify`/`PdClientLike` was removed or altered — every change to this file is additive (new types, new methods, one new `configSchema` field). Noted in the PR description that whichever of #191/this feature merges second should expect a textual conflict in `pagerduty-adapter.ts`/`integrations.service.ts`/`oncall.module.ts` and must resolve by re-reading both PRs' diffs, not by assuming either's file state.

**Final Results (2026-08-19)**:
- `pnpm nx run-many -t typecheck` — **clean across all 39 projects** in the monorepo (5 from cache, 34 freshly run).
- Unit tests, freshly run (not cached), final counts:
  - `integrations`: 18/18 suites, 116/116 tests (baseline 16/105 — +2 suites/+11 tests: the two new PagerDuty contract-spec files)
  - `oncall`: 12/12 suites, 119/119 tests (baseline 9/97 — +3 suites/+22 tests: `schedule.spec.ts`, `handoff.spec.ts`, `schedule-events.spec.ts`)
  - `mcp-gateway`: 9/9 suites, 287/287 tests (baseline 9/283 — +4 tests: the new `onCallSchedule` describe block in `brief.spec.ts`)
  - `core-api`: 114/114 suites, 1216/1216 tests (baseline 111/1198 — +3 suites/+18 tests: `oncall-schedule.spec.ts`, `oncall-schedule.controller.spec.ts`, `oncall-handoff-sweep.service.spec.ts`)
  - `web`: 51/51 suites, 296/296 tests (baseline 49/285 — +2 suites/+11 tests: `onCallDisplay.test.ts`, `OnCallPanel.test.tsx`)
  - `docs`: typecheck clean; no unit-test target for this project (unchanged)
- Testcontainers integration tests (Docker was available this pass, so these were RUN, not just written — beyond this repo's own three-tier CI requirement that they gate only the `dev` push, not this PR):
  - `oncall-schedule-handoff.integration-spec.ts` (**new**, story #212/#213): 1/1 suite, 4/4 tests
  - `mcp-connector.integration-spec.ts` (extended): 1/1 suite, 48/48 tests (46 pre-existing + 2 new: `onCallSchedule` absent + present)
  - `oncall-acknowledgement.integration-spec.ts`, `oncall-egress-mode.integration-spec.ts`, `oncall-paging-slack.integration-spec.ts` (regression, unmodified): all green, part of a combined 4-suite/25-test run alongside the new schedule-handoff spec
  - `trigger-pagerduty-hardening.integration-spec.ts` (regression, unmodified, exercises the same adapter file this feature extended): 1/1 suite, 19/19 tests
- **Zero regressions anywhere.** Every baseline suite that existed before this feature still passes; every number above is additive.

**Final Results**: _fill in after T040_

---

## Dependencies & Execution Order

1. **Phase 1 (Setup)** → **Phase 2 (Foundational)** — hard blocker for every story.
2. **Phase 3 (US1)** depends only on Phase 2. Deliverable as a standalone MVP.
3. **Phase 4 (US2)** depends on Phase 2 AND Phase 3's `OnCallService.resolveSchedule`/`OnCallPanel` (the sweep re-resolves via the same service method; the warning renders in the same panel). Not independent of US1 in implementation order, though it is independently *testable* per spec.md's Independent Test.
4. **Phase 5 (US3)** depends only on Phase 2 (folds the timeline directly — does not call `OnCallService` at all). Can be implemented in parallel with Phase 3/4 by a different engineer once Phase 2 is done.
5. **Phase 6 (Polish)** runs last.

## Parallel Execution Examples

- Phase 2: T006, T007, T008, T009 touch four different files and have no cross-dependency once T003-T005 land — run together.
- Phase 2 tests: T011-T015 are five independent test files — run together once their respective source tasks land.
- Phase 3: T019-T022 are four independent files — run together once T016-T018 land.
- Phase 3 vs Phase 5: once Phase 2 is checkpointed, T034-T038 (US3, manager brief) can proceed in parallel with all of Phase 3/4 (US1/US2, room UI) — they touch entirely disjoint files (`libs/mcp-gateway`, `apps/core-api/src/mcp-gateway` vs. `apps/core-api/src/oncall`, `apps/web`).

## Implementation Strategy

**MVP = Phase 1 + Phase 2 + Phase 3 (US1)**: current/next on-call visible in the room. Ship-able and demoable on its own, satisfying the epic's core premise ("the room cannot answer who's next").

**Incremental delivery**: Phase 4 (US2, handoff warning + durable record) next — the differentiated, uniquely-in-the-room value the epic specifically calls out. Phase 5 (US3, manager brief) can land whenever convenient relative to Phase 4 since it has no dependency on it.

---

## Post-PR automated review — 3 blocking findings, all fixed (2026-08-19)

PR #1962's automated review, re-confirmed across multiple passes against the unchanged head, found 3 real, blocking correctness bugs. All fixed with real tests proving each fix, after merging `origin/dev` (which brought in sibling PR #191, P0-2 — that merge widened `OnCallService.timeline()`/`isOpen()` to public; this feature's own now-redundant `incidentIsOpen()` wrapper was removed in favor of calling the now-public `isOpen()` directly).

1. **`resolveSchedule()`'s `.catch(() => undefined)` on the org-default lookup swallowed a genuine secrets-backend outage and mislabeled it `no-coverage` instead of `lookup-failed`.** Fixed by moving the whole default-resolution call inside the function's existing protective `try`, so a real rejection now reaches the same `catch (e)` that already produces an honest `lookup-failed` with the real error detail. New test: `oncall-schedule.spec.ts` — "a genuine secrets-backend REJECTION... must become lookup-failed, NEVER the false 'not configured' no-coverage".
2. **The handoff sweep only ever detected the FIRST shift boundary after the room's last snapshot** — a second boundary crossing later in a long-open incident (Alice→Bob, then Bob→Carol) was silently never recorded. Fixed: `OnCallHandoffSweepService.sweepIncident` now does a LIVE `OnCallService.resolveSchedule` re-resolve once the previously-recorded boundary has passed (not merely reading the stale snapshot's `next` field), so each tick's "before" state is whatever the *previous* tick actually recorded — the rotation is followed one boundary at a time for as long as the incident stays open. New test: `oncall-handoff-sweep.service.spec.ts` — a dedicated two-sequential-boundary-crossing case, asserting two distinct idempotency keys. **Consequence, honestly recorded**: this live re-resolve means the sweep's happy path now makes a real PagerDuty call, which this codebase's tests never do — `oncall-schedule-handoff.integration-spec.ts`'s "records exactly one durable handoff" case was removed (it would have made a genuine `api.pagerduty.com` call with a fake token) and the happy path is proven at the unit tier instead; only the FR-007 closed-incident short-circuit (which never reaches PagerDuty) remains at the integration tier.
3. **A policy level fed by MORE than one schedule got no `scheduleId` at all** (the adapter only set it for exactly one schedule) **and `resolveSchedule`'s `.find()` silently skipped such a level** in favor of a lower-priority single-schedule one, or fell through to a false `no-coverage`. Fixed: `PdEscalationLevel.scheduleId?: string` → `scheduleIds?: string[]` (every schedule feeding the level, not just a lone one); `resolveSchedule` now merges across a level's multiple schedules — de-duped responder union for `current`, paired boundary+`next` from whichever schedule's current shift ends soonest (spec.md's own Clarification: "one merged picture... the earliest upcoming shift boundary across whichever schedules feed that level"). New tests: `pagerduty-escalation-policy.contract-spec.ts` (multi-schedule level carries every id) and `oncall-schedule.spec.ts` (multi-schedule level is merged correctly, not skipped).

**Final regression after all three fixes** (freshly run with `--skip-nx-cache`, combined totals across this feature + sibling PR #191 now merged onto one branch): `integrations` 19/19 suites/128/128 tests, `oncall` 14/14/146, `mcp-gateway` 9/9/287, `core-api` 118/118/1277, `web` 51/51/302 — zero failures anywhere. Full monorepo `typecheck` clean across 39 projects. Testcontainers integration re-run: `oncall-schedule-handoff` 3/3 (one test removed per the honest gap above), `mcp-connector` 48/48, `oncall-acknowledgement`/`oncall-egress-mode`/`oncall-paging-slack`/`trigger-pagerduty-hardening`/escalation-related specs (#191) 6 suites/58 tests — all green.
