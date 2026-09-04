# Tasks: Main-Context Governance Visibility

**Input**: Design documents from `/specs/20260903-101046-shared-context-governance/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: included. The constitution (Principle VII) makes delivery test-backed, and the plan's
Constitution Check carries two Principle II obligations that are only satisfiable by tests. Each
test task is written to fail before its implementation task and pass after.

**Organization**: grouped by user story in spec priority order (US1, US2 at P1; US3, US4 at P2;
US5 at P3), with two cross-cutting phases the spec carries as its own FRs (gate default FR-027/028,
record FR-026). Every task names the exact file(s) it touches.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US5 for story phases; none for setup, foundational, gate-default, record, polish

## Path conventions

Nx monorepo. Backend `apps/core-api/src/…`, integration tests `apps/core-api/test/integration/…`,
shared libs `libs/<name>/src/…` with tests in `libs/<name>/test/…` (or co-located `*.test.ts(x)` in
`libs/warroom-ui`), web `apps/web/src/…`, companion `apps/edge/src/…`, migrations
`libs/persistence/prisma/migrations/…`.

---

## Phase 1: Setup (shared contracts and prerequisites)

**Purpose**: the names, schemas and one operational check everything else depends on.

- [x] T001 Check AWS `dev`/`prod` SSM for an `ADMISSION_GATE_ENABLED` parameter (plan P1): `aws ssm get-parameters-by-path` under each environment's prefix in `deploy/aws/envs/{dev,prod}`; record the result in `specs/20260903-101046-shared-context-governance/research.md` R7 step 3. If a `false` value exists, plan its flip via `terraform apply -target='module.app_instance.null_resource.redeploy_compose'` only, after Phase 8 merges. Do not run an untargeted apply.
- [x] T002 [P] Create `libs/contracts/src/dto/governance.ts`: `RETRACTION_DELIVERY_MODES = ['urgency-routing','always-interrupt','next-interaction'] as const`, `RetractionDeliveryMode`, `GovernanceSettingsPatchSchema` (`.strict()`, optional `retractionDeliveryMode` enum), `ContextPulledPayloadSchema` (data-model §3 fields, `throughSeq` non-negative int, `channel` enum, `route` enum), `GOVERNANCE_EVENT_TYPES = { pulled: 'governance.pulled' }`. Export from `libs/contracts/src/index.ts`.
- [x] T003 [P] Add contract tests in `libs/contracts/test/governance.spec.ts`: strict patch schema rejects unknown keys and unknown modes; pulled payload rejects `kind !== 'agent'`, negative `throughSeq`, missing `agentInstanceId`.
- [x] T004 [P] Extend `libs/contracts/src/dto/edge-routing.ts`: `INTERRUPT_TRIGGERS` gains `'pulled-item-retracted'`; `InterruptPolicy` gains `retractionMode: RetractionDeliveryMode` with default `'urgency-routing'` in `defaultInterruptPolicy()` and handled by `mergeInterruptPolicy`; `Delivery` gains optional `retraction: { kind: 'finding'|'proposal'; statement: string; removal: RemovalTrail }`. Update `libs/contracts/test/edge-routing.spec.ts` for the new trigger and policy field.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the governance projection, the three reachability fixes, the two FR-018 chokepoints,
and the read route every story renders from. No story work starts until this phase is green.

### Projection (libs/vetting)

- [x] T005 Create `libs/vetting/src/governance.ts` with `projectGovernance(events, opts: { gate: { mode, gateEnabledAt? }, roster: JoinedHumansRoster, now })` returning `GovernanceProjection` per data-model §1–§2: compose `projectClaims` (`claims.ts:138`), `projectVetting` (`vetting.ts:95`), `projectProposals` (`proposals.ts:354`), fold `governance.pulled`, derive `ContextItem.state`, `entry` (incl. `gate-off`/`gate-shadow` reasons when no `claim.admitted` exists), `removals` from `context.flagged/voted/quarantined/restored` on anchor seqs, `pulls`, `closenessToDecision`, `transitions`, `status` (incl. `declaredAt` from `incident.opened`, `stage` from last `stage.changed`), `roster` (members from `roster.members`, agents from `edge.participant.joined`, `current`/`behindSince`/`noAgentBound`). Export `GOVERNANCE_EVENT_TYPES` re-export and all types from `libs/vetting/src/index.ts`.
- [x] T006 [P] Add `libs/vetting/test/governance.spec.ts`: (a) one list interleaves a staged finding and an open proposal ordered by `closenessToDecision` then age; (b) finding `waiting → in-context` on `claim.admitted` with `entry.reason 'bar-met'` and contributions in order; (c) proposal `accepted` → `in-context` with `snapshot`; (d) quarantine of an admitted anchor → `removed` with the full `RemovalTrail`; quarantine of a *staged* anchor → stays `waiting`, no removal; (e) `context.restored` appends `restored`; (f) withdrawn item has `statement ''` and no positions; (g) `gate-off` entry reason when gate mode off and no `claim.admitted`; (h) `grandfathered` reason passes through; (i) pulls: latest per member, only pulls with `throughSeq ≥ entry.atSeq` attach to an item, removed items keep their pulls; (j) roster `current` iff some agent's `lastPullThroughSeq ≥ status.lastChangeSeq`, `noAgentBound` when no join event; (k) determinism: same events → `toEqual` projection.
- [x] T007 [P] Extend `libs/vetting/src/events.ts` and `types.ts`: `votedEvent` payload gains `reason?` (sanitized bound shared with flag reason), `Vote.reason?`, `WrongContextSummaryEntry.voters[].reason?` (fold in `summary.ts:83-107`); `stagedEvent` gains `confidence?` clamped 0..1 (reuse the clamp at `events.ts:127-128`); `ContextItemKind` gains `'verdict'`. Update `libs/vetting/test/vetting.spec.ts` and `summary.spec.ts` for reason pass-through and `libs/vetting/test/claims.spec.ts` for confidence being ignored by admission.

### Reachability fixes (core-api vetting)

- [x] T008 Widen `FLAGGABLE_TYPES` in `apps/core-api/src/vetting/vetting.service.ts:48-54` with `'claim.staged'` and `'proposal.decided'`; map `proposal.decided` to kind `'verdict'` and `claim.staged` to `'finding'` at `:118`. Add a unit test in `apps/core-api/src/vetting/vetting.service.spec.ts` (create if absent, mocking the timeline port) that both types are flaggable and `chat.message` mapping is unchanged.
- [x] T009 Vote reason rule in `apps/core-api/src/vetting/vetting.service.ts:131-146`: `vote()` loads the target event (as `flag()` does at `:118`); when `stance === 'concur'` and target type ∈ {`claim.staged`,`proposal.decided`} and `reason` is empty → `BadRequestException('a reason is required to remove an item from the main context')`; pass `reason` into `votedEvent`. `VoteBody` in `vetting.controller.ts:33` gains `reason?: string`. Unit test both branches in `vetting.service.spec.ts`.
- [x] T010 [P] Accept `confidence?` on the stage body in `apps/core-api/src/vetting/admission.controller.ts:57-62` and thread it through `AdmissionService.stage` (`admission.service.ts:76-105`) into `stagedEvent`. Extend `apps/core-api/test/integration/admission.integration-spec.ts` with a staged claim carrying `confidence: 0.7` that is returned in the projection and does not change admission.

### FR-018: two chokepoints

- [x] T011 Add `BOOKKEEPING_TYPES = new Set(['governance.pulled'])`, `excludeBookkeeping(timeline)` and `agentVisible(timeline, viewer, opts) = admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, opts)` to `apps/core-api/src/vetting/context-filter.ts`; migrate the four production call sites (`incidents.controller.ts:170-171`, `edge/room-state.port.ts:251-257`, `diagnosis/diagnosis.service.ts:181`, `diagnosis/chat-reaction.service.ts:250`) and the routing visibility at `edge/edge-routing.service.ts:420-425` to `agentVisible`. Extend `apps/core-api/src/vetting/context-filter.spec.ts` with a pull row that is dropped.
- [x] T012 [P] Structural test `apps/core-api/src/vetting/context-filter.structural.spec.ts`: grep `apps/core-api/src` (excluding specs and `context-filter.ts`) for `admittedOnly(` and `excludeQuarantined(`; assert zero direct uses remain outside `agentVisible`, so no future call site can bypass the bookkeeping drop.
- [x] T013 [P] Add a bookkeeping deny-list to `apps/core-api/src/realtime/realtime-vetting.filter.ts` `isVisibleToEdge` (`:90-96`): return `false` for `BOOKKEEPING_TYPES` before the `FILTERABLE_TYPES` check, importing the set from `context-filter.ts`. Extend `apps/core-api/test/integration/realtime-vetting-filter.integration-spec.ts`: an appended `governance.pulled` reaches the incident room but never the edge room.
- [x] T014 [P] Add `GOVERNANCE_EVENT_TYPES.pulled` to `UNROUTABLE_TYPES` in `apps/core-api/src/edge/edge-routing.service.ts:111`; assert in `apps/core-api/src/edge/edge-routing.spec.ts` that a pull row never reaches `routeEvent`.

### Schema (moved here from Phase 8 per `/speckit-analyze` I2: Phase 6's settings tests need the column)

- [x] T014a Migration `libs/persistence/prisma/migrations/0053_governance_defaults/migration.sql`: `ALTER TABLE "organizations" ADD COLUMN "retraction_delivery_mode" TEXT;` then `UPDATE "organizations" SET "admission_policy" = COALESCE("admission_policy", '{}'::jsonb) || jsonb_build_object('mode','on','enabledAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));`. Header records the operator decision (2026-09-03) that explicit `off` rows are included and why `enabledAt` is stamped (grandfathering, `claims.ts:271`). Add `retractionDeliveryMode String? @map("retraction_delivery_mode")` to `Organization` in `libs/persistence/prisma/schema.prisma` (tenant-configuration comment in the `:119-151` style, NULL = default). Verify `libs/persistence/test/apply-migrations.ts` replays it; run `pnpm nx run persistence:db:generate`.
- [x] T014b [P] Observability (constitution Definition of Done, `/speckit-analyze` C1): wrap `ContextPullService.record` (T035) and `GovernanceService.view` (T015) in the existing `withSpan` helper used by `apps/core-api/src/incidents/incidents.service.ts:322`, and emit a counter `landfall_governance_pulls_total{outcome="appended"|"deduped"}` through the existing metrics registry in `libs/observability`. Assert the span names in the respective unit specs.

### Read route + realtime + client

- [x] T015 Create `apps/core-api/src/vetting/governance.service.ts`: under `withTenant`, load the timeline (`IncidentsService.getTimeline`), the effective gate (`AdmissionGateService.effectiveGate`), the roster (`JoinedHumansService.foldRoster(timeline, now)`), run `projectGovernance`, and resolve display names through `ParticipantActorService.resolveIdentity` where a payload lacks `displayName`. Register in `apps/core-api/src/vetting/vetting.module.ts`.
- [x] T016 Create `apps/core-api/src/vetting/governance.controller.ts`: `GET o/:slug/incidents/:incidentId/governance`, `@UseGuards(SessionAuthGuard, PoliciesGuard)`, `@RequirePermission('member', { objectType:'organization', param:'slug' })`, returning contracts/governance-view.md's shape with items ordered as specified. Register in `vetting.module.ts`.
- [x] T017 [P] Integration test `apps/core-api/test/integration/governance-view.integration-spec.ts`: seeds two orgs; asserts the route returns status/items/roster/transitions for org A, returns 404/403 for org B's member against org A's incident, and that an edge-scoped session for org A sees the same view (pull data included, per FR-018's human-visibility rule). Follows `addressed-delivery-isolation.integration-spec.ts` for the two-tenant setup.
- [x] T018 [P] Realtime cache map: add `'governance'` to `VettingCache` (`libs/warroom-ui/src/warroom/vettingRealtime.ts:23`) and to `keyFor` in `libs/warroom-ui/src/warroom/hooks/useLiveRoom.ts:54`; in `vettingCachesFor` map prefixes `claim.`, `context.`, `proposal.`, `governance.`, `edge.participant.`, `line.`, and exact `stage.changed`, `status.changed`, `incident.opened` to include `governance`. Extend `libs/warroom-ui/src/warroom/vettingRealtime.test.ts` (incl. `governance.pulled` does NOT invalidate `vetting`/`attention`).
- [x] T019 [P] Web client `libs/warroom-ui/src/api/governance.ts`: `getGovernance(slug, incident)` → `GET …/governance`, `voteProposal(slug, incident, proposalId, { position, reason? })` → `POST …/edge/proposals/:id/vote`; `voteContext` in `libs/warroom-ui/src/api/vetting.ts:161-167` gains `reason?`; `ContextItemKind` unions at `libs/warroom-ui/src/api/vetting.ts:35, :93, :156` and `libs/warroom-ui/src/warroom/hooks/useVetting.ts:28, :60` gain `'verdict'`; `stageClaim` in `libs/warroom-ui/src/api/admission.ts:148-154` gains `confidence?`. Export from `libs/warroom-ui/src/index.ts`.
- [x] T020 Hook `libs/warroom-ui/src/governance/useGovernance.ts`: `useQuery(['governance', slug, incident], getGovernance, { refetchInterval: vettingRefetchInterval(realtimeConnected) })` plus mutations `supportFinding/contestFinding` (via `positionClaim`), `voteProposal`, `flagItem`, `voteOut(reason)`, `keepItem`, `restoreItem`, each invalidating `governance`, `claims`, `vetting`, `events`. Test `libs/warroom-ui/src/governance/useGovernance.test.ts` for the invalidation set (mock `../api`).

**Checkpoint**: `pnpm nx test vetting contracts warroom-ui` and `pnpm nx test core-api` green; the
integration suite's new specs green; the route returns a view for a seeded incident.

---

## Phase 3: User Story 1 — See the main context and what is waiting to join it (Priority: P1) 🎯 MVP

**Goal**: a protected widget at the top of every member's canvas with the status line, one
kind-labeled waiting list with confidence, bar and tally, and vote controls that adapt to kind.

**Independent Test**: stage a finding from an agent session, open the room as a second member, see
it in the widget with no click, vote *Relevant*, watch the tally update in both browsers and the item
move to *In context* (spec US1 scenarios 1–5).

- [x] T021 [US1] Protected lane in `libs/warroom-ui/src/warroom/CanvasWall.tsx`: extend `WallItem` (`:24-28`) with `protected?: true`; split `items` into protected and sortable; render protected items first via `item.render(NO_OP_CHROME)` outside `SortableContext` and outside `SortableCard`; exclude protected ids from `layout.order(ids)` and from `onDragEnd`. Add `libs/warroom-ui/src/warroom/CanvasWall.test.tsx` (`renderToStaticMarkup`): protected item precedes all sortable items regardless of a saved order that lists it last; its markup contains no drag handle or resize grip.
- [x] T022 [P] [US1] Structural test `libs/warroom-ui/src/warroom/protectedWidget.structural.test.ts`: `applyLayout` (`state/canvasLayout.ts:31-36`) cannot move a protected id; and assert that no agent-facing schema names a widget id for mutation: `AddWidgetInputSchema` (`libs/contracts/src/dto/agent.ts:96-102`) has no `widgetId`, and `libs/edge-consolidation/src/events.ts:105-122`'s allowlist has no remove/reorder verb.
- [x] T023 [US1] `libs/warroom-ui/src/governance/GovernanceWidget.tsx`: status line (`N in context · N waiting · N removed · changed 2m ago`, gate-mode notice when `gateMode !== 'on'` per FR-003); sections Waiting / In context / Removed with per-viewer collapse of *detail* only (status line and waiting count never collapse); "Propose to main context" input with optional confidence (calls `stageClaim`); renders `WaitingList`, `ItemHistory`, `PullRoster`, `TimelineStrip` (the latter three arrive in later phases; stub-safe). Uses `useGovernance`.
- [x] T024 [P] [US1] `libs/warroom-ui/src/governance/WaitingList.tsx`: one list ordered as served; each row shows kind badge (finding / proposal), statement, proposer with "via <agent>" when `proposer.viaAgent`, stated confidence and derived level as two labeled values, bar text ("needs 1 corroboration, one human" / "2 of 3 joined humans"), tally, positions (names, position, reason), agent signals as *evidence* with confidence, never counted; vote controls adapt to kind (finding → Relevant / Not relevant via `positionClaim`; proposal → Support / Oppose via `voteProposal`); optional reason field; disabled with a tooltip when the viewer may not vote. Test `WaitingList.test.tsx`: kind-specific controls, signal rendering, disabled state, 50 items render.
- [x] T025 [US1] Mount in `libs/warroom-ui/src/warroom/CanvasPanel.tsx`: add `governance?: { slug; incident }` prop and prepend a protected `WallItem` rendering `GovernanceWidget` to `items` (`:393-398`). Remove `StagingPanel` from the `extra` composition in `apps/web/src/pages/WarRoomPage.tsx:393` (its stage/corroborate/verify/withdraw affordances now live in the widget); keep `StagingPanel.tsx` exported for the attention-focus path until T027 retargets it.
- [x] T026 [US1] Wire `apps/web/src/pages/WarRoomPage.tsx` to pass `governance={{ slug, incident }}` to `CanvasPanel`; ensure `useLiveRoom` invalidation reaches the `governance` key (T018).
- [x] T027 [US1] Retarget attention focus: `useAttentionFocus('staging')` consumers (`StagingPanel.tsx:160`, `WarRoomPage.tsx:101-102`) now focus the governance widget's Waiting section; move verify ("run platform verification") and withdraw affordances for staged findings into `WaitingList` rows (author-only withdraw, verify only when `descriptorRef`). Delete the now-unmounted `StagingPanel.tsx` and its export if no other consumer remains (grep `StagingPanel` across `apps/` and `libs/`).
- [x] T028 [P] [US1] Agent brief: add `awaitingDecision: AwaitingDecisionItem[]` to `FrameBrief` in `libs/context-frame/src/brief.ts` built from `projectGovernance` (staged findings + open proposals: kind, seq, statement, by, confidence, bar text, tally text, `notEstablished: true`); add `joinedHumanCount` to `AssembleFrameOptions` and pass it from `RoomStateService.readFrame` (`room-state.port.ts:219-244`) using `JoinedHumansService`. Plain-text rendering prefixes each with `AWAITING DECISION`. Tests in `libs/context-frame/test/brief.spec.ts`.
- [x] T029 [P] [US1] Repoint `libs/mcp-gateway`'s awaiting-corroboration brief section at `projectGovernance` so the hosted connector's tally equals the widget's; update `libs/mcp-gateway/test/awaiting-corroboration.spec.ts`.
- [x] T030 [US1] Verify FR-010 against a running Go CLI binary (the submodule in this checkout is stale, research R0): join a local room with `landfall` v0.7.5, call `get_brief`, confirm `awaitingDecision` items are rendered and labeled not established. If the CLI drops unknown brief fields, open the CLI-repo issue and record it in `research.md` R10; this task is not blocked on that PR.
- [x] T031 [US1] Integration test `apps/core-api/test/integration/governance-vote-flow.integration-spec.ts`: stage a finding as an agent session with confidence; a second member's `positionClaim` corroborates; the governance route shows the item moved to in-context with `entry.reason 'bar-met'`, the corroborator in `contributions`, and the agent's stated confidence; a proposal opened by an agent with a signal reaches `accepted` after two human votes and the signal is listed under `signals`, not `positions`; a repeat vote by the same human replaces the earlier one (FR-008).

**Checkpoint**: US1 acceptance scenarios 1–5 pass in the browser and in the integration suite.

---

## Phase 4: User Story 2 — Why and when an item entered (Priority: P1)

**Goal**: full history for any item: entry time, reason, voters with reasons, agent signals,
verifications, proposer; rejected and withdrawn items shown with the same trail.

**Independent Test**: open an admitted item's history and read entry time, bar, both corroborators
with positions and reasons, the verification, and the proposer (spec US2 scenarios 1–3).

- [x] T032 [US2] `libs/warroom-ui/src/governance/ItemHistory.tsx`: ordered trail for a `ContextItem`: proposed → each position (name, kind badge, position, reason, time, channel) → each agent signal (confidence, examined artifacts) → each verification (outcome, descriptor, time, "verification-service") → entry (time, reason, bar, snapshot for proposals, `overriddenBy`) → removals/restorations (from Phase 6) → pulls (from Phase 5). `gate-off`/`gate-shadow`/`grandfathered` reasons render as plain sentences ("entered automatically; the gate was off"). Withdrawn: "withdrawn by <name> at <time>", no content. Test `ItemHistory.test.tsx` for each reason and the withdrawn case.
- [x] T033 [US2] Add a **Not admitted** section to `GovernanceWidget.tsx` listing `rejected` and `withdrawn` items with `ItemHistory`, and a `withdrawnCount` when content is hidden.
- [x] T034 [P] [US2] Integration test `apps/core-api/test/integration/governance-history.integration-spec.ts`: a finding admitted via two corroborations and a successful `claim.verified` (stub the signals port as `admission.integration-spec.ts` does) yields `entry.contributions` of length 2, `verifications[0].outcome 'succeeded'`, `proposer` set; a rejected proposal appears with `state 'rejected'` and its votes; a withdrawn finding has `statement ''`; the same view is returned by a fresh request after the process restarts (FR-013: pure fold).

**Checkpoint**: US2 scenarios 1–3 pass.

---

## Phase 5: User Story 3 — Who has pulled the main context (Priority: P2)

**Goal**: record pulls server-side when an agent session or Edge companion receives the main
context; show per-item pulled-by and a current/behind roster.

**Independent Test**: admit an item; one member's agent calls `get_updates`; the item shows that
member as pulled (agent session, time); a second idle member is behind; a member without an agent
shows "no agent bound"; a second fetch without a main-context change adds no row (spec US3
scenarios 1–5).

- [x] T035 [US3] Create `apps/core-api/src/edge/context-pull.service.ts`: `record({ scope, actor: ActorRef(kind 'agent'), route, headSeq, channel, timeline })`: fold last `governance.pulled` for the pair and `lastTransitionSeq` (max seq of `claim.admitted`, `claim.demoted`, `proposal.decided`, `context.quarantined`/`context.restored` whose target is an anchor seq, `claim.withdrawn`, `proposal.withdrawn`) from the given timeline; append through the injected `CONTEXT_DRIVER` (`edge.module.ts:38`) with idempotency key `pull:<agentInstanceId>:<lastTransitionSeq>` only when no prior pull or `lastTransitionSeq > last.throughSeq`; payload per contracts/events.md, `actorId` = `humanActorId`. Register in `edge.module.ts`.
- [x] T036 [P] [US3] Unit test `apps/core-api/src/edge/context-pull.service.spec.ts` with an in-memory driver: first read appends; second read with no transition appends nothing; read after a transition appends once; two concurrent reads after one transition append once (same idempotency key); a `kind !== 'agent'` actor is refused.
- [x] T037 [US3] Frame route attribution: `contextFrame` in `apps/core-api/src/edge/edge.controller.ts:119-122` gains `@Req()` and `@Query('agentInstanceId')`; `readFrame` in `apps/core-api/src/edge/room-state.port.ts:219` gains `(slug, incidentId, humanActorId?, agentInstanceId?, channel?)`; when `agentInstanceId` is present resolve via the existing `viewerActor` (`:332-336`) and call `ContextPullService.record(route:'frame', headSeq)` after assembling the frame; `readDelta` (`:262-285`) does the same with `route:'delta'`. Channel from header `x-landfall-client === 'edge-companion'` else `'agent-session'`.
- [x] T038 [US3] Events route attribution: `getTimeline` in `apps/core-api/src/incidents/incidents.controller.ts:115-127` gains `@Query('agentInstanceId')`; when present and `req.user.edge` is set, resolve through `ParticipantActorService.resolve(slug, incidentId, req.user.sub, agentInstanceId)` and record `route:'events'` with the served head seq; absent → no pull (a human read). Never record for non-edge principals.
- [x] T039 [P] [US3] Companion: in `apps/edge/src/daemon/control-plane/client.ts` add `x-landfall-client: edge-companion` to every read (`:410-427` header merge) and send `agentInstanceId` on `readFrame` (`:120-124`) and `readRawTimeline` (`:142-…`) as it already does on `readDelta`. Update `apps/edge/test/support/stub-control-plane.ts` and `apps/edge/test/us1-hydrate.spec.ts` to assert the header and query.
- [x] T040 [P] [US3] Roster lease safety test in `apps/core-api/src/edge/joined-humans.spec.ts`: a `governance.pulled` row (human row actor, `payload.kind 'agent'`) does not refresh the human's `lastActiveMs`; a joined human whose only activity is agent pulls drops out of `denominator` after 45s.
- [x] T041 [US3] `libs/warroom-ui/src/governance/PullRoster.tsx`: every joined member with `current` (green) / `behind` ("last pull 4m ago", or "never") / `noAgentBound` ("no agent or companion bound"); per agent: label, channel, last pull time. Per-item "Pulled by" row inside `ItemHistory` and as a compact avatar strip on in-context rows in `GovernanceWidget`. Test `PullRoster.test.tsx` for the three states and one-entry-per-member (US3 scenario 3).
- [x] T042 [US3] Integration test `apps/core-api/test/integration/context-pull.integration-spec.ts`: join an agent (real `/j/:code/redeem` + `/edge/join`); `GET context/frame?agentInstanceId` appends one `governance.pulled` with `route 'frame'`; `GET context/delta` after no change appends nothing; admit a finding, `GET context/delta` appends one with `throughSeq ≥` the admission seq; `GET events?agentInstanceId` as the companion (header) records `channel 'edge-companion'`; `GET events` by the same edge session without the query records nothing; the governance route shows the member current, a second joined web-only member `noAgentBound`; the pull row is absent from `GET context/frame`'s events, from `context/delta`, and from the edge socket (reuse `realtime-vetting-filter` harness).

**Checkpoint**: US3 scenarios 1–5 pass; pull count in a 20-read session with 3 transitions is ≤ 3.

---

## Phase 6: User Story 4 — Voted out after entering, by whom and why (Priority: P2)

**Goal**: flag, vote out (reason required), restore from the widget; removed items show the trail;
agents that pulled the item are told through the organization's configured delivery mode.

**Independent Test**: flag an in-context item, two members vote it out with reasons, the widget
shows it under Removed with both voters and reasons and the time, history has both trails, the
pulling agent receives the retraction, and the setting change is audited (spec US4 scenarios 1–5).

### Removal in the widget

- [x] T043 [US4] Flag / vote-out / keep / restore controls on in-context and removed rows in `libs/warroom-ui/src/governance/WaitingList.tsx` (rename to `ItemList.tsx` if clearer) and `GovernanceWidget.tsx`: Flag opens a reason prompt (optional); Vote out requires a non-empty reason (button disabled until filled, matching the server rule); Keep = dissent; Restore = human-only `restoreContext` with a reason. Removed section lists flagger, each voter with stance/reason/time, removal time, and `restored` when present. Tests in `ItemList.test.tsx`.
- [x] T044 [P] [US4] Integration test `apps/core-api/test/integration/governance-removal.integration-spec.ts`: flag an admitted finding's `claim.staged` seq (now allowed); a concur vote without reason → 400; two concur votes with reasons quarantine it; the governance route shows `state 'removed'`, `removals[0]` with flagger, both voters' reasons, `quarantinedAt`; `GET context/delta` for an agent no longer contains the `claim.staged` row; restore returns it to `in-context` and appends `restored` to the same `removals[0]`; the same flow on an accepted proposal's `proposal.decided` seq.

### Retraction delivery

- [x] T045 [US4] Routing rule in `libs/context-frame/src/route.ts`: `RouteParticipant.pulledThroughSeq?: number` (`:114-152`); `RoomRoutingContext.mainContextEntries` (`:154`); new frozen `INTERRUPT_RULES` member `{ ruleId: 'route.interrupt.pulled-item-retracted.v1', trigger: 'pulled-item-retracted', matches(event, participant, room, policy) }` firing on `context.quarantined` whose `targetSeq ∈ mainContextEntries` with `enteredAtSeq ≤ pulledThroughSeq`; tier per `policy.retractionMode` (urgency-routing: `interrupt` iff `heldLineKeys.has(entry.subject)` or `entry.contributors.has(voterKey(participant))`, else `next-turn`; always-interrupt: `interrupt`; next-interaction: `next-turn`); evaluated before rung-0 author suppression for `context.*` events. Budget clamp unchanged.
- [x] T046 [P] [US4] Tests in `libs/context-frame/test/route.spec.ts`: update the frozen-length assertion (`:114-116`) to five; four mode/dependency outcomes; author-suppression exemption (the deciding voter's own agent still receives it); a participant who never pulled gets `available-on-read`; budget clamp still demotes.
- [x] T047 [US4] Fold inputs in `apps/core-api/src/edge/edge-routing.service.ts`: `pulledThroughSeq` per human (max `throughSeq` across their agents' `governance.pulled` rows) alongside `heldLineKeys` (`:451-455`); `mainContextEntries` from `projectGovernance` (anchor seq → `enteredAtSeq`, `subject`, `contributors` voterKeys); `retractionMode` read from `organizations.retraction_delivery_mode` under `withTenant` in `policyFor()` (`:345-347`) and merged into `InterruptPolicy`; delivery payload gains the `retraction` block (statement + `RemovalTrail`). Extend `edge-routing.spec.ts`.
- [x] T048 [P] [US4] Integration test `apps/core-api/test/integration/retraction-delivery.integration-spec.ts`: two joined agents pull an admitted item; quarantine it; with `always-interrupt` both receive `incident.delivery` tier `interrupt` carrying the removal trail and one `edge.interrupt.delivered` each; with `next-interaction` both receive `next-turn`; with `urgency-routing` only the corroborating member's agent is interrupted; the deciding voter's agent is not suppressed.

### Organization setting

- [x] T049 [US4] Confirm the `retractionDeliveryMode` column from T014a is generated in the Prisma client and add a read helper `getRetractionDeliveryMode(tenantId)` (NULL → `'urgency-routing'`) in `apps/core-api/src/organizations/organizations.service.ts` following the `withTenant` idiom at `:339-365`.
- [x] T050 [US4] Create `apps/core-api/src/vetting/governance-settings.service.ts` (`get(slug)` returns admission policy view + `retractionDeliveryMode` (NULL → `'urgency-routing'`) + the modes list; `patch(slug, actor, body)` validates via `GovernanceSettingsPatchSchema`, updates under `withTenant`, records `AuditService.record({ tenantId, actorType:'human', actorId, action:'governance.settings.changed', targetType:'organization', targetId: slug, outcome:'success', metadata:{ before, after } })`) and `governance-settings.controller.ts` (`GET/PATCH o/:slug/governance-settings`, admin guard, `ZodValidationPipe`). Register in `vetting.module.ts`.
- [x] T051 [P] [US4] Integration test `apps/core-api/test/integration/governance-settings.integration-spec.ts`: member → 403; admin GET shows default; PATCH unknown mode → 400; PATCH valid → persisted, GET reflects it, audit log has `governance.settings.changed` with before/after; a second org is unaffected.
- [x] T052 [P] [US4] Web: `apps/web/src/api/governanceSettings.ts` (`getGovernanceSettings`, `setGovernanceSettings`, 403 → admin message like `guestJoin.ts:8-12`), `apps/web/src/admin/RetractionDeliveryConfig.tsx` (three radio options with one-line explanations, optimistic update with revert on failure like `GuestJoinConfig.tsx:39-53`), test `RetractionDeliveryConfig.test.tsx` (`renderToStaticMarkup`, `../api` mocked).
- [x] T053 [US4] Settings tab: add `'governance'` to `SettingsSection` and `SETTINGS_SECTIONS` in `apps/web/src/pages/OrgDashboardPage.tsx:93-108`; dispatch (`:503-551`) renders `AdmissionPolicyConfig` (moved from `general`) and `RetractionDeliveryConfig`. Update `apps/web/src/shell/AppRail.test.tsx` if it enumerates sections.

**Checkpoint**: US4 scenarios 1–5 pass; `edge-routing`, `context-frame`, settings and removal
integration specs green.

---

## Phase 7: User Story 5 — Investigation timeline in the main window (Priority: P3)

**Goal**: a compact strip with declaration, stage changes, elapsed time and every main-context
transition; selecting a point opens the item's history; live updates.

**Independent Test**: in a room with three entries and one removal over an hour, the strip shows
the declaration, four transition points in order with times, and clicking the removal opens that
item's history (spec US5 scenarios 1–3).

- [x] T054 [US5] `libs/warroom-ui/src/governance/TimelineStrip.tsx`: horizontal strip from `transitions` and `status.declaredAt`/`status.stage`: declaration marker, stage segments, points for `entered`/`removed`/`restored`/`rejected`/`withdrawn` with kind-colored glyphs and hover times, elapsed time since declaration; `onSelect(ref)` opens `ItemHistory` in the widget; horizontal scroll inside the strip only (never the page). Test `TimelineStrip.test.tsx` for ordering, a 40-transition strip, and the selection callback.
- [x] T055 [US5] Mount `TimelineStrip` in `GovernanceWidget.tsx` under the status line; selection state in `libs/warroom-ui/src/warroom/state/warroomStore.ts` (`selectedGovernanceRef`).
- [x] T056 [P] [US5] Assert in `libs/vetting/test/governance.spec.ts` that `transitions` include `declared` from `incident.opened`, `stage` from each `stage.changed`, and that a `claim.demoted` yields `removed` labeled "returned to staging".

**Checkpoint**: US5 scenarios 1–3 pass.

---

## Phase 8: Gate enforcing by default (FR-027, FR-028)

**Purpose**: every organization's gate is enforcing after release; existing rooms are grandfathered;
admins can change the mode from the UI; the product switch defaults on.

- [x] T057 `libs/config/src/config.schema.ts:248`: `ADMISSION_GATE_ENABLED` default `'true'`; update `.env.example:79-85` comment and value.
- [x] T058 [P] Replace block 2 of `apps/edge/test/scenarios/gate-off.spec.ts:74-82` with an assertion that the config schema default for `ADMISSION_GATE_ENABLED` parses to enabled (import the schema; do not read `process.env`); keep block 1 (`:60-70`). Rename the file to `gate-default.spec.ts` and fix its header comment (`:4`).
- [x] T059 Migration `0053` already landed in T014a (Phase 2). Here: review its backfill against a snapshot of the local `organizations` table (`kinds` preserved, `enabledAt` stamped on every row, explicit `off` rows now `on`) and record the row counts in this task when done.
- [x] T060 `resolveGateMode(null)` → `'on'` in `apps/core-api/src/vetting/admission-gate.service.ts:57-61` (unrecognized strings still → `'off'`); update `apps/core-api/src/vetting/shadow-mode.spec.ts` for the null case.
- [x] T061 [P] Seed on org creation: `apps/core-api/src/organizations/organizations.service.ts:96-103` writes `admissionPolicy: { mode:'on', enabledAt: <createdAt ISO> }`. Extend `apps/core-api/test/integration/onboarding` (or the org-creation spec that exists) to assert it.
- [x] T062 [P] Integration test in `apps/core-api/test/integration/admission.integration-spec.ts`: after migrations, a fresh org has `GET admission-policy` `mode 'on'`; a claim staged before `enabledAt` (seed with an earlier `occurredAt`) is admitted with trigger `grandfathered` and the governance route shows `entry.reason 'grandfathered'`; a claim staged after waits.
- [x] T063 Admin mode control: `apps/web/src/admin/AdmissionPolicyConfig.tsx` replaces the boolean toggle (`:87`) with a three-state selector (Enforcing / Report-only / Off) writing `mode`; `setAdmissionPolicy` input type in `libs/warroom-ui/src/api/admission.ts:180-185` gains `mode`. Test `AdmissionPolicyConfig.test.tsx` (`renderToStaticMarkup`).
- [x] T064 [P] Semantic audit on mode change in `apps/core-api/src/vetting/admission-policy.controller.ts:76-137`: when `mode` changes, `AuditService.record(... action:'governance.settings.changed' ...)` with before/after, same shape as T050.
- [x] T065 Sweep for tests and fixtures that assume gate off: grep `gateEnabled: false`, `ADMISSION_GATE_ENABLED`, `mode: 'off'` under `apps/`, `libs/`, `apps/edge/test`, and the local harness (`libs/diagnosis-agent/local-harness`); fix each to the new default or set the gate explicitly where "off" is the scenario under test. Record the list in this task when done.
- [x] T066 Release note: add an entry to the docs site's changelog page if one exists under `apps/docs/src/pages` (grep `Changelog|Release notes`); otherwise put the note in the PR description. Content: gate enforcing for every organization, how to change it, that existing findings are grandfathered. **STATUS: release note in PR #2156; docs-site page `/architecture/main-context` added in PR #2157 (operator ask, 2026-09-03).**

**Checkpoint**: a fresh local stack shows *Enforcing* for every org; staged findings wait; the
scenario suite passes with the gate on.

---

## Phase 9: Post-incident record (FR-026)

**Purpose**: the live view and the record never disagree.

- [x] T067 `buildMainContextSection(projection): MainContextSection` in `libs/vetting/src/governance.ts` (data-model §8; display names only; withdrawn as count).
- [x] T068 `libs/scribe/src/types.ts`: `PostmortemDraft.mainContext?: MainContextSection` with the optionality comment in the `:217-225` style; re-export the type. `libs/scribe/src/postmortem.ts:382-433`: `hasGovernance` (any `claim.*`, `proposal.*`, `governance.*` or `context.*` on an anchor) → build → conditional spread. `buildPostmortem` needs the gate and roster the section reads: extend its options the way `displayId` is passed (`:64`), defaulting to `{mode:'on'}` and an empty roster so the pure fold stays pure.
- [x] T069 [P] `libs/scribe/test/postmortem.spec.ts`: new suite for `mainContext` (entry trail, pulled-by, removal trail, withdrawn count, absence when no governance events); the whole-draft determinism test (`:102`) still passes.
- [x] T070 [P] `libs/scribe/src/export.ts`: render `mainContext` after "Considered, not admitted" (`:351`); `libs/scribe/test/export.spec.ts` case.
- [x] T071 [P] `apps/web/src/pages/PostmortemPage.tsx`: "Main context" section after "Considered, not admitted" using the Decisions block pattern (`:245-337`); while there, remove the duplicated `usePostmortemViewed` call at `:51` (`:46` stays).
- [x] T072 [P] Integration: extend `apps/core-api/test/integration/scribe.integration-spec.ts` so the record's `mainContext` entries equal the governance route's items for the same incident (names, reasons, pull channels, removal reasons), and `postmortem-redaction.integration-spec.ts` so a secret in a vote reason is redacted in both.

**Checkpoint**: SC-006 holds on the seeded incident.

---

## Phase 10: Polish and cross-cutting

- [x] T073 [P] `pnpm nx run-many -t lint,typecheck` clean across touched projects; `pnpm test`; `pnpm nx run-many -t test:integration`.
- [ ] T074 [P] Performance check for SC-007: seed 50 staged findings + 10 open proposals in a local room; measure the governance route response (< 300 ms locally) and widget first render; record numbers in `quickstart.md` §10. **STATUS: still not run (2026-09-03, PR #2163 session): needs an authenticated local seed; the deployed walkthrough below could not seed 60 items.**
- [~] T075 Walk `quickstart.md` §3–§9 end to end on the local stack with two browser profiles and a real MCP agent session (this session's `mcp__landfall__*` tools), fixing anything that does not match; tick each section in the quickstart when verified. **STATUS (2026-09-03, PR #2163 session): partially covered. The Context tab, the vote, card expand, legend spotlight, header chip navigation and the document tabs are exercised end to end by `governance.e2e.ts` (T076) against the real bundle with the API stubbed; a single-browser pass on the deployed app (`app.landfalls.ai`, real incident) is recorded in `quickstart.md` §11. Two-profile realtime (§3 second browser, §7 second voter) and the real MCP pull (§6) remain unverified by a human.**
- [x] T076 [P] `apps/web/test/e2e/governance.e2e.ts` (Playwright, follows `tour.e2e.ts`): the Context tab opens inside the war-room shell, a waiting item is open and votable without a click, a vote POSTs and the tally updates from the refetched view, a closed card opens and its record discloses the history, the legend spotlights by dimming, the canvas carries no governance row and the header chip leads to the tab, the document tabs render in the same shell. **Done 2026-09-03 (PR #2163). Also repaired `tour.e2e.ts`, which had been crashing on the war room since task #251 (no `/vetting/attention`, `/governance`, `/oncall/*`, `/postmortem` stubs).** Run: `pnpm exec playwright test --config apps/web/playwright.config.ts governance tour`.
- [x] T077 Update `specs/20260903-101046-shared-context-governance/tasks.md` statuses and `plan.md`'s risks with anything learned; leave `CLAUDE.md`'s Active-plan pointer for the ship-time update only.
- [x] T078 Open the PR to `dev` with the review checklist: Principle II obligations (T012, T013, T017) green, migration `0053` reviewed, release note attached; after merge, run T001's targeted SSM flip if one was needed, then file the CLI follow-up (frame `agentInstanceId` on `get_brief`) in `landfalls-ai/landfall-cli` as `jhonny-landfalls`.

---

## Dependencies and execution order

- **Phase 1 → Phase 2 → stories**. Phase 2 is a hard gate: every story renders from T015/T016 and
  invalidates through T018.
- **US1 (Phase 3)** depends only on Phase 2. **US2 (Phase 4)** depends on US1's widget (T023) for
  mounting but its data (T005) is foundational; it can be built in parallel with US1 and mounted
  after.
- **US3 (Phase 5)** depends on Phase 2 (projection folds pulls) and US1's widget for display; the
  server side (T035–T040, T042) is independent of any UI and can start right after Phase 2.
- **US4 (Phase 6)** depends on Phase 2 (T008, T009) and, for retraction delivery, on US3's pull
  fold (T035). The settings tasks (T049–T053) are independent of the UI tasks.
- **US5 (Phase 7)** depends on Phase 2 and US1's widget.
- **Phase 8** is independent of every story and can ship first or last; it must land in the same
  PR as the admin mode control (T063), per the plan's risk note. Migration `0053` itself is
  foundational (T014a) because Phase 6's settings tests need the column.
- **Phase 9** depends on T005 and T067; independent of the UI stories.
- **Phase 10** last.

## Parallel execution examples

- After Phase 1: T005 ∥ T007 ∥ T010 ∥ T013 ∥ T014 (different files); then T006, T008, T009 after
  T005/T007; T011 after T005; T012 after T011; T015 → T016; T017 ∥ T018 ∥ T019 after T016.
- US1: T021 ∥ T022 ∥ T024 ∥ T028 ∥ T029, then T023 → T025 → T026 → T027, T030 ∥ T031.
- US3 server (T035 → T036 ∥ T037 ∥ T038 ∥ T039 ∥ T040 → T042) ∥ US1 UI.
- US4: T045 ∥ T049 ∥ T050 ∥ T052 after Phase 2; T046 after T045; T047 after T045 + T035; T048 after
  T047; T051 after T050; T053 after T052.
- Phase 8: T057 ∥ T058 ∥ T059 ∥ T060 ∥ T061 ∥ T064; T062 after T059 + T060; T063 after T057; T065
  after all.
- Phase 9: T067 → T068 → T069 ∥ T070 ∥ T071 ∥ T072.

## Implementation strategy

1. **MVP = Phase 1 + Phase 2 + US1 + Phase 8.** With the gate on, a visible waiting list and voting
   from the canvas is the whole point of the feature; without Phase 8, most rooms never show a
   pending item.
2. Add US2 (history) next, since it is display over data Phase 2 already computes.
3. US3 server-side pulls can be built alongside US1 by a second worker; the roster UI follows.
4. US4 removal + retraction, then the settings panel.
5. US5, the record, polish.

## Independent test criteria (per story)

| Story | Criterion |
|---|---|
| US1 | Stage a finding from an agent; a second member sees it in the top widget without a click, votes, and the item enters with a time; agents see it as *awaiting decision* |
| US2 | An admitted item's history names entry time, reason, voters with reasons, verification and proposer; rejected/withdrawn items show the same trail |
| US3 | An agent's `get_updates` records exactly one pull per main-context change, attributed to the member with channel and time; web-only reading never counts |
| US4 | Flag and vote out with a required reason; the removed item shows the trail; the pulling agent is told per the org mode; the mode change is audited |
| US5 | The strip shows declaration, stages and every transition; selecting a point opens the history; live updates |
