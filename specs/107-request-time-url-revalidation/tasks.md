# Tasks: Re-validate provider URLs at the moment of the outbound request

**Input**: Design documents from `/specs/107-request-time-url-revalidation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — Constitution Principle II/VII (security-boundary control, test-backed
delivery), matching the dual unit+integration coverage pattern every sibling story in this epic
(#332) already ships.

**Hard dependency**: This entire feature builds on `@landfall/net-policy`, which does not exist
until story #332 (`specs/106-url-ssrf-boundary/`, complete but not yet merged to `dev`) lands.
Every task below that imports from `@landfall/net-policy` is marked `[BLOCKED: #332]`. The pure
regression-proof tasks (confirming today's behavior before any change) are not blocked.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

**Purpose**: Confirm the starting state this feature builds on before changing anything.

- [ ] T001 [P] Run the existing `libs/signals` and `libs/integrations` unit test suites as a
      baseline and record the pass count — this is the regression floor SC-004 measures against
      (per quickstart.md §5)

**Checkpoint**: Known-good baseline recorded.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Nothing in Phase 3/4 can be implemented before `@landfall/net-policy` exists (#332)
and the shared guarded-fetch shape both call sites use is decided.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [BLOCKED: #332] Confirm `@landfall/net-policy` exports `resolveAndValidate`, `safeFetch`,
      `SafeFetchError`, and their existing option/result types with the exact signatures
      `libs/tenant-idp/src/safe-fetch.ts` has today (per research.md R1) — a byte-for-byte
      signature check, not a re-implementation
- [ ] T003 [BLOCKED: #332] [P] Add `allowInsecureHttp?: boolean` to `VerifyContext` in
      `libs/integrations/src/types.ts` (per data-model.md) — defaults to `false`/absent-is-false
      wherever consumed
- [ ] T004 [BLOCKED: #332] [P] Add `buildGuardedFetch(allowInsecureHttp: boolean): typeof fetch`
      to `libs/integrations/src/` (new small file, e.g. `guarded-fetch.ts`) — adapts
      `@landfall/net-policy`'s `safeFetch` to the plain WHATWG `fetch(url, init) => Promise<Response>`
      shape, per contracts/request-time-guard.md's mock-adapter section; exported from
      `libs/integrations/src/index.ts`
- [ ] T005 [BLOCKED: #332] [P] Add a guarded-fetch adapter for the Datadog SDK's `HttpLibrary`
      interface in `libs/signals/src/plugins/datadog/` (new file, e.g. `guarded-http-api.ts`) —
      constructs `client.IsomorphicFetchHttpLibrary()`, overrides its `.fetch` with a wrapper
      calling `@landfall/net-policy`'s `safeFetch`, mirroring `oidc-client.factory.ts`'s
      `guardedFetch` shape (per research.md R2 / contracts/request-time-guard.md)

**Checkpoint**: Both guarded-fetch adapters exist as independently unit-testable functions — but
nothing calls them yet.

---

## Phase 3: User Story 1 - A stored provider URL is re-checked every time it is actually used to fetch data (Priority: P1) 🎯 MVP

**Goal**: `DatadogPlugin`'s `queryMetrics`/`listLogs` refuse a request whose `apiBase` currently
resolves to a forbidden address, regardless of what it resolved to at save time.

**Independent Test**: Construct a `DatadogPlugin` with an `apiBase` that currently resolves to a
forbidden address (no `fetchImpl` override) and confirm an operation call rejects with no outbound
connection made; confirm the SAME construction with a permitted address succeeds unchanged.

### Tests for User Story 1

- [ ] T006 [P] [US1] Add unit tests to `libs/signals/test/datadog.plugin.spec.ts` (new file)
      covering: a forbidden-address `apiBase` → operation call rejects with no request observed on
      an injected transport spy, exercised across loopback, RFC 1918 private, and link-local cases
      (SC-003); a permitted-address `apiBase` → operation call succeeds unchanged (regression); the
      DNS-changes-after-construction case from quickstart.md §2 (vary what the hostname resolves to
      between plugin construction and the operation call — the resolution MUST be re-checked, not
      cached from construction time); a permitted-address request's outbound `Host` header / TLS
      SNI matches the original hostname, not a resolved IP literal (FR-005 — the validated-address
      property `resolveAndValidate` establishes must not be lost when adapted to the SDK's request)
- [ ] T007 [US1] Add an integration-level case (wherever the existing per-tenant Datadog read path
      is exercised, e.g. alongside `signals-multi-connection.integration-spec.ts` or a new spec)
      per quickstart.md §2: a real tenant-resolved `DatadogPlugin` read against a forbidden address
      degrades through `PluginRegistry.invoke()`'s existing `{partial:true, error}` shape — never
      an unhandled rejection at the caller

### Implementation for User Story 1

- [ ] T008 [US1] Wire T005's guarded `HttpLibrary` adapter into `DatadogPlugin`'s constructor in
      `libs/signals/src/plugins/datadog/datadog.plugin.ts` — replace the unconditional
      `baseServer: new client.ServerConfiguration(config.apiBase, {})`-only configuration with one
      that also passes `httpApi: <guarded adapter>` to `client.createConfiguration(...)`, per
      contracts/request-time-guard.md
- [ ] T009 [US1] Add the new constructor parameters `fetchImpl?: typeof fetch` and
      `allowInsecureHttp?: boolean` to `DatadogPlugin` (per data-model.md) — when `fetchImpl` is
      supplied, set it directly as the `IsomorphicFetchHttpLibrary`'s `.fetch` (bypassing the
      guard, mirroring `CoralogixPlugin`'s existing test-injection shape); when absent, build the
      guarded adapter from T005 using `allowInsecureHttp`
- [ ] T010 [US1] Update `createPluginRegistry`'s Datadog branch in `libs/signals/src/proxy/proxy.ts`
      and its caller in `apps/core-api/src/signals/tenant-credential-resolver.ts` to resolve and
      pass `allowInsecureHttp` from `AppConfigService.integrations.allowInsecureUrls` (#332) —
      production construction only; no `fetchImpl` is ever passed from production code

**Checkpoint**: User Story 1 is fully functional and independently testable — Datadog reads are
safe.

---

## Phase 4: User Story 2 - The mock/test integration adapter's health-check probe is covered by the same guarantee (Priority: P1)

**Goal**: `MockIntegrationAdapter.verify()` refuses a `baseUrl` that currently resolves to a
forbidden address, using the same guard, independent of which caller invokes `verify()`.

**Independent Test**: Call `MockIntegrationAdapter.verify()` with a `baseUrl` resolving to a
forbidden address and no `ctx.fetchImpl` override; confirm it returns
`{ok:false, status:'failed', ...}` with no outbound request made, per quickstart.md §3.

### Tests for User Story 2

- [ ] T011 [P] [US2] Add unit tests to `libs/integrations/test/mock-adapter.spec.ts` (new file, or
      extend an existing mock-adapter test file if one already covers other scenarios) covering:
      a forbidden-address `baseUrl` with no `fetchImpl` → `verify()` refuses with no request
      observed, exercised across loopback, RFC 1918 private, and link-local cases (SC-003); a
      permitted-address `baseUrl` → unchanged (regression), including the `Host` header reaching
      the destination matching the original hostname (FR-005); `ctx.fetchImpl` supplied → guard
      bypassed, injected fake used directly (existing test shape, must keep passing)
- [ ] T012 [US2] Add an integration-level case per quickstart.md §3: `IntegrationRegistry.runHealthCheck('mock', ...)`
      with a forbidden `baseUrl` and no injected transport returns the ordinary
      `{ok:false, status:'failed', detail:<policy reason>}` `HealthResult` — never a thrown/unhandled
      error surfacing at the controller layer (contracts/request-time-guard.md's `runHealthCheck`
      catch-and-degrade proof)

### Implementation for User Story 2

- [ ] T013 [US2] Change `MockIntegrationAdapter.verify()`'s `const f = ctx.fetchImpl ?? globalThis.fetch;`
      in `libs/integrations/src/mock-adapter.ts` to
      `const f = ctx.fetchImpl ?? buildGuardedFetch(ctx.allowInsecureHttp ?? false);` (T004's helper)
- [ ] T014 [US2] Resolve `allowInsecureHttp` from `AppConfigService.integrations.allowInsecureUrls`
      wherever `apps/core-api/src/integrations/integrations.service.ts` constructs the
      `VerifyContext` passed into `IntegrationRegistry.runHealthCheck(...)` (both the `configure()`
      and `healthCheck()` call sites — T018-equivalent wiring, mirroring #332's own T018)

**Checkpoint**: User Stories 1 AND 2 both work — every `fetch`-based provider read path named in
scope is guarded.

---

## Phase 5: User Story 3 - A validated connection keeps working exactly as it does today (Priority: P2)

**Goal**: Prove the regression guarantee — nothing that worked before this feature stops working.

**Independent Test**: Run the full existing (pre-feature) `libs/signals` and `libs/integrations`
test suites plus `integrations.integration-spec.ts` and confirm 100% of pre-existing assertions
still pass, per quickstart.md §5-§6.

### Tests for User Story 3

- [ ] T015 [P] [US3] Add a redirect-handling test per quickstart.md §4: a permitted address that
      redirects to a forbidden one is never connected to (either re-validated-and-refused, or the
      redirect is not followed — whichever `safeFetch` already does per research.md R4), exercised
      through BOTH the Datadog-plugin path (T008) and the mock-adapter path (T013)
- [ ] T016 [US3] Structural check (grep or a small static test) confirming
      `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` has zero references to
      `@landfall/net-policy`/`safeFetch` after this feature ships — AWS/CloudWatch is out of scope
      (FR-010, per quickstart.md §6)

### Implementation for User Story 3

- [ ] T017 [US3] Run the full pre-existing `libs/signals`/`libs/integrations` unit suites plus
      `apps/core-api/test/integration/integrations.integration-spec.ts` (Testcontainers) and any
      Datadog-plugin integration coverage; confirm every pre-existing assertion passes unmodified
      (SC-004) — fix or document any genuine regression found, do not silently adjust an existing
      test's expected value to make it pass

**Checkpoint**: All three user stories are independently functional; the regression guarantee is
proven, not assumed.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final regression proof per quickstart.md.

- [ ] T018 [P] Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` across the whole
      workspace — confirm zero regressions outside the files this feature touches
- [ ] T019 Walk through quickstart.md §1-§6 manually against a locally running stack (or confirm
      each step is covered by an automated test added above)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (unblocked even before #332 merges).
- **Foundational (Phase 2)**: Depends on Setup AND on story #332 having merged
  (`@landfall/net-policy` must exist). BLOCKS User Stories 1, 2, and 3.
- **User Story 1 (Phase 3)**: Depends on Foundational only. Independently testable/shippable.
- **User Story 2 (Phase 4)**: Depends on Foundational only — NOT on User Story 1's completion (T004
  and T005 are independent files; T013/T014 touch `libs/integrations` only, T008-T010 touch
  `libs/signals`/`apps/core-api/src/signals` only). Can run in parallel with Phase 3 if staffed
  separately.
- **User Story 3 (Phase 5)**: Depends on Phases 3 AND 4 both being complete — it is the combined
  regression proof over both call sites, so it cannot start before either exists.
- **Polish (Phase 6)**: Depends on Phase 5.

### Within Each User Story

- Tests before implementation (T006 before T008-T010; T011 before T013-T014).
- Story complete and independently checkpointed before moving to the next.

### Parallel Opportunities

- T003/T004/T005 (Foundational) are independent files and can run in parallel once #332 merges.
- T006 (US1 tests) can run in parallel with T011 (US2 tests) — different files.
- US1 (Phase 3) and US2 (Phase 4) can be staffed in parallel once Phase 2 is done — they touch
  entirely disjoint files (`libs/signals`/`apps/core-api/src/signals` vs. `libs/integrations`).
- T015 (US3) exercises both paths but is itself one task since it is the combined proof; T016 is
  independent (a different file/check) and can run in parallel with T015.

---

## Parallel Example: Foundational Phase

```bash
# Once #332 has merged and T002 confirms the import surface, launch together:
Task: "Add allowInsecureHttp to VerifyContext in libs/integrations/src/types.ts"
Task: "Add buildGuardedFetch helper in libs/integrations/src/guarded-fetch.ts"
Task: "Add the guarded HttpLibrary adapter in libs/signals/src/plugins/datadog/guarded-http-api.ts"
```

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (can start immediately, before #332 merges).
2. Complete Phase 2: Foundational (CRITICAL — blocked on #332; blocks both P1 stories).
3. Complete Phase 3: User Story 1 (Datadog reads are safe).
4. **STOP and VALIDATE**: quickstart.md §1-§2 pass.
5. This alone closes the read path serving real customer telemetry — worth shipping even before
   User Story 2 lands, though User Story 2 should follow immediately given how small it is.

### Incremental Delivery

1. Setup + Foundational → both guarded-fetch adapters exist, tested, nothing wired yet.
2. Add User Story 1 → Datadog reads closed → validate → ship.
3. Add User Story 2 → mock-adapter probe closed too → validate → ship.
4. Add User Story 3 → full regression proof + redirect/AWS-exclusion checks → validate → ship.
5. Polish → full-suite regression + manual quickstart walkthrough.

## Notes

- [P] tasks touch different files with no dependency on an incomplete task.
- Every refusal path is tested at both the unit level (fast, no containers, injected fake
  transport) and, where a real per-tenant construction path exists, at the integration level —
  matching this repo's existing dual-coverage pattern for `apps/core-api/src/integrations` and
  `apps/core-api/src/signals`.
- T002's signature check is the literal enforcement of research.md R1's "same signature whether
  imported from `@landfall/tenant-idp` today or `@landfall/net-policy` after #332 merges" claim —
  if the signature drifted, this task fails loudly rather than downstream tasks silently assuming
  a mismatched shape.
- No task in this file adds a second address-classification implementation — every task either
  consumes `@landfall/net-policy` as-is or wires an existing adapter's own extension point
  (`HttpLibrary`, `VerifyContext.fetchImpl`) to call into it.
