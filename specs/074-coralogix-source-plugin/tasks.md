---
description: "Task list for Coralogix Source Plugin"
---

# Tasks: Coralogix Source Plugin

**Input**: Design documents from `/specs/074-coralogix-source-plugin/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/coralogix-plugin.md, quickstart.md

**Tests**: Included — the spec's own acceptance criteria demand raw-passthrough, graceful
degradation, and cross-tenant isolation all be demonstrably proven, following this repo's
existing per-plugin testing convention (Testcontainers integration specs, not a new unit-test
location — see research.md R5 and plan.md's Testing note).

**Organization**: Tasks are grouped by user story (US1 = the plugin itself is queryable, US2 =
failure/degradation safety), matching spec.md's two priorities.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Shared lib `libs/signals` + NestJS monorepo app `apps/core-api` — see plan.md's Project Structure
section for the authoritative file list.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The new config/wiring types both user stories build on.

- [ ] T001 [P] Add `CoralogixPluginConfig` (`{ apiBase: string; apiKey: string }`) and export it
      from `libs/signals/src/plugins/index.ts`, per data-model.md.
- [ ] T002 [P] Add `coralogix?: CoralogixPluginConfig` to `SignalsProxyConfig`
      (`libs/signals/src/proxy/proxy.ts`) and register `new CoralogixPlugin(config.coralogix)`
      inside `createPluginRegistry()` when present — mirrors the existing `aws`/`datadog`
      branches exactly (`proxy.ts:52-55`).

**Checkpoint**: Types + registration slot exist; no plugin implementation yet, nothing wired to
`core-api` yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The plugin implementation itself — both user stories exercise it, so it must exist
before either can be demonstrated end-to-end. (The plugin's *shape* is foundational; its
*failure-handling behavior*, tested in User Story 2, needs no separate implementation — the
registry's existing catch-all already provides it, per research.md/contracts.)

**⚠️ CRITICAL**: No user story can be demonstrated until this phase is complete.

- [ ] T003 Implement `CoralogixPlugin` in `libs/signals/src/plugins/coralogix/coralogix.plugin.ts`
      implementing `SourcePlugin` (`source = 'coralogix'`), per
      `contracts/coralogix-plugin.md`: `operations()` returns the `discover` and `query`
      descriptors; `invoke()` dispatches both to `POST {apiBase}/api/v1/dataprime/query` with
      `Authorization: Bearer {apiKey}` via `fetch`, and wraps the raw JSON response in
      `rawResult('coralogix', operation, params, raw)` (research.md R1). No try/catch needed
      inside the plugin — a thrown error propagates for `PluginRegistry.invoke()` to catch
      (research.md/contracts "Failure behavior").
- [ ] T004 Implement the `discover` operation's DataPrime query construction (a query
      surfacing recent application/subsystem activity over `params.lookbackMinutes`, default a
      short recent window) per research.md R2 — flagged there for verification of the exact
      `$m.applicationname`/`$m.subsystemname` field-access syntax against the live DataPrime
      language reference during this task, since research only confirmed the pipeline shape, not
      the precise field prefix.
- [ ] T005 Add `coralogixApiBase(config)` to `apps/core-api/src/signals/tenant-credential-
      resolver.ts`, mirroring the existing `datadogApiBase(config)` (`:63-69`) exactly: read
      `config.domain` and return `` `https://api.${domain}` `` (research.md R3).
- [ ] T006 Add `coralogix: 'coralogix'` to `SOURCE_TO_INTEGRATION`
      (`tenant-credential-resolver.ts:46-49`) and a `coralogix` branch to `buildRegistry()`
      (`:236-280`, alongside the existing `cloudwatch`/`datadog` branches): read the connection's
      `apiKey`, derive `apiBase` via T005's `coralogixApiBase()`, and construct
      `createPluginRegistry({ coralogix: { apiBase, apiKey } })` — mirrors the existing
      `datadog` branch's shape exactly.

**Checkpoint**: `coralogix` is now a real, resolvable, per-tenant-credentialed source. Both user
stories can now be demonstrated.

---

## Phase 3: User Story 1 - Investigator queries Coralogix during a live incident (Priority: P1) 🎯 MVP

**Goal**: An organization that has configured Coralogix gets it offered as a queryable telemetry
source, with discovery and query reads both returning Coralogix's raw data, isolated per tenant.

**Independent Test**: Configure Coralogix for an organization with nothing else configured, confirm
`coralogix` (and only `coralogix`) is offered, and that discovery/query reads return real
(stubbed) Coralogix data untouched.

### Tests for User Story 1 ⚠️

- [ ] T007 [P] [US1] In `apps/core-api/test/integration/signals.integration-spec.ts`, add a
      `startCoralogixStub()` local mock HTTP server (mirroring `startDatadogStub()`, `:53-` —
      responds on `/api/v1/dataprime/query`) and a new `describe('Coralogix plugin (mock
      endpoint) — RAW passthrough', ...)` block: asserts `discover` and `query` each return
      `result.source === 'coralogix'` and `result.raw` matching the stub's fixture response
      byte-for-byte (no reshaping). Also extend the existing "registry list + graceful
      degradation" describe block (`:398-410`, which today asserts
      `sources).toEqual(['cloudwatch', 'datadog'])` for a registry built from both) with a case
      built from `{ coralogix: {...} }` alone, asserting the listed `sources` is exactly
      `['coralogix']` — the explicit proof of FR-001/FR-002 ("offered iff configured, nothing
      else alongside it"), which nothing else in this task list otherwise directly tests.
- [ ] T008 [P] [US1] Extend `apps/core-api/src/signals/tenant-isolation.spec.ts` with a
      `coralogix` case: two organizations, two different stored API keys, asserting (via an
      injected `fetchImpl` capturing outbound requests, research.md R4) that each organization's
      `query`/`discover` calls carry only that organization's own key and reach the expected host
      — never the other organization's credential.
- [ ] T009 [P] [US1] Extend `apps/core-api/test/integration/signals-readonly.integration-spec.ts`'s
      `buildRegistry()` helper (`:41-51`) to also register a `coralogix` connection, so its
      existing tree-wide checks (no mutating operation, no credential accessor, RAW envelope
      leaks no secret) automatically cover the new plugin with no new assertions needed.

### Implementation for User Story 1

- [ ] T010 [US1] Confirm (via T007's extended registry-list case) that an organization with only
      Coralogix configured gets a registry serving `coralogix` and nothing else, and that
      `cloudwatch`/`datadog` are not offered — this should already hold given T002/T006's
      additive-only design; this task is the explicit verification, not new production code.
- [ ] T011 [US1] Confirm story #276's standing check (`specs/073-telemetry-readable-check/`'s
      `telemetry-readable.spec.ts`, once that story's own T007/T008 land) now passes with
      `coralogix` on the readable side — run it against this branch's state and record the
      before/after result in the PR description (FR-012, SC-005). If story #276 hasn't merged
      yet, note this as a cross-story verification to repeat once it has.

**Checkpoint**: User Story 1 is fully functional — an investigator's organization on Coralogix
can be discovered and queried by the agent, isolated per tenant, raw and unmodified.

---

## Phase 4: User Story 2 - A broken or unreachable Coralogix connection never breaks the investigation (Priority: P2)

**Goal**: A failing/unreachable/credential-rejecting Coralogix connection degrades to
`partial: true` + `error`, never a silent empty success, and never blocks other sources' reads.

**Independent Test**: Point a configured Coralogix connection at an unreachable stub or one that
returns 401, and confirm the read fails visibly while a concurrent healthy source's read still
succeeds.

### Tests for User Story 2 ⚠️

- [ ] T012 [P] [US2] Extend T007's `signals.integration-spec.ts` Coralogix describe block: a case
      pointing the plugin at an unreachable host and asserting the resulting `RawResult` has
      `partial: true` and a non-empty `error`, never an empty `raw` presented as healthy.
- [ ] T013 [P] [US2] Extend the same block: a case where the stub responds 401, asserting
      `partial: true` with an error message reflecting the rejected credential (mirroring
      `coralogix-adapter.ts:26`'s existing 401/403 handling in `verify()`, for consistency of
      failure-reason wording across the adapter and the plugin).
- [ ] T014 [US2] Extend the registry-level "a dead source degrades while another still returns"
      case (`signals.integration-spec.ts:411-`) to include `coralogix` as the dead source
      alongside a healthy `cloudwatch`/`datadog`, confirming the healthy source's data is still
      returned in full (FR-009).

### Implementation for User Story 2

- [ ] T015 [US2] Confirm (via T012/T013) that `CoralogixPlugin.invoke()` needs no additional
      try/catch of its own — `PluginRegistry.invoke()`'s existing catch-all already provides
      FR-008/FR-009's guarantee (per contracts/coralogix-plugin.md's "Failure behavior" section)
      — this task is verification, not new production code, unless T012/T013 reveal a real gap
      (e.g. an unhandled rejection that escapes the registry's `try`), in which case fix it here.

**Checkpoint**: Both user stories now work together — Coralogix is a real, queryable,
tenant-isolated source (US1) that degrades safely under failure (US2).

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T016 [P] Run `sc010-no-bespoke-wiring.spec.ts` and `no-env-credentials.spec.ts` unmodified
      and confirm both still pass — `coralogix`'s credential resolution goes entirely through
      `TenantCredentialResolver`/`buildRegistry()`, so no bespoke wiring or env-var credential
      read should have been introduced anywhere (FR-011).
- [ ] T017 [P] Run `specs/074-coralogix-source-plugin/quickstart.md`'s manual verification steps
      end-to-end against a local `core-api` (or a real Coralogix account, if available) and record
      any deviation.
- [ ] T018 Confirm `libs/integrations/src/coralogix-adapter.ts` (configure/verify/persist) is
      completely untouched by this feature — diff review, since this story only adds a *reader* of
      the connection that path already produces (spec.md FR-006).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001/T002's types). BLOCKS both user stories —
  neither can be demonstrated without a real, wired `CoralogixPlugin`.
- **User Story 1 (Phase 3)**: Depends on Foundational. Independent of User Story 2's specific
  failure-mode tests, though both extend the same `signals.integration-spec.ts` describe block.
- **User Story 2 (Phase 4)**: Depends on Foundational. Independent of User Story 1's happy-path
  tests.
- **Polish (Phase 5)**: Depends on both user stories being complete.

### User Story Dependencies

- **User Story 1 (P1)**: No dependency on User Story 2.
- **User Story 2 (P2)**: No dependency on User Story 1 beyond sharing the Foundational plugin —
  its failure cases could in principle be written and observed passing (since the registry's
  catch-all already exists) before US1's happy-path cases are written.

### Parallel Opportunities

- T001/T002 (Setup) run in parallel — different concerns (a new type; a proxy-config slot).
- T003 must complete before T004 can be meaningfully tested (T004 is part of T003's `discover`
  dispatch), but both are Foundational and block every user story either way.
- T005 and T006 depend on each other in sequence (T006 calls T005's helper) but are independent
  of T003/T004 (different files) — could be done in parallel with the plugin implementation.
- T007, T008, T009 (US1 tests) touch three different files and can run in parallel.
- T012, T013 (US2 tests) extend the same describe block T007 created — sequence after T007, but
  parallel with each other and with T008/T009.
- User Story 1's test-writing (T007-T009) and User Story 2's test-writing (T012-T013) can proceed
  in parallel by different implementers once Foundational (T003-T006) is done.

---

## Parallel Example: Foundational

```bash
Task: "Implement CoralogixPlugin discover/query dispatch in coralogix.plugin.ts"
Task: "Add coralogixApiBase() + SOURCE_TO_INTEGRATION entry + buildRegistry() branch in tenant-credential-resolver.ts"
```

## Parallel Example: User Story 1 tests

```bash
Task: "Add startCoralogixStub() + RAW-passthrough describe block in signals.integration-spec.ts"
Task: "Add coralogix isolation case to tenant-isolation.spec.ts"
Task: "Extend signals-readonly buildRegistry() fixture to include coralogix"
```

---

## Implementation Strategy

### MVP First (Setup + Foundational + User Story 1)

1. Complete Phase 1: Setup (T001-T002).
2. Complete Phase 2: Foundational (T003-T006) — the plugin exists and is wired.
3. Complete Phase 3: User Story 1 (T007-T011).
4. **STOP and VALIDATE**: An organization on Coralogix can be discovered and queried, isolated per
   tenant. This alone closes the epic's stated goal ("connecting Coralogix buys you something").
5. User Story 2 (failure-mode hardening) can follow as a fast-follow if not bundled in the same
   PR — the registry's existing catch-all likely already provides its guarantee for free (T015).

### Incremental Delivery

1. Setup + Foundational → the plugin exists, wired, untested.
2. Add User Story 1 → validate happy-path discovery/query + isolation → MVP.
3. Add User Story 2 → validate failure degradation → done.
4. Polish confirms nothing regressed elsewhere (existing structural suites, the adapter's own
   configure/verify path, and cross-story with #276's regression check).

### Parallel Team Strategy

With two implementers: one takes Foundational + User Story 1 (the plugin + happy-path proof),
the other picks up User Story 2's failure-mode tests once Foundational lands — both extend the
same `signals.integration-spec.ts` file but in additive, non-conflicting describe blocks/cases.

---

## Notes

- [P] tasks = different files or non-conflicting regions, no dependencies.
- [Story] label maps task to specific user story for traceability.
- No migration, no new endpoint, no new npm dependency anywhere in this feature.
- T004's exact DataPrime field-syntax detail is explicitly flagged (research.md R2) as needing
  live verification during implementation — not asserted with false confidence from a web search.
- Commit after each task or logical group.
