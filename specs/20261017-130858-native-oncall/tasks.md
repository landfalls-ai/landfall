# Tasks: Native On-Call

**Input**: plan.md, research.md. Read the **Senior design review** table first; it is binding over R3 to R8. Also data-model.md and contracts/http.md.
**Tests**: required. Format: `[ID] [P?] [Story] Description`.

## Phase 1: Foundation

- [ ] T001 Add `luxon` and `@types/luxon` to `apps/core-api/package.json` and the root workspace as needed (review #9). Confirm whether `libs/oncall` reaches `apps/web` or `apps/edge` through `libs/mcp-gateway`; if it does, put the engine in a separate entry that only core-api imports.
- [ ] T002 [P] `libs/oncall/src/native-schedule.ts`, a pure engine per R3 plus review #6 and #8:
  - `whoIsOnCall(schedule, atIso)`;
  - `shiftsUnmerged(schedule, fromIso, toIso)` for the port, and `shiftsMerged(...)` for the UI;
  - `portCurrentNext(schedule, nowIso, horizonDays = 14)`.
  - Exhaustive reference-table tests: weekly, daily and hours shifts; restrictions, including ones that wrap midnight; precedence; overrides (newest wins); gaps; empty layers; start and end bounds; DST in Europe/London, America/New_York and Asia/Jerusalem, including nonexistent and ambiguous handoff times; 90-day and 2000-segment caps.
- [ ] T003 [P] `libs/oncall/src/native-policy.ts` `expandPolicy(policy, resolveTarget, atIso)`:
  - stable levels `repeatIndex * steps.length + stepIndex + 1`;
  - each level `{level, responders, scheduleIds, waitMinutes, skipped?}`;
  - `stableLevels: true` on the chain.
  - Tests.
- [ ] T004 libs/oncall escalation changes (review #2 and #3):
  - `EscalationLevel.waitMinutes?`, `skipped?`, and `EscalationChain.stableLevels?`;
  - `usableLevels` and `buildEscalationChain` keep waits, and do not renumber or drop when `stableLevels`;
  - a new `oncall.escalation.skipped` event builder in `events.ts`, counted by `attemptedEscalationLevels`;
  - `escalationPolicyVersionOf` includes the optional `nativePolicyFingerprint` (review #5), with the FR-016 comment amended.
  - Every existing oncall test stays green; new tests prove PagerDuty and fallback chains are byte-identical.
- [ ] T005 [P] `libs/integrations/src/oncall-types.ts`: `PdEscalationLevel.waitMinutes?`, `skipped?`, and the policy result's `stableLevels?`.
- [ ] T006 Migration `0078_native_oncall` plus the Prisma models per data-model.md: four tables with FORCE RLS, the policy and grants following 0077, `String[] @db.Uuid` for members, and the two `organizations` columns. Then `db:generate`.
- [ ] T007 [P] `libs/contracts/src/dto/native-oncall.ts`: zod for every body in contracts/http.md, including time-zone validation and limits.

## Phase 2: US1 and US2, schedules and overrides

- [ ] T008 `apps/core-api/src/native-oncall/native-oncall.service.ts`:
  - schedule CRUD and archive (refused while in use);
  - PUT layers with stable ids and precedence (review #7);
  - member validation, with member issues for leavers;
  - shifts (merged, at most 90 days) and now/next for the list;
  - overrides (the self rule, `isOrgAdmin`).
  - `AuditService.record` on every write. Everything goes through `withTenant` with an explicit tenant filter. Unit tests.
- [ ] T009 `native-oncall.controller.ts`: class-level `admin`, per-method `member` (review #10), routes per contracts/http.md, and the module. Tests for the self-override rule, guest refusal and another org's 404.

## Phase 3: US3 and US4, policies, provider, source

- [ ] T010 Policies CRUD and archive in the service and controller (refused when it is the default). Source GET/PUT (admin, audited), with the `complete` flag.
- [ ] T011 `native-oncall-provider.ts` implementing `OnCallProvider` per R4 and review #6 and #11:
  - `readOnCall` (step 1 at now), `readSchedules` (unmerged current/next), `readEscalationPolicy` (`expandPolicy`), `defaultEscalationPolicyIds`, `categoryEscalationPolicyId` = null, and draft-only `page`;
  - email and name come from `users`;
  - an unconfigured org gives `lookup-failed` / `not-configured`.
  - Register it unconditionally in `onCallProviders()`. `onCallProviderFor` honours `oncall_source = 'landfall'`. Run `runOnCallProviderConformance`, configured and unconfigured.
- [ ] T012 `OnCallService` (review #1 and #4):
  - `resolveDefaultEscalationPolicy(slug)`;
  - `resolveOnCall` falls back to the default policy ids, for native only.
  - `EscalationConfigService.getByTenantId` fills `nativePolicyFingerprint`.
  - Tests prove PagerDuty orgs are unchanged.
- [ ] T013 `escalation-sweep.service.ts`, native only (review #1, #2, #3, #12):
  - build the native default chain once per tenant per tick;
  - chain precedence: category > default > fallback;
  - the step-1 attempted rule, and step 1's wait for the initial-page gate;
  - `waitMinutes` per current level;
  - append `oncall.escalation.skipped` and advance in the same tick.
  - Tests: step 2 after step 1's wait; skip recorded and advanced; repeat runs and then exhausted; ack stops it; PagerDuty orgs byte-identical.
- [ ] T014 [P] warroom-ui: a room line for `oncall.escalation.skipped` ("Step 2 skipped: nobody on call on Platform secondary"), and the type added to `ChatStream`'s allowlist. Tests.

## Phase 4: UI and docs

- [ ] T015 `libs/org-ui/src/api/nativeOnCall.ts` (all routes, plus the existing escalation-approval status/grant/revoke routes if not already in org-ui), with Edge proxy allow-list rows. Run the allow-list spec.
- [ ] T016 The `oncall` tab in `OrgDashboardPage`, under `libs/org-ui/src/features/oncall/*`:
  - schedules list with now/next/gap;
  - a schedule editor: name, zone (`Intl.supportedValuesOf`), and layers with a member picker, shift, handoff, restrictions, start/end and up/down order, with a warning that saving can change who is on call now;
  - a 14-day shifts list in the schedule zone with the viewer's zone alongside, and visible gaps;
  - overrides (members add for themselves, admins for anyone);
  - a policies editor (steps, targets, waits, repeat);
  - a source panel (select Landfall and the default policy, an incomplete warning, and standing-approval status with Grant and Revoke for admins).
  - Admin-only sections are hidden for members. No em dashes, no raw ids. RTL tests.
- [ ] T017 [P] Docs: `apps/docs` page "Native on-call" (schedules, layers, precedence, restrictions, overrides, policies, repeat, switching the source, re-approving automatic escalation after edits, what is not in this slice). Route, nav, and no screenshot frames. Mark PRODUCT_PLAN.md §12 decided for on-call scheduling.

## Phase 5: Integration and ship

- [ ] T018 `apps/core-api/test/integration/native-oncall.integration-spec.ts`:
  - CRUD and isolation;
  - the self-override rule;
  - source switch;
  - `resolveOnCall` with no body giving native step-1 responders;
  - end to end: page, wait, step 2 paged, a skip recorded;
  - the handoff `sweep()` end to end under the app role recording a native handoff (review #15; if it finds no orgs under RLS, fix the discovery with a SECURITY DEFINER enumerator);
  - PagerDuty-path regressions untouched.
- [ ] T019 `pnpm nx affected -t lint typecheck test --base=origin/dev` with submodules. Run the integration spec alone. Run `nx build core-api` and confirm luxon is in `dist/apps/core-api/package.json`.
- [ ] T020 Screenshots (the On-call tab: schedule, shifts, overrides, policies, source and approval) to `screenshots/`. Write `verification.md`.
- [ ] T021 Tick the tasks, set the status, open the PR with screenshots, merge when green, confirm the deploy.
