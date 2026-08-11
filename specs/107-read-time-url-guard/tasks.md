---
description: "Task list for feature 107 (story #333, epic #331)"
---

# Tasks: Read-Time URL Guard for Fetch-Based Provider Paths

**Input**: Design documents from `/specs/107-read-time-url-guard/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/guarded-fetch-adapter.md, quickstart.md

**Tests**: Included — Constitution Principle VII (test-backed delivery) and this story's own acceptance criteria are each verified by a specific test below.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Path Conventions

Backend monorepo (`apps/`, `libs/`) — see plan.md's Project Structure for the exact files this story touches.

---

## Phase 1: Setup

**Purpose**: Resolve the one open placement decision (research.md R1) before any code lands.

- [ ] T001 Check whether `libs/net-policy` exists on this branch's base at the start of implementation (i.e. whether sibling story #332, `specs/106-url-ssrf-boundary/`, has merged to `dev` first). If it exists, target `libs/net-policy` for T002–T004 below; if not, target `libs/tenant-idp/src/safe-fetch.ts`. Record which was chosen in this task's own commit message — no code ambiguity should reach later tasks.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared guarded-fetch adapter both user stories depend on. Contract: `contracts/guarded-fetch-adapter.md`.

**⚠️ CRITICAL**: No user story task can begin until this phase is complete.

- [ ] T002 Implement `createGuardedFetch(options?: SafeFetchOptions): typeof fetch` in the module resolved by T001 (`libs/tenant-idp/src/safe-fetch.ts` or `libs/net-policy/src/safe-fetch.ts`) — adapts `safeFetch`'s `{status, headers, body, chain}` result into a standard `Response`, normalizing `input`/`init` exactly as `apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s existing private `guardedFetch` method already does (research.md R2) — reuse that method's normalization logic rather than re-deriving it. MUST throw `SafeFetchError` (not resolve with a masked result) on any refusal; MUST NOT catch its own errors.
- [ ] T003 [P] Export `createGuardedFetch` from the resolved module's `index.ts` (`libs/tenant-idp/src/index.ts`, alongside the existing `safeFetch`/`safeFetchJson`/`resolveAndValidate` exports — or the `libs/net-policy` equivalent).
- [ ] T004 [P] Unit tests for `createGuardedFetch` in the resolved module's test file (new `*.spec.ts` alongside the module, following `libs/tenant-idp`'s existing `safe-fetch.spec.ts` SSRF-battery pattern):
  - an allowed address resolves and returns a real `Response` with the upstream body/status/headers intact
  - a disallowed address throws `SafeFetchError` with `reason` set to `hostname_refused` or `address_refused`, and `onConnect`/an outbound-connection spy records zero connection attempts
  - a redirect to a disallowed address is refused (either not followed or refused on re-validation)
  - the connection is made to the specific validated address with `Host`/SNI preserved (assert against `onConnect` or an equivalent instrumentation hook already supported by `safeFetch`)
  - **FR-004 parity**: the same input classified as disallowed by sibling story #332's save-time check (i.e. exercised against the SAME `ip-policy.ts`/`classifyAddress`/`classifyHostname` functions, not a re-derived rule set) is disallowed here too — assert this by calling the shared classifier directly in the test rather than by re-encoding the rule set a second time, so the two stories cannot silently drift apart

**Checkpoint**: `createGuardedFetch` exists, is tested, and is exported — User Story 1 can begin.

---

## Phase 3: User Story 1 - A stored provider address is re-checked every time it is used (Priority: P1) 🎯 MVP

**Goal**: The Datadog plugin and the mock/template provider adapter route their live network calls through `createGuardedFetch()` by default, so a stored address is re-validated at every read, not only at save time.

**Independent Test**: Configure a provider with an address that resolves allowed at save time, change what it resolves to, trigger a read, and confirm the read is refused with zero connection to the new (disallowed) address — exactly quickstart.md step 2.

### Tests for User Story 1

- [ ] T005 [P] [US1] Unit test in `libs/signals/src/plugins/datadog/datadog.plugin.spec.ts`: constructing `DatadogPlugin` with no `fetch` in its config and invoking an operation against an `apiBase` that resolves to a disallowed address throws/surfaces a refusal (via the plugin's real construction path, not a bypassed stub) — this is the FIRST test that exercises the wiring end-to-end, so write it before T009/T010 wire the constructor.
- [ ] T006 [P] [US1] Unit test in `libs/signals/src/plugins/datadog/datadog.plugin.spec.ts`: constructing `DatadogPlugin` with an explicit `fetch` stub in its config (the test seam) bypasses the guard entirely and the stub is called directly — proves FR-010/SC-004 before any other change lands.
- [ ] T007 [P] [US1] Unit test in `libs/integrations/src/mock-adapter.spec.ts`: `verify()` with no `ctx.fetchImpl` against a `baseUrl` resolving to a disallowed address is refused; `verify()` with an explicit `ctx.fetchImpl` stub bypasses the guard (both cases in one test file addition, mirroring T005/T006's pairing).
- [ ] T008 [P] [US1] Integration-style unit test (can live in `datadog.plugin.spec.ts` using a controllable/injectable DNS or address-classification override): an address that resolves ALLOWED on a first call and DISALLOWED on a second call (via `classifyAddressOverride`/`classifyHostnameOverride` or an injectable resolver stub passed through `createGuardedFetch`'s options) succeeds on the first read and is refused on the second — this is the literal proof of SC-002 ("validated in March, dialled in August").

### Implementation for User Story 1

- [ ] T009 [US1] Add optional `fetch?: typeof fetch` field to `DatadogPluginConfig` in `libs/signals/src/plugins/datadog/datadog.plugin.ts` (data-model.md); update the constructor's `client.createConfiguration({...})` call to pass `fetch: config.fetch ?? createGuardedFetch()` (research.md R3/R7). Import `createGuardedFetch` from the module T001 resolved.
- [ ] T010 [US1] Update `libs/integrations/src/mock-adapter.ts`'s `verify()`: change `const f = ctx.fetchImpl ?? globalThis.fetch;` to `const f = ctx.fetchImpl ?? createGuardedFetch();` (research.md R4). Import `createGuardedFetch` from the module T001 resolved.
- [ ] T011 [US1] Confirm (by reading, and by a one-line regression test/assertion if not already covered) that `apps/core-api/src/signals/tenant-credential-resolver.ts`'s Datadog construction site (`tenant-credential-resolver.ts:369-378`) needs NO change — it never sets `fetch` and the plugin's own default now applies. Add a comment at that call site noting the guard is applied inside `DatadogPlugin`'s own constructor, not here, so a future reader does not add a redundant check.
- [ ] T012 [P] [US1] Unit test in `libs/signals/src/plugins/datadog/datadog.plugin.spec.ts`: a redirect response from an allowed address to a disallowed address is refused (FR-005) — exercises the plugin's real `queryMetrics`/`listLogs` call path against a stub HTTP layer that issues a 3xx.
- [ ] T013 [US1] Regression test confirming FR-012: a `DatadogPlugin`/`MockIntegrationAdapter` constructed exactly as it would be for a connection created before this feature (i.e. with no awareness of a "save-time check" ever having run) is still guarded on read — since the guard is unconditional in the constructor/verify() default, this should already hold; write the test to prove it explicitly rather than leave it implied.

**Checkpoint**: User Story 1 is fully functional and independently testable — quickstart.md steps 1, 2, 3, 5 all pass.

---

## Phase 4: User Story 2 - A refused read looks like an ordinary unavailable source (Priority: P1)

**Goal**: Confirm and lock in (via characterization tests) that a read-time refusal reaches the investigation as a standard unavailable-source outcome through the ALREADY-EXISTING catch-all mechanisms (research.md R5) — no new production code in this phase, only tests that would fail if that existing behavior ever regressed.

**Independent Test**: Force a refusal (per US1) during a simulated investigation read and confirm the caller receives a `partial: true`/`error` (or `status: 'failed'`/`detail`) result, never an unhandled exception — quickstart.md step 2.5/3.

### Tests for User Story 2

- [ ] T014 [P] [US2] Unit test in `libs/signals/src/registry/registry.spec.ts`: `PluginRegistry.invoke()` called against a `DatadogPlugin` whose `fetch` throws `SafeFetchError` returns `{ ..., partial: true, error: <message> }` rather than rethrowing — a characterization test proving FR-008 holds through the EXISTING catch-all (`registry.ts:88-100`), with zero new registry code required.
- [ ] T015 [P] [US2] Unit test in `libs/integrations/src/registry.spec.ts`: `IntegrationRegistry.runHealthCheck()` called against a `MockIntegrationAdapter.verify()` that throws `SafeFetchError` returns `{ ok: false, status: 'failed', detail: <message> }` rather than rethrowing — proving FR-008 holds through the EXISTING catch-all (`libs/integrations/src/registry.ts:44-49`).
- [ ] T016 [US2] Integration test (Testcontainers, `apps/core-api/test/integration/`) exercising a live investigation-shaped read through `apps/core-api/src/diagnosis/live-data.ts`'s `query`/`discover` port against an organization whose Datadog connection is configured to refuse at read time: confirm the port's return value is the standard `RawResult`/error-shaped object with no thrown exception reaching the caller (SC-003), and confirm the same investigation can still read from any OTHER configured source in the same test (proves "continues without interruption").
- [ ] T017 [US2] Regression test pinning FR-011: a genuine (non-refused) Datadog HTTP error's `RawResult.error` text, and a genuine mock-adapter `verify()` HTTP failure's `HealthResult.detail` text, are byte-identical before and after this feature — run against the existing pre-feature test fixtures/assertions to confirm no wording changed for the non-refusal case.
- [ ] T018 [US2] Unit test asserting `SafeFetchError`'s thrown message for an address/hostname refusal is textually distinguishable from a generic HTTP/transport error message (FR-009) — e.g. assert it does not read like "HTTP 4xx/5xx" or a raw `ECONNREFUSED`-style string, so an operator reading `detail`/`error` can tell the two apart.

**Checkpoint**: User Stories 1 AND 2 both work independently and together — a refusal from US1's guard is proven (not merely assumed) to surface correctly per US2.

---

## Phase 5: User Story 3 - Existing test seams for provider adapters keep working (Priority: P2)

**Goal**: Prove, structurally, that this feature is additive to the existing test surface — no existing `*.spec.ts` under the two touched libraries needed to change.

**Independent Test**: Run the full existing `libs/signals`/`libs/integrations` unit suites unmodified and confirm they pass — quickstart.md step 4.

### Tests for User Story 3

- [ ] T019 [P] [US3] Run `pnpm nx test signals` and `pnpm nx test integrations` against a clean pre-feature checkout to capture a baseline pass/fail snapshot, then re-run against this feature's branch. Record in the task (or PR description) that the only diffs are files added by T004–T018 above — zero modifications to any pre-existing spec file.
- [ ] T020 [US3] Structural test (new small file, e.g. `libs/integrations/test/fetch-seam.structural.spec.ts` or similar, mirroring the repo's existing `no-monorepo-coupling.test.mjs` precedent) asserting: (a) `VerifyContext.fetchImpl` is still declared optional on the `VerifyContext` type, (b) `DatadogPluginConfig.fetch` is declared optional, (c) every OTHER existing adapter's `ctx.fetchImpl ?? globalThis.fetch` fallback (Slack, PagerDuty, Opsgenie, Teams, Telegram, Azure, GCP, Coralogix) is textually unchanged by this feature (a grep-based check) — so a future reader gets a fast, explicit signal if a later change accidentally narrows the test seam or expands the guard's scope beyond what this story's spec authorizes (FR-013's exclusion boundary), and (d) — **SC-001** — that exactly `DatadogPlugin` and `MockIntegrationAdapter` are the only two production construction sites whose default (non-test-seam) `fetch` resolves to `createGuardedFetch()`, by grepping for `createGuardedFetch()` call sites across `libs/signals` and `libs/integrations` and asserting the count is exactly 2 — the closest this feature can get to "100% of in-scope reads are checked" as a single durable, re-runnable assertion rather than an enumerated one-time claim.

**Checkpoint**: All three user stories are independently functional; the full existing regression suite is untouched.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T021 [P] Run every step of `quickstart.md` manually (or via the automated tests above where each step maps to one) and record the outcome in the PR description.
- [ ] T022 [P] Confirm the AWS/CloudWatch path (`libs/integrations/src/aws-adapter.ts`, `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`) has zero diff from this feature — run `pnpm nx test integrations -- --testPathPattern=aws-adapter` and `pnpm nx test signals -- --testPathPattern=cloudwatch` and confirm both pass unmodified (FR-013 / quickstart.md step 6).
- [ ] T023 Constitution v1.1.0's "Integration documentation" gate: N/A for this story — no new provider, no new customer-visible config field is introduced (only an internal default network-layer change for two ALREADY-documented providers). Note this explicitly in the closing PR description so it isn't mistaken for an overlooked doc requirement.
- [ ] T024 PR description cross-links this story to epic #331 and both siblings (#332 for the save-time check this story makes honest; #334 for the AWS/CloudWatch path this story explicitly excludes), per the epic's own "exactly one implementation of the address policy" closing criterion — a reviewer should be able to see all three stories' relationship without re-deriving it.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately. T001's decision gates T002's import target only.
- **Foundational (Phase 2)**: Depends on T001. BLOCKS both user stories — `createGuardedFetch` must exist before either plugin/adapter can be wired to it.
- **User Story 1 (Phase 3)**: Depends on Phase 2. No dependency on User Story 2 or 3.
- **User Story 2 (Phase 4)**: Depends on Phase 2 AND on User Story 1's wiring (T009/T010) actually existing, since its tests exercise a real refusal produced by US1's code — sequenced after US1 in this tasks list, but note research.md R5 already established the CATCH-ALL mechanism itself needs no new code, so T014/T015 could in principle be written as pure characterization tests against a hand-thrown `SafeFetchError` even before T009/T010 land, if parallel execution is preferred.
- **User Story 3 (Phase 5)**: Depends on Phase 2 + both prior stories' code existing (it is a regression/structural check over the finished feature).
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Parallel Opportunities

- T003/T004 (Phase 2) can run in parallel once T002 lands.
- T005/T006/T007/T008/T012 (US1 tests) can all be written in parallel before T009/T010/T011/T013 (US1 implementation), per standard test-first ordering — though T005 is called out as the first to write since it's the end-to-end proof the others build on.
- T014/T015 (US2) can run in parallel with each other.
- T021/T022 (Polish) can run in parallel.

## Implementation Strategy

### MVP First (User Story 1 Only)

Phase 1 + Phase 2 + Phase 3 (US1) delivers the actual security fix — a stored provider address is re-checked at read time. User Story 2 is a verification/characterization layer proving the fix degrades gracefully (already true by construction per research.md R5); User Story 3 is a non-regression guarantee. All three are small enough that splitting delivery is unlikely to be necessary, but US1 alone is a legitimate, shippable increment if time-boxed.

### Incremental Delivery

1. Setup + Foundational → `createGuardedFetch` ready, tested, exported.
2. User Story 1 → the actual guard is wired into both call sites → **the security gap epic #331 names for these two providers is closed**.
3. User Story 2 → proves the closure is safe (no crash, no degraded investigator experience).
4. User Story 3 → proves the closure is non-disruptive (existing tests, existing test seams, existing AWS path all untouched).
5. Polish → manual quickstart pass + PR cross-links to #331/#332/#334.
