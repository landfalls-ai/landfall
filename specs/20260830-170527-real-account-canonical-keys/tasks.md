# Tasks: Real-Account Investigation Fidelity (Canonical Keys + Coralogix Query Example)

**Input**: Design documents from `/specs/20260830-170527-real-account-canonical-keys/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present)

**Tests**: Included — this repo's constitution (Principle VII, Spec-Driven Test-Backed
Delivery) requires test-backed changes; write each story's tests first per its own
Phase, confirm they fail against pre-change behavior, then implement.

**Organization**: Tasks are grouped by the two user stories in spec.md — US1 (real-account
canonical-key gating, P1) and US2 (Coralogix query example, P1) — plus a Foundational phase
both stories share, and a Polish phase.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 or US2, per spec.md

---

## Phase 1: Setup

No new project/package/tooling setup — this feature edits existing modules only (plan.md
Project Structure). Nothing to do in this phase.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared capability both consumers of US1 (and nothing in US2) depend
on — `isSandboxConnection`. **MUST complete before any US1 task.** US2 has no dependency on
this phase and MAY start in parallel with it.

- [ ] T001 Write failing unit tests for `TenantCredentialResolver.isSandboxConnection(tenantId, source, connectionId?)` in `apps/core-api/src/signals/tenant-credential-resolver.spec.ts`: (a) returns `true` for a connection with a non-empty `nonSecrets.endpoint`; (b) returns `false` for empty/absent `endpoint`; (c) returns `false` when `source` has no `SOURCE_TO_INTEGRATION` mapping; (d) with `connectionId` given, resolves exactly that connection regardless of how many others exist; (e) with `connectionId` omitted and exactly one connection configured, resolves that one; (f) with `connectionId` omitted and more than one connection configured, fails closed (`false`) — mirrors `inferConnection`'s FR-042c ambiguity posture; (g) no connection at all → `false`; (h) two calls within the cache TTL hit the cache (spy/count the underlying `store.list` calls — must be 1, not 2), a call after TTL expiry re-fetches. Confirm every case FAILS before T002 (method doesn't exist yet).
- [ ] T002 Implement `TenantCredentialResolver.isSandboxConnection` in `apps/core-api/src/signals/tenant-credential-resolver.ts`: map `source` → `integrationId` via the existing `SOURCE_TO_INTEGRATION` (research.md R1 — NOT the literal `'cloudwatch'`, which has no integration row); resolve against `connectionsFor(tenantId, integrationId)`'s rows per the multi-connection rule in T001; read `Boolean(nonSecrets.endpoint)` on the resolved row; add a NEW cache map (e.g. `sandboxCache`) mirroring the existing `sourceCache`/`connectionsCache` pattern and `CREDENTIAL_CACHE_TTL_MS` (data-model.md, research.md R1 correction on the "already cached" claim — `connectionsFor` itself is uncached, so this task must add caching, not assume it). Make T001 pass.
- [ ] T003 [P] Write failing unit test for `SignalsService.isSandboxConnection(tenantId, source, connectionId?)` pass-through in `apps/core-api/src/signals/signals.service.spec.ts` (or the file housing its existing tests) — asserts it delegates to an injected `TenantCredentialResolver` with the same arguments and returns its result verbatim.
- [ ] T004 Implement the pass-through in `apps/core-api/src/signals/signals.service.ts`: inject `TenantCredentialResolver` in the constructor (no new module import needed — `SignalsModule` already imports `TenantSignalsModule`, which exports `TenantCredentialResolver` — confirm `signals.module.ts`'s provider/export list needs no edit), add the `isSandboxConnection` method delegating to it. Make T003 pass.

**Checkpoint**: `isSandboxConnection` is available, cached, tested, and reachable from
`SignalsService` — every consumer that already injects `SignalsService` (live-data.ts,
live-metrics.service.ts, watcher.service.ts) can now use it.

---

## Phase 3: User Story 1 - Investigator on a real AWS account isn't misled by dead demo-scenario shortcuts (Priority: P1) 🎯 MVP

**Goal**: No path in the system resolves the demo scenario's sandbox-shaped canonical
resource keys against a real customer AWS connection; a not-found read prompts discovery
instead of a repeat; the sandbox demo scenario (022) is unaffected.

**Independent Test**: Per quickstart.md §1-2 — run the sandbox demo scenario end to end
(unchanged expected), then connect a real (non-sandbox) AWS account and confirm zero
canonical-key resolutions across all five consumer paths, plus a discovery call following a
forced not-found read.

### Tests for User Story 1 (write first, confirm they fail)

- [ ] T005 [P] [US1] Add sandbox-vs-real-account test cases to `apps/core-api/src/diagnosis/live-data.spec.ts`: with a mocked `isSandboxConnection` returning `false`, a `query(null, {resource: 'cloudfront/errorlogs'})` call (verification.service.ts's own call shape) returns `{error: 'no such resource: cloudfront/errorlogs'}`, NOT a real CloudWatch invocation; with it returning `true`, behavior is byte-identical to today (existing passing tests must keep passing unmodified). Add explicit regression cases reproducing `diagnosis.service.ts:406`'s and `chat-reaction.service.ts:324`'s existing call shapes (both go through `inScope` upstream, so this test proves the new gate does not additionally block an in-scope, already-guarded read).
- [ ] T006 [P] [US1] Add tests to `apps/core-api/src/vetting/verification.service.spec.ts` (or create it if absent, matching this repo's existing test conventions for the module) covering a claim-verification read against a canonical key on a real-account connection resolving to the same honest not-found outcome, with no live provider call attempted.
- [ ] T007 [P] [US1] Write failing tests for the widened `ResourceResolver` type in `libs/dashboard-engine/src/proxy/signals-data-proxy.spec.ts` (create if absent): `SignalsDataProxy.fetch` awaits an async resolver and passes `ctx` to it; a resolver returning `null` (unmapped) falls through to `invocation.operation`/`invocation.params` unchanged (existing behavior preserved).
- [ ] T008 [P] [US1] Write failing tests for the gated `buildLiveResourceResolver` in `apps/core-api/src/dashboards/live-resource-catalog.spec.ts` (create if absent): given a `sandboxCheck` stub returning `false`, a `cloudfront/5xxErrorRate` invocation resolves to `null` (pass-through, per its own existing "unchanged behavior" comment) rather than the sandbox metric mapping; given `true`, resolves exactly as today. Explicitly assert the function signature does NOT collide the new parameter with the existing `now` parameter (research.md R3 correction) — call it with a real custom `now` and confirm the lookback window math still uses it.
- [ ] T009 [P] [US1] Write failing tests for `DashboardsEngine`'s wiring in `apps/core-api/src/dashboards/dashboards.engine.spec.ts`: constructing it now requires (or defaults) a `TenantCredentialResolver`-backed sandbox check reaching `buildLiveResourceResolver`; an `add_widget` render against a real-account connection naming a canonical key does not return sandbox-shaped data.
- [ ] T010 [P] [US1] Write failing tests for `apps/core-api/src/live-metrics/live-metrics.service.spec.ts` (create if absent): `getWidgets` on a real-account connection returns an empty widget list (or the agreed not-available shape — record the exact choice in this task's implementation), with zero `signals.invoke` calls; on a sandbox connection, behavior is unchanged from today.
- [ ] T011 [P] [US1] Write failing tests for `apps/core-api/src/incidents/watcher/watcher.service.spec.ts`: on a real-account connection, `evaluate()` for a `cloudfront_distribution` entity runs with `changeSources` cleared (zero deploy-correlation log reads) while `thresholds` (already real-entity-parameterized) are unaffected; on a sandbox connection, both are unchanged from today.
- [ ] T012 [P] [US1] Write a failing test asserting the new system-prompt sentence exists and lands inside step 1, before the `Hard rules (security):` heading, in `libs/diagnosis-agent/test/system-prompt.test.mjs` (extend existing structural assertions — do not assert byte-exact full-prompt text, matching the file's existing convention).

### Implementation for User Story 1

- [ ] T013 [US1] Gate the `LIVE_RESOURCES` lookup in `apps/core-api/src/diagnosis/live-data.ts`'s `query` port (around `:259`): before consulting `LIVE_RESOURCES[i.resource]`, call `signals.isSandboxConnection(tenant.tenantId, read.source, i.connection)`; if the matched entry's source is not sandbox, treat `read` as unmatched so it falls through to the existing `if (!i.source) return {error: 'no such resource...'}` branch (`:278`). No change to `buildLiveDataPorts`'s exported signature (`:228`). Make T005 pass.
- [ ] T014 [US1] Confirm (add a code comment noting this was checked, not just assumed) that `verification.service.ts:60` needs zero code change — the fix at T013 is entirely internal to `buildLiveDataPorts`. Make T006 pass.
- [ ] T015 [US1] Widen `ResourceResolver`'s type in `libs/dashboard-engine/src/proxy/signals-data-proxy.ts:28` to `(ctx: CallerContext, invocation: Invocation) => ResolvedResource | null | Promise<ResolvedResource | null>`; update `SignalsDataProxy.fetch` (`:36-37`) to `await this.resolveResource?.(ctx, invocation)`. Make T007 pass.
- [ ] T016 [US1] Update `buildLiveResourceResolver` in `apps/core-api/src/dashboards/live-resource-catalog.ts:51` to accept a `sandboxCheck: (ctx: CallerContext, source: string) => Promise<boolean>` parameter DISTINCT from the existing `now` parameter (research.md R3 — do not reuse the `now` slot), and make the returned resolver async: for a `METRICS`/`LOGS` hit, call `sandboxCheck(ctx, 'cloudwatch')` first and return `null` (existing pass-through) when not sandbox. Make T008 pass.
- [ ] T017 [US1] Inject `TenantCredentialResolver` into `DashboardsEngine`'s constructor in `apps/core-api/src/dashboards/dashboards.engine.ts` (no new module import — `DashboardsModule` already imports `TenantSignalsModule`); build a `sandboxCheck` closure over it (`(ctx, source) => credentialResolver.isSandboxConnection(ctx.tenantId, source, ctx.connectionId)`) and pass it into `buildLiveResourceResolver(sandboxCheck)` at `:111`. Make T009 pass.
- [ ] T018 [US1] Gate `LiveMetricsService.getWidgets` in `apps/core-api/src/live-metrics/live-metrics.service.ts`: before building widgets, call `this.signals.isSandboxConnection(tenantId, 'cloudwatch')`; when `false`, return `{ widgets: [], fetchedAt: ... }` (record this exact choice — an empty list — as the agreed shape from T010) instead of calling `buildWidget`/`signals.invoke` at all. Make T010 pass.
- [ ] T019 [US1] Gate the deploy-change correlation in `apps/core-api/src/incidents/watcher/watcher.service.ts` at its `monitoredForEntity` call site (`:86`, NOT inside the pure `watcher.types.ts`, per research.md R8): after obtaining `{ thresholds, changeSources }`, when `!(await this.signals.isSandboxConnection(ctx.tenantId, 'cloudwatch'))`, use `changeSources = []` for the rest of the pass; leave `thresholds` untouched. Make T011 pass.
- [ ] T020 [US1] Add the discovery-after-not-found sentence to `libs/diagnosis-agent/src/system-prompt.mjs`'s `SYSTEM_PROMPT`, inside step 1, after the existing paragraph ending `:22` and before step 2 (`Hard rules (security):` heading is further below and untouched — confirm the `HARD_HEADING`/`STYLE_NOTE` split-marker check at the bottom of the file still passes). Wording per research.md R5: *"If a read comes back not-found (e.g. 'no such resource' or a provider 'does not exist' error), do not repeat the identical read — call discover_log_groups (or the source's own discovery operation) to find what actually exists first."* Make T012 pass.
- [ ] T021 [US1] Run the local investigation harness's `cloudfront-5xx` scenario (`pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx`) or the equivalent existing integration spec covering the 022 demo scenario, and confirm zero behavior change (SC-004) — this is the live regression check for the sandbox path, not a unit test substitute.

**Checkpoint**: User Story 1 is fully functional and independently testable — a real AWS
account never sees or resolves sandbox-shaped canonical keys through any of the five
consumer paths, a not-found read triggers discovery, and the sandbox demo scenario is
unchanged.

---

## Phase 4: User Story 2 - Investigator gets real Coralogix log data instead of query syntax errors (Priority: P1)

**Goal**: The Coralogix `query` capability's rendered description includes a complete,
known-good DataPrime example that returns a 2xx against a real account.

**Independent Test**: Per quickstart.md §3 — read `CoralogixPlugin.operations()` (or a live
opening-prompt render) and confirm a complete example string is present; send that exact
string to a real Coralogix account and confirm a 2xx response.

### Tests for User Story 2 (write first, confirm they fail)

- [ ] T022 [P] [US2] Write a failing test in `libs/signals/src/plugins/coralogix/coralogix.plugin.spec.ts` (extend existing suite) asserting `operations()`'s `query` entry's `description` (per research.md R6's decision — NOT a new `params.example` key, since `OperationDescriptor.params` is documented/typed as per-parameter hints) contains the literal example string `source logs | limit 10`.
- [ ] T023 [P] [US2] Write a failing test in `libs/diagnosis-agent/test/runner.test.mjs` (or wherever `renderScope`'s existing tests live) confirming a Coralogix capability's rendered opening-prompt text includes the example string end to end (descriptor → render), not just the descriptor object in isolation.

### Implementation for User Story 2

- [ ] T024 [US2] Add the example to the `query` operation's `description` in `libs/signals/src/plugins/coralogix/coralogix.plugin.ts:72-81` (research.md R6: `description: 'Coralogix DataPrime/Lucene query — run a query against Coralogix log data. Example: source logs | limit 10'`). Make T022/T023 pass.
- [ ] T025 [US2] LIVE VERIFICATION (per spec FR-008 — not satisfied by T022-T024 alone): against a real, connected Coralogix account (local harness or a live org), send the exact example query string and confirm a 2xx response with the current API key/auth path. Record the result (response status, any adjustment needed to the example string if the first attempt is not 2xx) in this task's completion note before marking done.

**Checkpoint**: User Stories 1 AND 2 both work independently; SC-001 through SC-005 are all
verifiable.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T026 [P] Add the same DataPrime example to the Reference table in `apps/docs/src/pages/integrations/Coralogix.tsx` (lines ~321-360) — optional, non-blocking (does not gate FR-007/SC-003, which only require the descriptor/prompt path), good hygiene for a human setting up the connection.
- [ ] T027 Run the full existing regression suite touched by this feature: `pnpm nx run-many -t test --projects=core-api,dashboard-engine,signals,diagnosis-agent` (or the repo's equivalent affected-scoped command) — confirm zero regressions beyond the new/changed tests in T001-T023.
- [ ] T028 Walk through `quickstart.md` end to end manually (all three sections) against a real environment where feasible (sandbox is always feasible locally; real AWS/Coralogix accounts per the source issue's own live-verification pattern) and record the outcome.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: BLOCKS every US1 task (T005-T021 all depend on
  `isSandboxConnection` existing). Does NOT block US2 (Phase 4) — US2 has no dependency on
  the sandbox-detection capability at all.
- **User Story 1 (Phase 3)**: depends only on Phase 2.
- **User Story 2 (Phase 4)**: depends on nothing but Phase 1 (trivial) — may run fully in
  parallel with Phase 2 and Phase 3 by a different implementer.
- **Polish (Phase 5)**: T026 depends on T024 (US2). T027/T028 depend on both US1 and US2
  being complete.

### Within Each User Story

- Tests (T005-T012 for US1, T022-T023 for US2) MUST be written and confirmed failing before
  their corresponding implementation tasks.
- T013 (live-data.ts) has no dependency on T015-T017 (the dashboard-engine widening) — they
  touch disjoint files and can proceed in parallel once Phase 2 is done.
- T015 MUST precede T016 MUST precede T017 (type widening → resolver signature → engine
  wiring — each depends on the previous one's new shape existing).
- T018 and T019 are independent of T013/T015-T017 and of each other (disjoint files) —
  parallelizable once Phase 2 is done.
- T020 (system-prompt) is independent of every other US1 task.

### Parallel Opportunities

- T001 and T003 are sequential within Phase 2 (T003's test needs T002's real method to
  eventually pass against, though it can be written against a stub first) — T003/T004 CAN
  start once T002 is merged; T001/T002 must land first as the true foundation.
- Within US1, after Phase 2: T005, T006, T007, T008, T009, T010, T011, T012 (all test-writing
  tasks) are fully parallel — different files, no cross-dependencies.
- Within US1 implementation: {T013, T014} | {T015→T016→T017} | {T018} | {T019} | {T020} are
  four independent tracks after their own tests exist.
- US2 (T022-T025) can run entirely in parallel with all of US1 and Phase 2, by a different
  implementer, from the start.

---

## Parallel Example: User Story 1 (post-Foundational)

```bash
# Four independent implementation tracks, once T005-T012 exist:
Task: "Gate LIVE_RESOURCES lookup in apps/core-api/src/diagnosis/live-data.ts (T013)"
Task: "Widen ResourceResolver in libs/dashboard-engine/src/proxy/signals-data-proxy.ts (T015)"
Task: "Gate LiveMetricsService.getWidgets in apps/core-api/src/live-metrics/live-metrics.service.ts (T018)"
Task: "Gate watcher.service.ts's changeSources use (T019)"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 2 (Foundational) — `isSandboxConnection`, cached, tested.
2. Complete Phase 3 (User Story 1) — every real-account consumer gated, sandbox unaffected.
3. **STOP and VALIDATE**: quickstart.md §1-2, plus the local harness's `cloudfront-5xx` run
   (T021).
4. This alone resolves the source issue's item 1 (canonical resource keys) and its
   cold-start-adjacent discovery guidance — genuinely shippable independent of US2.

### Incremental Delivery

1. Phase 2 → Phase 3 (US1) → validate → this is the MVP, addressing the higher-impact half
   of issue #1208 (the AWS-side degradation, confirmed live against a real account).
2. Phase 4 (US2) can land before, after, or interleaved with Phase 3 — no shared code path.
3. Phase 5 (Polish) closes out both.

### Notes on scope discipline

- Every task above traces to an FR in spec.md; none introduces new user-facing
  configuration (spec.md Assumptions — nothing to build a settings UI for).
- T019's fix intentionally does NOT parameterize the deploy-log-group name for real
  accounts (research.md R8's rejected alternative) — that's a materially larger feature,
  out of scope here.
- The cold-start/model-warmup observation in issue #1208's closing paragraph ("the first
  diagnosis run on a cold dev box hit `agent.run.gaveup` at 120s while Ollama loaded the
  model") is DELIBERATELY OUT OF SCOPE for this feature — it's a distinct concern (local
  Ollama cold-load latency) unrelated to the canonical-key/Coralogix-query defects this
  spec's FRs cover, and none of spec.md's FRs address it. Raise it as a separate idea issue
  rather than folding it in here.
