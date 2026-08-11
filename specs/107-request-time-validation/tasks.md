---

description: "Task list for: Re-validate provider URLs at the moment of the outbound request"
---

# Tasks: Re-validate provider URLs at the moment of the outbound request

**Input**: Design documents from `/specs/107-request-time-validation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/read-time-guard.md, quickstart.md

**Tests**: Included — Constitution Principle VII requires test-backed delivery, and every FR here
is precisely the kind of behavior ("refuses when X, connects when Y") a unit test proves cleanly
with no infrastructure.

**Organization**: Tasks are grouped by user story (US1 = re-validate at read time, US2 = presents
as unavailable not a crash, US3 = existing tests keep working) per spec.md's priorities.

**Dependency note**: this story depends on sibling story #332 (`specs/106-url-ssrf-boundary/`,
branch `106-url-ssrf-boundary`, spec-planned but not yet merged to `dev`) for `@landfall/net-policy`'s
public surface (`safeFetch`, `resolveAndValidate`, `SafeFetchError`, `FetchRefusalReason`). Tasks
that need the actual package are marked `[BLOCKED: #332]`; every other task is unblocked today.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

- [ ] T001 Re-read `@landfall/net-policy`'s public surface directly off branch
  `106-url-ssrf-boundary` (`specs/106-url-ssrf-boundary/contracts/net-policy-extraction.md` +
  the actual `libs/net-policy/src/index.ts` once that branch is available in the working tree) and
  confirm the exact exported names (`safeFetch`, `safeFetchJson`, `resolveAndValidate`,
  `SafeFetchError`, `DEFAULTS`, `SIZE_CAPS`, and the `SafeFetchOptions`/`SafeFetchResult`/
  `FetchRefusalReason` types) this story's own tasks below assume — re-check at implementation
  time since the branch may have moved since this plan was written.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared piece both in-scope read paths build on.

**⚠️ CRITICAL**: T002/T003 block every US1/US2 task below — the mock adapter's guard (US1) IS
this helper, and its refusal-becomes-unavailable behavior (US2) is proven by testing it directly.

- [ ] T002 [BLOCKED: #332] Create `guardedFetch` in `libs/integrations/src/guarded-fetch.ts` — a
  `typeof fetch`-shaped function (same signature `VerifyContext.fetchImpl` already declares,
  `libs/integrations/src/types.ts:38`) backed by `@landfall/net-policy`'s `safeFetch`. Converts a
  `SafeFetchResult` (`{status, headers, body, chain}`) into a minimal object satisfying the two
  properties `mock-adapter.ts:25` actually reads (`r.ok` derived from `status`, `r.status`) —
  do not attempt to implement the full `Response` interface, only what the one current caller
  needs, and document that scope limit in a comment so a future caller doesn't assume more than
  is implemented. On a policy refusal, `safeFetch` throws `SafeFetchError` — let it propagate
  (do not catch it here); research.md R2 established that both call sites already convert a
  thrown error into their own "source unavailable" outcome.
  **Acceptance criteria**: exported from `libs/integrations/src/guarded-fetch.ts`; the function's
  signature is assignable to `typeof fetch` so `ctx.fetchImpl ?? guardedFetch` type-checks with no
  cast at the call site (T007).
- [ ] T003 [P] [BLOCKED: #332] Unit tests for `guardedFetch` in
  `libs/integrations/test/guarded-fetch.spec.ts`, mirroring `libs/tenant-idp/test/safe-fetch.spec.ts`'s
  existing test-seam pattern (`classifyAddressOverride`/`classifyHostnameOverride` injection —
  reused via whatever `@landfall/net-policy` re-exports, per T001):
  - a request to a permitted address returns a response whose `ok`/`status` reflect the real HTTP
    response;
  - a request to a hostname/literal that fails pre-resolution classification throws
    `SafeFetchError` before any connection is attempted (assert via an injected `onConnect` spy
    that it is never called, matching `safe-fetch.spec.ts`'s own assertion style);
  - a request to a hostname that resolves to a MIX of permitted and forbidden addresses throws
    `SafeFetchError` outright (never the permitted subset);
  - a request that DNS-fails to resolve throws `SafeFetchError('dns_failure', ...)`;
  - a redirect toward a forbidden address is refused before the redirect is followed;
  - **SC-002, the literal "DNS answer changes between calls" scenario**: two sequential calls to
    `guardedFetch` for the SAME hostname, where an injected classifier override answers
    "permitted" on the first call and "forbidden" on the second (simulating the DNS record
    changing between save-time and read-time, not just two different addresses checked once
    each) — assert the first call succeeds and the second is refused, proving re-validation is
    genuinely per-call and not cached from the first pass.
  **Acceptance criteria**: all six cases pass; file imports only from `@landfall/net-policy` and
  `../src/guarded-fetch` — no `libs/tenant-idp` import (keeps the layering `net-policy-extraction.md`
  established).
- [ ] T004 [P] Export `guardedFetch` from `libs/integrations/src/index.ts` alongside the other
  named exports already there (`export * from './guarded-fetch';`, placed near `mock-adapter`'s
  own export line since it is that adapter's dependency).

**Checkpoint**: `guardedFetch` exists, is tested against every FR-006/FR-007/FR-010 case in
isolation, and is ready to wire into US1.

---

## Phase 3: User Story 1 - A stored provider URL is re-checked every time it is actually used (Priority: P1) 🎯 MVP

**Goal**: Both in-scope provider read paths connect through the address-policy guard on every
read, not only at save time.

**Independent Test**: Per quickstart.md steps 1–2 — configure a provider URL that resolves to a
permitted address, change its DNS answer to a forbidden one without touching the stored config,
trigger a read, and confirm it is refused before any connection.

### Implementation for User Story 1

- [ ] T005 [US1] Wire `guardedFetch` into `libs/integrations/src/mock-adapter.ts:24` — change
  `const f = ctx.fetchImpl ?? globalThis.fetch;` to `const f = ctx.fetchImpl ?? guardedFetch;`
  (importing `guardedFetch` from `./guarded-fetch`). No other line in this file changes — the
  `apiKey` bearer-token construction, the `if (!r.ok)` check, and the rest of `verify()` are
  untouched (FR-011/US3).
  **Acceptance criteria**: `git diff` on this file is exactly the import line + the one changed
  default; a test-supplied `ctx.fetchImpl` (per the existing `integrations.spec.ts` test at line
  ~50-51) still takes priority over `guardedFetch` and is never shadowed.
- [ ] T006 [BLOCKED: #332] [US1] Confirm `@datadog/datadog-api-client@^1.28.0`'s
  `client.Configuration` transport-override surface against the actual installed package (research.md
  R4's flagged unknown) — run `pnpm why @datadog/datadog-api-client` and inspect the package's own
  `.d.ts` for an overridable `httpApi`/`HttpLibrary`-shaped property on `Configuration`. Record the
  finding as a one-paragraph note appended to `research.md` R4 (confirmed shape, or confirmed
  absent) before T007 proceeds — this determines which of R4's two design options T007
  implements.
- [ ] T007 [US1] Guard `DatadogPlugin`'s outbound calls in
  `libs/signals/src/plugins/datadog/datadog.plugin.ts`, using whichever mechanism T006 confirmed:
  - **If `configuration.httpApi` is overridable**: implement a small `HttpLibrary`-conforming
    class (in this same file, or a new adjacent `datadog-http-guard.ts` if it grows beyond a few
    lines) that performs `resolveAndValidate` on the request URL and connects to the pinned,
    already-validated address for every actual SDK request; set it on the `Configuration` once,
    inside `DatadogPlugin`'s constructor, alongside `baseServer`.
  - **If it is not overridable** (T006's fallback path): call
    `resolveAndValidate(config.apiBase, {...})` once at the top of `DatadogPlugin`'s constructor
    AND once again at the top of every operation method (`queryMetrics`/`listLogs`) before
    delegating to `this.metricsApi`/`this.logsApi` — a per-`invoke()` pre-flight, letting a
    `SafeFetchError` propagate uncaught (research.md R2/T002's precedent) so
    `PluginRegistry.invoke()`'s existing `try/catch` converts it.
  In either case: no change to `DatadogPluginConfig`'s shape, no change to `operations()`'s
  declared descriptors, no change to how `TenantCredentialResolver.build()` constructs this plugin
  beyond whatever the chosen mechanism needs at construction time.
  **Acceptance criteria**: a `DatadogPlugin` built with an `apiBase` resolving to a forbidden
  address throws before any Datadog SDK network call is attempted, verified by T008.
- [ ] T008 [US1] New unit test file `apps/core-api/src/signals/datadog-read-guard.spec.ts`
  (mirrors the directory/naming convention of the existing `datadog-migration.spec.ts` in the same
  folder — this is where this codebase already tests Datadog-adjacent plugin behavior, since
  `libs/signals` itself has no test infrastructure today (`libs/signals/project.json`'s `test`
  target is a placeholder)):
  - constructing/invoking a `DatadogPlugin` whose `apiBase` names a forbidden address (loopback or
    RFC 1918 literal — no DNS stub needed for a literal) throws/rejects with a `SafeFetchError`
    (or, when routed through `PluginRegistry.invoke()`, returns
    `{ partial: true, error: <message> }`) BEFORE any real network call is attempted;
  - constructing/invoking a `DatadogPlugin` whose `apiBase` is a normal public address is
    unaffected — assert no new failure is introduced for the happy path (mock the SDK's HTTP layer
    or use the same fixture pattern `tenant-plugin-registry.spec.ts` already uses for a working
    connection);
  - **SC-002**: two sequential `invoke()` calls against a `DatadogPlugin` built from the same
    `apiBase`, where the injected classifier/resolution answers "permitted" for the first call and
    "forbidden" for the second — assert the first succeeds (or reaches the mocked SDK layer) and
    the second is refused, mirroring T003's equivalent case for the mock-adapter path.
  **Acceptance criteria**: all three cases pass; file imports `DatadogPlugin` from `@landfall/signals`,
  matching every sibling spec file in this directory.

**Checkpoint**: Both in-scope read paths re-validate on every read, connecting only to the address
just checked (FR-001, FR-002, FR-003, FR-004, FR-010, FR-012 all provable at this point).

---

## Phase 4: User Story 2 - A refusal reads as "this source is unavailable," not as a crash (Priority: P1)

**Goal**: Prove — not just assume — that the existing catch-and-degrade layers at both call sites
actually absorb the new guard's throw, per research.md R2.

**Independent Test**: Per quickstart.md steps 1–2 — trigger a read against a source whose stored
URL currently resolves to a forbidden address through the REAL call site (`PluginRegistry.invoke()`
/ `IntegrationRegistry.runHealthCheck()`), not the guard function in isolation, and confirm the
caller receives the existing "unavailable" shape, never an unhandled rejection.

### Implementation for User Story 2

- [ ] T009 [US2] Add a case to `libs/integrations/test/integrations.spec.ts`'s existing
  `runHealthCheck` describe block: a `mock` integration configured with a `baseUrl` naming a
  forbidden address (no `ctx.fetchImpl` override supplied, so `guardedFetch` is genuinely
  exercised) — assert `runHealthCheck(...)` resolves (never rejects/throws out of the test) to
  `{ ok:false, status:'failed', detail: <address-policy reason present> }`, exactly the same
  shape the file's existing "failing verify" case (line ~50) already asserts for an HTTP 401.
  **Acceptance criteria**: this is an ADDITION to the existing file, not a new file — the existing
  five `it()` blocks in `integrations.spec.ts` are otherwise byte-identical (proves US3/FR-011 for
  this file specifically, ahead of Phase 5's broader check).
- [ ] T010 [US2] Add a case to `apps/core-api/src/signals/datadog-read-guard.spec.ts` (T008):
  invoking a `DatadogPlugin`'s guarded operation through `PluginRegistry.invoke('datadog', ...)`
  (not the plugin directly) for a forbidden `apiBase` resolves to
  `{ partial:true, error: <address-policy reason present>, raw: undefined }` — proving
  `PluginRegistry.invoke()`'s existing `try/catch` (`libs/signals/src/registry/registry.ts:79-101`)
  is the actual mechanism in force, not merely assumed.
  **Acceptance criteria**: the returned `error` string contains an address-policy-shaped reason
  (e.g. references the refused hostname or an `IpRefusalReason`), never a raw
  `ECONNREFUSED`/`ENOTFOUND` Node error message and never a stack trace string.

**Checkpoint**: FR-008/FR-009/SC-004 are proven against the real call sites, not asserted from the
guard's own unit tests alone.

---

## Phase 5: User Story 3 - Existing adapter tests keep working unmodified (Priority: P2)

**Goal**: Confirm, as a structural regression gate, that no pre-existing test file for either
in-scope adapter needed to change.

**Independent Test**: Run the full existing suites for `libs/integrations` and any signals-adjacent
suite in `apps/core-api/src/signals/` and diff them against this branch's base.

### Implementation for User Story 3

- [ ] T011 [US3] Run `git diff origin/dev -- libs/integrations/test/` (excluding the new
  `guarded-fetch.spec.ts` from T003) and confirm every pre-existing test file in that directory
  (`integrations.spec.ts`, `datadog-adapter.spec.ts`, and every other adapter's `.spec.ts`) has
  ZERO lines changed outside the one addition from T009 — record the result in this task's PR
  description rather than silently assuming it.
- [ ] T012 [US3] Run `git diff origin/dev -- apps/core-api/src/signals/` (excluding the new
  `datadog-read-guard.spec.ts` from T008) and confirm every pre-existing spec file in that
  directory (`tenant-isolation.spec.ts`, `tenant-plugin-registry.spec.ts`, `datadog-migration.spec.ts`,
  `signals.service.spec.ts` if present) has ZERO lines changed — same discipline as T011, covering
  the other half of this feature's blast radius.
- [ ] T013 [US3] Regression check: `git diff origin/dev -- libs/integrations/src/aws-adapter.ts
  libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` MUST be empty — the hard structural
  proof of FR-005/research.md R6 (this story never touches the AWS/CloudWatch path, sibling story
  #334's separate scope).

**Checkpoint**: SC-005 and FR-005/FR-011 are proven by an actual `git diff`, not by description.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T014 [P] Update `research.md` R4 in place with T006's finding (confirmed shape or confirmed
  absent) so the record reflects what implementation actually verified, not only what planning
  assumed. If T006 found the fallback path was needed (no overridable transport seam), also
  update `spec.md` FR-003's residual note to state plainly which provider path fell back and what
  the accepted narrower guarantee is — closing the loop FR-003's own wording (as amended during
  `/speckit-analyze`) requires, rather than leaving the spec's conditional language unresolved.
- [ ] T015 Run `pnpm nx run integrations:test` and the relevant `apps/core-api` unit test target
  (whichever Nx target covers `apps/core-api/src/signals/`) and confirm both are green with the
  new tests included.
- [ ] T016 Run quickstart.md's five verification steps end-to-end as written and confirm each
  produces the outcome documented there.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — T001 can run immediately (it is a read-only check).
- **Foundational (Phase 2)**: T002/T003/T004 depend on T001 confirming `@landfall/net-policy`'s
  surface, and on sibling story #332 actually being available to import from — BLOCKS Phase 3/4.
- **User Story 1 (Phase 3)**: Depends on Phase 2. T005 (mock adapter) and T006/T007/T008 (Datadog
  plugin) are independent of each other and can proceed in parallel once Phase 2 completes.
- **User Story 2 (Phase 4)**: Depends on Phase 3 (both call sites' guards must exist to prove they
  degrade gracefully in practice, not merely in the isolated guard tests from Phase 2).
- **User Story 3 (Phase 5)**: Depends on Phases 3–4 being complete (there is a real diff to check).
- **Polish (Phase 6)**: Depends on all of the above.

### Parallel Opportunities

- T003 (Foundational tests) can be written in parallel with T002 (Foundational implementation) —
  write the test first per this repo's usual TDD framing, but they are listed as [P] since they
  touch different files.
- Within Phase 3: T005 (mock adapter) and the T006→T007→T008 chain (Datadog plugin) touch
  entirely different files and can proceed in parallel.
- T011/T012/T013 (Phase 5) are independent `git diff` checks over disjoint path sets and can run
  in parallel.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (T001) and Phase 2 (T002-T004) — the shared `guardedFetch` helper, proven in
   isolation.
2. Complete Phase 3 (T005-T008) — both read paths wired and proven to refuse a forbidden address.
3. **STOP and VALIDATE**: quickstart.md steps 1–2 pass. This alone closes the majority of the risk
   this story exists to close (a stale-DNS stored URL reaching a forbidden address).

### Incremental Delivery

1. Foundational → guard exists and is unit-tested.
2. + User Story 1 → both read paths are actually guarded (MVP).
3. + User Story 2 → proven, not assumed, that a refusal degrades gracefully at the real call
   sites.
4. + User Story 3 → proven, not assumed, that nothing pre-existing broke.
5. Polish → the one flagged unknown (R4) is resolved and recorded either way.
