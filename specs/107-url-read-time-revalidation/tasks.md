# Tasks: Re-validate provider URLs at the moment of the outbound request

**Input**: Design documents from `/specs/107-url-read-time-revalidation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Dependency (blocking, external to this feature)**: `@landfall/net-policy` (`resolveAndValidate`,
`safeFetch`, `SafeFetchError`, `IpRefusalReason`, `FetchRefusalReason`) from story #332 /
`specs/106-url-ssrf-boundary/`. If branch `106-url-ssrf-boundary` has not yet merged to `dev` when
this feature's implementation starts, branch this feature's work from `106-url-ssrf-boundary`
directly rather than duplicating `ip-policy.ts`/`safe-fetch.ts` (research.md R6).

**Tests**: Included — this is a security-boundary control (Constitution Principle II/VII) closing
the read-time half of an SSRF-adjacent gap; the redirect/DNS-rebinding cases in particular are the
regression proof SC-001/SC-003 depend on.

**Organization**: Tasks are grouped by user story (spec.md's US1-US4) after a Foundational phase
both P1 stories (US1, US2) depend on — the shared `guardedFetch` wrapper.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)

---

## Phase 1: Setup

**Purpose**: Confirm the external dependency is reachable before building on it.

- [ ] T001 Confirm `@landfall/net-policy` is importable (either `106-url-ssrf-boundary` has merged to `dev`, or this feature's branch is based on top of it) — exporting `resolveAndValidate`, `safeFetch`, `SafeFetchError`, `SafeFetchOptions`, `IpRefusalReason`, `FetchRefusalReason` per `specs/106-url-ssrf-boundary/data-model.md`; if unavailable, STOP and flag per this pipeline's Ask-and-wait/escalation convention rather than duplicating the library

**Checkpoint**: `@landfall/net-policy` is available to import from `libs/signals`, `libs/integrations`, and `apps/core-api/src/tenant-idp`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared `guardedFetch` wrapper both P1 stories (US1, US2) call. Nothing in Phase 3/4 can be implemented before this phase is done.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Add `guardedFetch(input, init, opts): Promise<Response>` to `libs/net-policy/src/guarded-fetch.ts` (new file) — adapts `safeFetch`'s `{status, headers, body, chain}` result into a Fetch API `Response`, re-throwing `SafeFetchError` unchanged on refusal, per `contracts/guarded-fetch.md`
- [ ] T003 Export `guardedFetch` from `libs/net-policy/src/index.ts`
- [ ] T004 [P] Create `libs/net-policy/test/guarded-fetch.spec.ts`: a permitted URL returns a `Response` with the correct status/headers/body; a forbidden address throws `SafeFetchError` before any connection (assert via `onConnect`, not merely a caught error); a redirect to a forbidden address throws without following it; `init.headers`/`init.body` are carried through to the underlying `safeFetch` call unchanged
- [ ] T005 Refactor `apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s private `guardedFetch` method to delegate to `@landfall/net-policy`'s `guardedFetch(input, init, { allowInsecureHttp, maxBytes: SIZE_CAPS.jwks, timeoutMs: 5_000 })`, per `contracts/guarded-fetch.md`'s "Existing caller, refactored to delegate" — behavior must be byte-for-byte unchanged
- [ ] T006 Run the existing `oidc-client.factory` test suite (feature 043) and confirm it passes with ZERO assertion changes — the regression gate for T005 (research.md R1)

**Checkpoint**: `guardedFetch` exists, is tested, and `oidc-client.factory.ts` now delegates to it with no behavior change — ready for both US1 and US2.

**Note (FR-003 traceability)**: Host/TLS-SNI preservation on the pinned connection is `safeFetch`'s
own existing, already-tested guarantee (`connectAndRead`'s `servername`/`host` handling) — this
feature adds no new code for it. Coverage is transitive, via T006's and T024's runs of the existing
(moved-by-#332) `safe-fetch.spec.ts` battery, not a dedicated new task.

---

## Phase 3: User Story 1 - A read against a stored URL is refused if that URL now resolves somewhere forbidden (Priority: P1) 🎯 MVP

**Goal**: Every Datadog SDK call (`queryMetrics`/`listLogs`) re-validates the resolved address at the moment it is actually made, refusing if it now resolves to a forbidden address — even when the same `apiBase` passed validation at `configure` time.

**Independent Test**: Configure Datadog with an `apiBase` hostname that currently resolves to a permitted address. Change its DNS to resolve to a forbidden address. Trigger a live Datadog read and confirm it is refused before any connection is made, via `PluginRegistry.invoke()`'s standard `{partial:true, error}` outcome.

### Tests for User Story 1

- [ ] T007 [P] [US1] Confirm `@datadog/datadog-api-client@^1.28.0`'s `Configuration.httpApi`/`HttpLibrary` shape against the installed package's TypeScript type declarations (per research.md R2's verification note) — record the confirmed shape (or, if it does not match, the decision to use the fallback) in `research.md` R2
- [ ] T008 [P] [US1] Create `libs/signals/test/plugins/datadog/datadog-http-library.spec.ts`: a permitted `apiBase` request succeeds and returns the expected `ResponseContext`; a forbidden address throws `SafeFetchError` before any connection; a redirect to a forbidden address is refused; `allowInsecureHttp: true` permits an `http://` LocalStack-shaped host, `false` refuses it

### Implementation for User Story 1

- [ ] T009 [US1] Create `libs/signals/src/plugins/datadog/datadog-http-library.ts` implementing `DatadogHttpLibrary` per `contracts/datadog-http-library.md` (or its documented fallback if T007 finds the primary shape unavailable) — delegates to `@landfall/net-policy`'s `guardedFetch` (T002)
- [ ] T010 [US1] Wire `configuration.httpApi = new DatadogHttpLibrary({ allowInsecureHttp: config.allowInsecureUrls ?? false })` into `DatadogPlugin`'s constructor in `libs/signals/src/plugins/datadog/datadog.plugin.ts`, after `client.createConfiguration(...)`
- [ ] T011 [US1] Add optional `allowInsecureUrls?: boolean` to `DatadogPluginConfig` in `libs/signals/src/plugins/datadog/datadog.plugin.ts`
- [ ] T012 [US1] Inject `AppConfigService` into `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `TenantCredentialResolver` constructor and thread `this.config.integrations.allowInsecureUrls` into the `datadog: {...}` block's construction call (around `tenant-credential-resolver.ts:374-380`), alongside the existing `apiBase`/`apiKey`/`appKey` fields — this changes the constructor signature, so update every existing production instantiation (module providers) AND every test double/mock that constructs `TenantCredentialResolver` directly to pass the new dependency
- [ ] T013 [P] [US1] Add integration-level case to the signals integration test suite (or `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts` if it is the right home per existing convention): a Datadog connection whose `apiBase` resolves to a forbidden address at read time (not at `configure` time) produces `RawResult{partial:true, error}` from `PluginRegistry.invoke()`, with zero connections made to the forbidden address
- [ ] T014 [US1] Confirm `DatadogPlugin.dispatch()`/`operations()` are unmodified — this story's entire implementation is inside client construction (per plan.md's Constraints)

**Checkpoint**: User Story 1 is fully functional and independently testable — a Datadog read is safe even when the stored `apiBase`'s DNS has changed since `configure`.

---

## Phase 4: User Story 2 - The mock adapter's outbound fetch cannot be used to exfiltrate an organization's API key to an arbitrary host (Priority: P1)

**Goal**: The mock adapter's production `fetch` call (when no `fetchImpl` is injected) routes through `guardedFetch`, so a `baseUrl` naming a forbidden address never sends the request — including the `Authorization: Bearer <apiKey>` header — while every existing `fetchImpl`-injecting test keeps working unchanged.

**Independent Test**: Configure the mock adapter with a `baseUrl` naming a forbidden address and a real `apiKey`. Trigger `verify()`. Confirm the request — and the credential it would have carried — never leaves the process.

### Tests for User Story 2

- [ ] T015 [P] [US2] Add cases to `libs/integrations/test/mock-adapter.spec.ts`: a forbidden `baseUrl` → `verify()` returns `{ok:false, status:'failed', detail}` and no request was sent (assert via an injected `onConnect`-equivalent hook or a spy on the guarded call, not merely on the returned value); a permitted `baseUrl` → unchanged existing-shape success; every EXISTING test that injects `ctx.fetchImpl` still passes with zero modification (regression assertion)

### Implementation for User Story 2

- [ ] T016 [P] [US2] Add optional `allowInsecureUrls?: boolean` to `VerifyContext` in `libs/integrations/src/types.ts`
- [ ] T017 [US2] In `libs/integrations/src/mock-adapter.ts:25`, change `const f = ctx.fetchImpl ?? globalThis.fetch;` to check `ctx.fetchImpl` first (unchanged, bypasses the guard exactly as today) and fall back to a `guardedFetch`-backed wrapper (`(input, init) => guardedFetch(input, init, { allowInsecureHttp: ctx.allowInsecureUrls ?? false })`) as the production default, per `contracts/guarded-fetch.md` and research.md R3
- [ ] T018 [US2] Thread `allowInsecureUrls` from `AppConfigService.integrations.allowInsecureUrls` into every `VerifyContext` construction call site in `apps/core-api/src/integrations` (the `configure`/`health-check` controller-to-service path), reusing story #332's existing config surface rather than inventing a second one

**Checkpoint**: User Story 2 is fully functional and independently testable — the mock adapter's credential-carrying request cannot reach a forbidden host, and no existing adapter test broke.

---

## Phase 5: User Story 3 - A redirect cannot be used to reach a forbidden address after the initial hop passed (Priority: P2)

**Goal**: Confirm — and lock in with tests — that a redirect from a permitted first hop to a forbidden second hop is refused for both US1 and US2's call sites, inherited automatically from `safeFetch`'s existing per-hop re-validation (research.md R5, no new production code).

**Independent Test**: Point a `fetch`-based provider path at a host that redirects to a forbidden address; confirm the second hop is refused.

### Tests for User Story 3

- [ ] T019 [P] [US3] Add a redirect-to-forbidden-address case to `libs/net-policy/test/guarded-fetch.spec.ts` (if not already covered by T004) using `safeFetch`'s existing hostile-server integration-test pattern
- [ ] T020 [P] [US3] Add a redirect-to-permitted-address regression case (redirect still followed normally, response returned) to the same file — confirms this story adds no behavior change to the working case

**Checkpoint**: Redirect re-validation is proven for the shared `guardedFetch` wrapper both US1 and US2 sit on top of — no story-specific production code was needed.

---

## Phase 6: User Story 4 - A read-time refusal reads as "this source is unavailable," never as a crash (Priority: P2)

**Goal**: Confirm — and lock in with tests — that a `SafeFetchError` thrown from either call site already surfaces through the EXISTING `PluginRegistry.invoke()`/`IntegrationRegistry.runHealthCheck` catch-and-wrap paths, with no leaked resolved address or transport detail (research.md R4, no new production code expected).

**Independent Test**: Trigger a read-time refusal via US1's Datadog path during a simulated live read; confirm the caller receives the standard `{partial:true, error}` shape, not an unhandled exception, and that `error` contains no resolved IP address.

### Tests for User Story 4

- [ ] T021 [P] [US4] Add a case asserting `PluginRegistry.invoke('datadog', ...)` returns `{partial:true, error}` (not a thrown exception) when the underlying `DatadogHttpLibrary` refuses, to the same integration suite T013 touches
- [ ] T022 [P] [US4] Add a case asserting `IntegrationRegistry.runHealthCheck('mock', ...)` returns `{ok:false, status:'failed', detail}` (not a thrown exception) when the mock adapter's guarded call refuses
- [ ] T023 [US4] Assert, in both T021 and T022, that the returned `error`/`detail` string contains the refused hostname but never a resolved IP address, DNS response detail, or stack trace (FR-011) — if this assertion fails, add message-scrubbing at the two call sites (not inside `@landfall/net-policy`, which is shared and story #332's to own) rather than changing `SafeFetchError` itself

**Checkpoint**: All four user stories are independently verified. If T021-T023 pass with zero new production code, that confirms research.md R4's finding that the existing failure-handling paths already satisfy FR-008/FR-011.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T024 [P] Run the full regression suite for touched packages: `pnpm nx run-many -t test -p net-policy,signals,integrations,tenant-idp,core-api` — confirm zero regressions beyond the intentional new cases in this feature
- [ ] T025 [P] Run `pnpm nx run-many -t typecheck -p net-policy,signals,integrations,core-api`
- [ ] T026 Walk `quickstart.md` end to end against a local dev stack (or the closest available approximation) and record results — step 1 is also SC-006's (informal, manual) latency-parity verification; this success criterion has no automated task by design, matching this repo's convention for latency assertions elsewhere
- [ ] T027 If T007/T009 used the fallback described in `contracts/datadog-http-library.md` (the primary `httpApi` shape was unavailable), record the gap against FR-002/FR-004 explicitly in `research.md` R2 and open a follow-up story — do not silently ship reduced coverage

---

## Dependencies & Execution Order

- **Setup (Phase 1)**: T001 — blocks everything.
- **Foundational (Phase 2)**: T002-T006 — blocks US1 (Phase 3) and US2 (Phase 4). Must complete first.
- **User Story 1 (Phase 3)**: T007-T014 — depends on Phase 2 only. Independently testable/shippable once done (🎯 MVP candidate, P1).
- **User Story 2 (Phase 4)**: T015-T018 — depends on Phase 2 only, NOT on US1. Independently testable/shippable in parallel with US1 (🎯 MVP candidate, P1).
- **User Story 3 (Phase 5)**: T019-T020 — depends on Phase 2 (guardedFetch/safeFetch's existing redirect logic); best sequenced after US1/US2 exist to exercise real call sites, but its own test file (`guarded-fetch.spec.ts`) only needs Phase 2.
- **User Story 4 (Phase 6)**: T021-T023 — depends on US1 (T013's integration harness) and US2 (mock adapter's guarded path) both existing to exercise real refusal-propagation.
- **Polish (Phase 7)**: T024-T027 — after all stories are done.

## Parallel Execution Examples

- Phase 2: T004 (`guarded-fetch.spec.ts`) can run in parallel with T005 (the `oidc-client.factory.ts` refactor) once T002/T003 land — different files.
- Phase 3: T007 (SDK shape verification) and T008 (test file) can run in parallel; both feed T009.
- Phase 3 vs Phase 4: US1 (T007-T014) and US2 (T015-T018) touch entirely different files (`libs/signals/*` vs `libs/integrations/*`) and can be implemented by two engineers/agents concurrently once Phase 2 is done.
- Phase 6: T021 and T022 are independent files/suites and can run in parallel.

## Implementation Strategy

**MVP = US1 + US2 together** (both P1, per spec.md's own priority rationale: US1 closes the
five-month DNS-rebind race for the sibling story's save-time check, US2 closes the specific
credential-exfiltration risk the epic names explicitly — neither alone is the "majority of risk
reduction" the way story #332's US1 was; here it is genuinely both P1s together). US3 (redirects)
and US4 (refusal presentation) are expected, per research.md R4/R5, to require ZERO new production
code beyond what US1/US2 already build — their phases exist to PROVE that with tests, not to add
mechanism. If either phase's tests fail that expectation, treat the failure as a real, newly
discovered gap (not a spec error) and add the minimal production code needed, recording the
deviation from R4/R5 in `research.md`.
