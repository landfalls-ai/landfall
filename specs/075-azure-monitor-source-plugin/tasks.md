---
description: "Task list for Azure Monitor Source Plugin"
---

# Tasks: Azure Monitor Source Plugin

**Input**: Design documents from `/specs/075-azure-monitor-source-plugin/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/azure-monitor-plugin.md, quickstart.md

**Tests**: Included — the spec's own acceptance criteria demand raw-passthrough, discovery vs.
query separation, distinct-shape classification, graceful degradation, and cross-tenant isolation
all be demonstrably proven, following this repo's existing per-plugin testing convention
(Testcontainers integration specs, not a new unit-test location — see research.md R7).

**Organization**: Tasks are grouped by user story (US1 = the plugin itself is queryable, US2 =
failure/degradation safety, US3 = the capability flag matches reality), matching spec.md's three
priorities.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Shared lib `libs/signals` + NestJS monorepo app `apps/core-api` + `libs/integrations` +
`libs/dashboard-engine` — see plan.md's Project Structure section for the authoritative file list.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The new config/wiring types every later phase builds on.

- [ ] T001 [P] Add `AzureMonitorPluginConfig` (`{ accessToken: string; armBase?: string;
      logAnalyticsBase?: string }`) to a new `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`
      and export it from `libs/signals/src/plugins/index.ts`, per data-model.md.
- [ ] T002 [P] Add `azure?: AzureMonitorPluginConfig` to `SignalsProxyConfig`
      (`libs/signals/src/proxy/proxy.ts:42-45`) and register `new AzureMonitorPlugin(config.azure)`
      inside `createPluginRegistry()` when present — mirrors the existing `aws`/`datadog`
      branches exactly (`proxy.ts:52-55`).

**Checkpoint**: Types + registration slot exist; no plugin implementation yet, nothing wired to
`core-api` yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The plugin implementation itself plus its credential-resolution wiring — all three
user stories exercise it, so it must exist before any can be demonstrated end-to-end.

**⚠️ CRITICAL**: No user story can be demonstrated until this phase is complete.

- [ ] T003 Implement `AzureMonitorPlugin` in
      `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts` implementing `SourcePlugin`
      (`source = 'azure'`), per `contracts/azure-monitor-plugin.md`: `operations()` returns the
      `discover`, `queryMetrics`, and `queryLogs` descriptors; `invoke()` dispatches `discover`/
      `queryMetrics` to `GET {armBase}/{resourceUri}/providers/Microsoft.Insights/
      metricDefinitions|metrics` and `queryLogs` to `POST {logAnalyticsBase}/v1/workspaces/
      {workspaceId}/query`, each with `Authorization: Bearer {accessToken}` via `fetch`, and wraps
      the raw JSON response in `rawResult('azure', operation, params, raw)` (research.md R1/R3).
      No try/catch needed inside the plugin — a thrown error propagates for
      `PluginRegistry.invoke()` to catch (research.md/contracts "invoke() behavior").
- [ ] T004 Add an `azure` branch to `TenantCredentialResolver.buildRegistry()`
      (`apps/core-api/src/signals/tenant-credential-resolver.ts:236-280`, alongside the existing
      `cloudwatch`/`datadog` branches): read `tenantId`/`clientId`/`clientSecret` off the resolved
      connection config, perform the OAuth2 client-credentials token exchange against
      `https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token` (the same call
      `AzureIntegrationAdapter.verify()` already performs — `libs/integrations/src/azure-
      adapter.ts:31-38`), and on success construct
      `createPluginRegistry({ azure: { accessToken } })`. On a non-2xx token response or network
      failure, return `{ reason: ... }` — the existing `resolve()` caller already turns this into
      an `invalid-config` refusal, no new refusal branch needed (research.md R2).
- [ ] T005 Add `azure: 'azure'` to `SOURCE_TO_INTEGRATION`
      (`tenant-credential-resolver.ts:46-49`), completing T004's wiring so `configuredSources()`
      and `resolve()` both recognize `azure` as a real source.
- [ ] T006 [P] Change `AzureIntegrationAdapter.capabilities` from `['cloud']` to
      `['telemetry', 'cloud']` (`libs/integrations/src/azure-adapter.ts:21`), landing in the same
      change as the plugin (research.md R6) so Azure is never claimed-readable-but-not, nor
      readable-but-unclaimed, in any shipped commit.
- [ ] T007 [P] Add two additive structural-detection branches to `classifyRaw`
      (`libs/dashboard-engine/src/widget-plan/widget-plan.ts:28-38`), inserted alongside the
      existing checks: an Azure Monitor metrics shape (`value[].timeseries[]` present) →
      `'metric-series'`, and a Log Analytics shape (`tables[].columns` + `tables[].rows` present)
      → `'log-events'` (research.md R4 — a real gap found during planning: without this, both
      Azure payload shapes fall through to `'unknown'` today). No existing branch is modified.

**Checkpoint**: `azure` is now a real, resolvable, per-tenant-credentialed source whose payloads
classify correctly. All three user stories can now be demonstrated.

---

## Phase 3: User Story 1 - Investigator queries Azure Monitor and Log Analytics during a live incident (Priority: P1) 🎯 MVP

**Goal**: An organization that has configured Azure gets it offered as a queryable telemetry
source, with discovery, metrics-query, and logs-query reads all returning Azure's raw data,
isolated per tenant.

**Independent Test**: Configure Azure for an organization with nothing else configured, confirm
`azure` (and only `azure`) is offered, and that discovery/metrics/logs reads return real (stubbed)
Azure data untouched.

### Tests for User Story 1 ⚠️

- [ ] T008 [P] [US1] In `apps/core-api/test/integration/signals.integration-spec.ts`, add a
      `startAzureStub()` local mock HTTP server (mirroring `startDatadogStub()` at `:53-`;
      serves the token endpoint, `metricDefinitions`/`metrics`, and Log Analytics `query` routes)
      and a new `describe('Azure Monitor plugin (mock endpoint) — RAW passthrough', ...)` block:
      asserts `discover`, `queryMetrics`, and `queryLogs` each return `result.source === 'azure'`
      and `result.raw` matching the stub's fixture response byte-for-byte (no reshaping). Also
      extend the existing "registry list + graceful degradation" describe block (`:398-406`,
      which today asserts `sources).toEqual(['cloudwatch', 'datadog'])` for a registry built from
      both) with a case built from `{ azure: {...} }` alone, asserting the listed `sources` is
      exactly `['azure']` — the explicit proof of FR-001/FR-002.
- [ ] T009 [P] [US1] Extend `libs/dashboard-engine/test/widget-plan.spec.ts`'s existing
      `describe('raw-shape widget planning (feature 013, no fixed structure)', ...)` block
      (`:13-`, which already has one `it()` per provider shape — CloudWatch metrics/logs,
      CloudTrail, metric-list) with two more cases for T007's new branches: a metrics-shaped
      fixture (`value: [{ timeseries: [...] }]`) classifies as `'metric-series'`, a
      Log-Analytics-shaped fixture (`tables: [{ columns, rows }]`) classifies as `'log-events'`,
      and neither is ever classified as the other (SC-005).
- [ ] T010 [P] [US1] Add an `azure` isolation case using T008's `startAzureStub()`: two
      organizations, two different fixture service principals (distinct `clientSecret` →
      distinct fixture bearer token minted by the stub's own token route), asserting from the
      stub's own recorded requests (the same request-recording technique
      `tenant-isolation.spec.ts` uses for AWS via `interceptOutbound()`, adapted here to a plain
      HTTP stub since `AzureMonitorPlugin` talks to Azure via `fetch`, not an SDK client with a
      swappable `requestHandler` — research.md R1) that each organization's
      `queryMetrics`/`queryLogs`/`discover` calls arrive at the stub carrying only that
      organization's own bearer token — never the other organization's. Place this in
      `signals.integration-spec.ts` alongside T008 (same stub instance), not in
      `tenant-isolation.spec.ts`, since that file's interception mechanism is AWS-SDK-specific
      and does not apply to a `fetch`-based plugin.
- [ ] T011 [P] [US1] Extend `apps/core-api/test/integration/signals-readonly.integration-spec.ts`'s
      `buildRegistry()` helper (`:41-51`) to also register an `azure` connection, so its existing
      tree-wide checks (no mutating operation, no credential accessor, RAW envelope leaks no
      secret) automatically cover the new plugin with no new assertions needed.

### Implementation for User Story 1

- [ ] T012 [US1] Confirm (via T008's extended registry-list case) that an organization with only
      Azure configured gets a registry serving `azure` and nothing else, and that
      `cloudwatch`/`datadog` are not offered — this should already hold given T002/T005's
      additive-only design; this task is the explicit verification, not new production code.
- [ ] T013 [US1] Confirm story #276's standing check (`specs/073-telemetry-readable-check/`'s
      `telemetry-readable.spec.ts`, once that story's own tasks land) now passes with `azure` on
      the readable side — run it against this branch's state and record the before/after result
      in the PR description (FR-016, SC-006). If story #276 hasn't merged yet, note this as a
      cross-story verification to repeat once it has.

**Checkpoint**: User Story 1 is fully functional — an investigator's organization on Azure can be
discovered and queried (metrics and logs) by the agent, isolated per tenant, raw and unmodified.

---

## Phase 4: User Story 2 - A broken or unreachable Azure connection never breaks the investigation (Priority: P2)

**Goal**: A failing/unreachable/credential-rejecting Azure connection degrades to `partial: true`
+ `error` (or an `invalid-config` refusal when the token exchange itself fails), never a silent
empty success, and never blocks other sources' reads.

**Independent Test**: Point a configured Azure connection at a stub that rejects the token
exchange or returns 401/403 on the ARM/Log Analytics call, and confirm the read fails visibly
while a concurrent healthy source's read still succeeds.

### Tests for User Story 2 ⚠️

- [ ] T014 [P] [US2] Extend T008's `signals.integration-spec.ts` Azure describe block: a case
      where the stub's ARM/Log Analytics route returns 401 or is unreachable, asserting the
      resulting `RawResult` has `partial: true` and a non-empty `error`, never an empty `raw`
      presented as healthy.
- [ ] T015 [P] [US2] Add a new `apps/core-api/src/signals/azure-credential-resolution.spec.ts`
      (no existing file owns generic `TenantCredentialResolver.resolve()` unit coverage per
      source — `tenant-plugin-registry.spec.ts` covers the cache/refusal *mechanism* generically
      but only exercises it with AWS fixtures, and `datadog-migration.spec.ts` is Datadog-specific
      by name; this follows that same one-file-per-provider-scenario convention) with a case where
      a stubbed token endpoint returns non-2xx (revoked/expired client secret): asserts
      `resolve('azure', ...)` returns an `invalid-config` refusal carrying a reason, mirroring how
      an unusable AWS connection is refused today (T004/research.md R2).
- [ ] T016 [US2] Extend the registry-level "a dead source degrades while another still returns"
      case (`signals.integration-spec.ts:411-`) to include `azure` as the dead source alongside a
      healthy `cloudwatch`/`datadog`, confirming the healthy source's data is still returned in
      full (FR-010).

### Implementation for User Story 2

- [ ] T017 [US2] Confirm (via T014/T016) that `AzureMonitorPlugin.invoke()` needs no additional
      try/catch of its own — `PluginRegistry.invoke()`'s existing catch-all already provides
      FR-009/FR-010's guarantee (per contracts/azure-monitor-plugin.md's "invoke() behavior"
      section) — this task is verification, not new production code, unless T014 reveals a real
      gap (e.g. an unhandled rejection that escapes the registry's `try`), in which case fix it
      here.

**Checkpoint**: User Stories 1 and 2 now work together — Azure is a real, queryable,
tenant-isolated source (US1) that degrades safely under failure (US2), at both the token-exchange
layer (T015) and the read layer (T014/T016).

---

## Phase 5: User Story 3 - Azure's advertised capability matches what it can actually do (Priority: P3)

**Goal**: `AzureIntegrationAdapter.capabilities` includes `telemetry` (landed in T006) and story
#276's derived-subset regression test passes for Azure.

**Independent Test**: Inspect `AzureIntegrationAdapter.capabilities` and run story #276's standing
test; both must reflect Azure as genuinely readable.

### Tests for User Story 3 ⚠️

- [ ] T018 [P] [US3] Extend the existing `libs/integrations/test/azure-adapter.spec.ts` with a
      unit test asserting `new AzureIntegrationAdapter().capabilities` includes both
      `'telemetry'` and `'cloud'`.

### Implementation for User Story 3

- [ ] T019 [US3] This story's production change is T006, landed in Phase 2 (deliberately — see
      research.md R6 on why the capability flag and the read path must ship together, never
      separately). This task is the explicit cross-check: re-run T013 (story #276's standing
      check) one more time after T018 and confirm it is green, closing the loop spec.md's User
      Story 3 asks for.

**Checkpoint**: Azure's declared capability and its actual readability agree, verified by story
#276's own regression test — the epic's asymmetry (#275) is closed for Azure.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T020 [P] Run `sc010-no-bespoke-wiring.spec.ts` and `no-env-credentials.spec.ts`
      (`apps/core-api/src/signals/`) unmodified and confirm both still pass — `azure`'s credential
      resolution goes entirely through `TenantCredentialResolver`/`buildRegistry()`, so no bespoke
      wiring or env-var credential read should have been introduced anywhere (FR-012).
- [ ] T021 [P] Run `specs/075-azure-monitor-source-plugin/quickstart.md`'s manual verification
      steps end-to-end against a local `core-api` (or a real Azure tenant, if available) and
      record any deviation.
- [ ] T022 Confirm `libs/integrations/src/azure-adapter.ts`'s `verify()` method (the
      configure/verify path) is untouched by this feature beyond the T006 `capabilities` line —
      diff review, since this story only adds a *reader* of the connection that path already
      produces (spec.md FR-007).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001/T002's types). BLOCKS all three user
  stories — none can be demonstrated without a real, wired `AzureMonitorPlugin` with correct
  classification and capability flag.
- **User Story 1 (Phase 3)**: Depends on Foundational. Independent of User Story 2's specific
  failure-mode tests, though both extend the same `signals.integration-spec.ts` describe block.
- **User Story 2 (Phase 4)**: Depends on Foundational. Independent of User Story 1's happy-path
  tests.
- **User Story 3 (Phase 5)**: Depends on Foundational (T006 specifically) — its own tasks are
  verification only, since the production change already landed in Phase 2.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### User Story Dependencies

- **User Story 1 (P1)**: No dependency on User Story 2 or 3.
- **User Story 2 (P2)**: No dependency on User Story 1 beyond sharing the Foundational plugin —
  its failure cases could in principle be written and observed passing (since the registry's
  catch-all already exists) before US1's happy-path cases are written.
- **User Story 3 (P3)**: Depends on Foundational's T006 having landed; otherwise independent.

### Parallel Opportunities

- T001/T002 (Setup) run in parallel — different concerns (a new type; a proxy-config slot).
- T003 (plugin) and T006/T007 (capability flag; classifyRaw) touch entirely different files and
  can run in parallel; T004/T005 (resolver wiring) depend on T003's plugin existing to construct
  but can be written in parallel with T003 against the contract, then wired together.
- T008, T009, T010, T011 (US1 tests) touch four different files and can run in parallel.
- T014, T015 (US2 tests) touch different files and can run in parallel with each other and with
  US1's tests once Foundational is done.
- T018 (US3 test) is independent of every other test file and can run any time after T006.

---

## Parallel Example: Foundational

```bash
Task: "Implement AzureMonitorPlugin discover/queryMetrics/queryLogs dispatch in azure-monitor.plugin.ts"
Task: "Add azure token-exchange branch + SOURCE_TO_INTEGRATION entry in tenant-credential-resolver.ts"
Task: "Flip AzureIntegrationAdapter.capabilities to include 'telemetry'"
Task: "Add the two classifyRaw branches for Azure Monitor metrics and Log Analytics shapes"
```

## Parallel Example: User Story 1 tests

```bash
Task: "Add startAzureStub() + RAW-passthrough describe block in signals.integration-spec.ts"
Task: "Add classifyRaw Azure-shape assertions"
Task: "Add azure isolation case to tenant-isolation.spec.ts"
Task: "Extend signals-readonly buildRegistry() fixture to include azure"
```

---

## Implementation Strategy

### MVP First (Setup + Foundational + User Story 1)

1. Complete Phase 1: Setup (T001-T002).
2. Complete Phase 2: Foundational (T003-T007) — the plugin exists, is wired, classifies
   correctly, and the capability flag is honest.
3. Complete Phase 3: User Story 1 (T008-T013).
4. **STOP and VALIDATE**: An organization on Azure can be discovered and queried (metrics + logs),
   isolated per tenant. This alone closes the epic's stated goal for Azure.
5. User Story 2 (failure-mode hardening) and User Story 3 (capability-flag verification) can
   follow as fast-follows if not bundled in the same PR — both are largely verification of
   behavior Phase 2 already provides.

### Incremental Delivery

1. Setup + Foundational → the plugin exists, wired, classifying, capability-flagged, untested.
2. Add User Story 1 → validate happy-path discovery/query + isolation → MVP.
3. Add User Story 2 → validate failure degradation (both token-exchange and read-layer failures).
4. Add User Story 3 → confirm the capability flag and #276's regression test agree.
5. Polish confirms nothing regressed elsewhere (existing structural suites, the adapter's own
   configure/verify path, and cross-story with #276's regression check).

### Parallel Team Strategy

With two implementers: one takes Foundational + User Story 1 (the plugin + happy-path proof), the
other picks up User Story 2's failure-mode tests once Foundational lands — both extend the same
`signals.integration-spec.ts` file but in additive, non-conflicting describe blocks/cases. User
Story 3 is small enough for either implementer to pick up last.

---

## Notes

- [P] tasks = different files or non-conflicting regions, no dependencies.
- [Story] label maps task to specific user story for traceability.
- No migration, no new endpoint, no new npm dependency anywhere in this feature.
- T004's token-exchange failure handling is explicitly verified in T015 — the same fail-closed
  posture every other source's credential resolution already has, not a new invention.
- The `classifyRaw` gap (T007/T009) is a real finding from planning (research.md R4), not
  speculative — verify it reproduces (both shapes classify as `'unknown'`) before T007 lands, so
  the fix is provably necessary rather than defensive.
- Commit after each task or logical group.
