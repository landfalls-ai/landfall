# Tasks: Guard fetch-based provider reads at request time

**Input**: Design documents from `/specs/107-url-read-time-validate/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/guarded-read-fetch.md, quickstart.md

**Tests**: Included — the spec's acceptance criteria and success criteria (SC-001..SC-005) are only
verifiable with test coverage, matching this repo's existing test-backed-delivery convention.

**Organization**: Tasks are grouped by user story (spec.md) so each can be implemented and verified
independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

---

## Phase 1: Setup

**Purpose**: Resolve the one sequencing question (research.md R1) before any code is written.

- [ ] T001 Determine, on the implementation branch at the time work starts, whether story #332's
  extraction (`specs/106-url-ssrf-boundary/`, task T004: `libs/tenant-idp/src/safe-fetch.ts` →
  `libs/net-policy/src/safe-fetch.ts`) has merged to `dev`. Record the resolved import path
  (`@landfall/net-policy` if merged, else `@landfall/tenant-idp`) to use in T002 and T007 — this is a
  one-line decision, not a code change (research.md R1).

**Checkpoint**: Import path known — user story work can begin.

---

## Phase 2: User Story 1 - A Datadog telemetry read is guarded at the moment it happens (Priority: P1) 🎯

**Goal**: Every real Datadog HTTP request (`queryMetrics`/`listLogs`) is validated against the shared
address policy at the moment it is made, not only trusted because the stored `apiBase` passed
`configure`-time validation.

**Independent Test**: Per quickstart.md §2 — make a stored `apiBase`'s hostname resolve to a
forbidden address at read time (without changing the stored value) and confirm the read is refused
before any connection opens.

- [ ] T002 [P] [US1] Create `SafeFetchHttpLibrary` in
  `libs/signals/src/plugins/datadog/safe-fetch-http-library.ts`, implementing
  `@datadog/datadog-api-client`'s `HttpLibrary` interface (`send(request: RequestContext):
  Promise<ResponseContext>`). Adapt the request (method/URL/headers/body) into a call to the shared
  guard's `safeFetch`/`resolveAndValidate` (import path from T001) and adapt the result back into a
  `ResponseContext`, mirroring the adapter shape already proven at
  `apps/core-api/src/tenant-idp/oidc-client.factory.ts:159-186` (`guardedFetch`). Per
  contracts/guarded-read-fetch.md §1.
- [ ] T003 [US1] Wire `SafeFetchHttpLibrary` into `DatadogPlugin`'s constructor in
  `libs/signals/src/plugins/datadog/datadog.plugin.ts` (currently lines 57-65): pass
  `httpApi: new SafeFetchHttpLibrary()` inside the existing `client.createConfiguration({...})` call,
  alongside the existing `authMethods`/`baseServer` options. Depends on T002.
- [ ] T004 [P] [US1] Unit tests in
  `libs/signals/src/plugins/datadog/safe-fetch-http-library.spec.ts`: a request to a permitted
  address passes through with response shape unchanged; a request to a forbidden address (loopback /
  RFC 1918 / link-local / CGNAT / multicast) is refused before any connection; an unparseable
  hostname or DNS-resolution failure is refused (not passed); a redirect response's target is
  re-validated before being followed, or is not followed. Per contracts/guarded-read-fetch.md §1
  behavior table and FR-004/FR-005/FR-009 (edge cases). Depends on T002.
- [ ] T005 [US1] Rebind-race test in `libs/signals/src/plugins/datadog/datadog.plugin.spec.ts`:
  using the shared guard's existing injectable-DNS-lookup test seam (research.md R4), make a single
  stored `apiBase` hostname resolve to a permitted address on the first read and a forbidden address
  on the second read, with the stored value unchanged between the two calls. Assert the second read
  is refused with zero connections attempted (SC-002). Depends on T003.
- [ ] T006 [US1] Propagation test proving FR-007: a `SafeFetchError` thrown during a `queryMetrics`/
  `listLogs` call surfaces through the SAME "source unavailable" branch any other unreachable/
  misconfigured telemetry source already produces on the diagnosis-agent/live-metrics path (locate
  the existing branch — e.g. `apps/core-api/src/diagnosis/live-data.ts`/`.spec.ts` — and add a
  Datadog-refusal case to it; do not create a new branch). Depends on T003.

**Checkpoint**: US1 independently complete and testable — a rebound Datadog `apiBase` is refused at
read time, and the refusal surfaces as an ordinary unavailable-source outcome.

---

## Phase 3: User Story 2 - Existing adapter tests keep injecting a fake fetch (Priority: P1)

**Goal**: A guarded fetch becomes the production default for any adapter's `verify()` when no
`fetchImpl` is injected, without disturbing the existing `VerifyContext.fetchImpl` test-injection
seam.

**Independent Test**: Per quickstart.md §3 — run the existing `libs/integrations` test suite
unmodified; every test injecting its own `fetchImpl` still exercises that double, not the guarded
default.

- [ ] T007 [P] [US2] Create `libs/integrations/src/default-fetch.ts`, exporting a guarded-fetch-
  backed default fetch function built on the shared guard (import path from T001), per
  data-model.md's "Default-`fetchImpl` resolution" section and contracts/guarded-read-fetch.md §2.
  This function has the same call signature as `typeof fetch` so it can be assigned directly to
  `VerifyContext.fetchImpl`.
- [ ] T008 [US2] Wire the T007 default into the real (non-test) call site(s) in
  `apps/core-api/src/integrations/integrations.service.ts` that construct `VerifyContext` for a live
  `configure`/`health-check` invocation: supply the guarded default as `fetchImpl` whenever the
  service is not already overriding it. Do not change `VerifyContext`'s shape
  (`libs/integrations/src/types.ts`) — only what the real caller passes. Depends on T007.
- [ ] T009 [P] [US2] Regression-run the existing `libs/integrations` adapter test suite
  (`mock-adapter.spec.ts` or equivalent) unmodified and confirm every test that injects its own
  `fetchImpl` still passes exercising that injected double (FR-003/SC-003). Then add one new case:
  when no `fetchImpl` is supplied, `verify()` uses the guarded default and refuses a forbidden
  `baseUrl` (FR-002). Depends on T007.
- [ ] T010 [US2] Integration test in `apps/core-api/test/integration/integrations.integration-spec.ts`:
  a live (non-test-injected) `health-check`/`configure` call against a forbidden mock-adapter
  `baseUrl` is refused via the wired-in guarded default, with every pre-existing case in that spec
  file passing unmodified. Depends on T008.

**Checkpoint**: US2 independently complete and testable — production `verify()` calls are guarded by
default; test-injected `fetchImpl` still takes priority.

---

## Phase 4: User Story 3 - A rebound AWS-adjacent surface is explicitly out of scope here (Priority: P3)

**Goal**: Make the AWS/CloudWatch exclusion (story #334's territory) a checked fact, not just a
sentence in the spec.

**Independent Test**: Per quickstart.md §4 — a diff/structural check confirms no AWS/CloudWatch
construction file changed as part of this story.

- [ ] T011 [P] [US3] Add a structural test (mirroring this repo's existing pattern, e.g.
  `no-monorepo-coupling.test.mjs`) asserting this feature's changes touch no line in
  `libs/integrations/src/aws-adapter.ts` or `libs/signals/src/plugins/cloudwatch/` — FR-009. Place
  under whichever structural-test location the repo already uses for this kind of scope-boundary
  check (grep for `no-monorepo-coupling` to find the existing convention and its runner).

**Checkpoint**: US3 independently complete and testable — the scope boundary is enforced, not just
documented.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final consistency pass across the whole story.

- [ ] T012 [P] Update any module-level doc comments that describe the pre-guard behavior (e.g.
  `libs/integrations/src/mock-adapter.ts`'s header comment, `libs/signals/src/plugins/datadog/
  datadog.plugin.ts`'s header comment) to note the new guarded-by-default read path, keeping
  in-file documentation accurate per this repo's existing convention of dated, rationale-bearing
  header comments.
- [ ] T013 Run `pnpm nx test signals`, `pnpm nx test integrations`, and the affected Testcontainers
  integration spec (`apps/core-api/test/integration/integrations.integration-spec.ts`); confirm
  SC-001 through SC-005 all hold and no pre-existing test in either suite regresses.
- [ ] T014 Reconcile `specs/107-url-read-time-validate/quickstart.md` with whatever concrete
  DNS-stub/fake-resolver mechanism T005/T009 actually used, so the manual smoke test stays accurate
  for the next person who runs it.

---

## Dependencies & Execution Order

- **Setup (T001)**: No dependencies — must run first (informs the import path used by T002 and T007).
- **User Story 1 (T002-T006)**: T002 blocks T003, T004; T003 blocks T005, T006. Independent of US2/US3.
- **User Story 2 (T007-T010)**: T007 blocks T008, T009; T008 blocks T010. Independent of US1/US3.
- **User Story 3 (T011)**: Independent of everything except T001.
- **Polish (T012-T014)**: After all of US1/US2/US3 complete.

```
T001 ─┬─> T002 ─┬─> T003 ─┬─> T005
      │         └─> T004  └─> T006
      ├─> T007 ─┬─> T008 ──> T010
      │         └─> T009
      └─> T011
                                    (all) ──> T012, T013, T014
```

## Parallel Execution Examples

Once T001 is done, US1 and US2 can proceed fully in parallel (disjoint files):

```
Track A (US1): T002 → T003 → {T004, T005, T006}
Track B (US2): T007 → T008 → T010   (T009 parallel with T008)
Track C (US3): T011                  (parallel with everything)
```

## Implementation Strategy

**MVP scope**: User Story 1 alone (T002-T006) already delivers the highest-priority risk reduction
named in the epic — Datadog is the one provider with a genuinely live, recurring read path today.
User Story 2 (T007-T010) is equally P1 but independent, and should ship in the same PR rather than
be deferred, since it is what makes the "any future adapter inherits the guard" property (FR-002)
true rather than aspirational. User Story 3 (T011) is a one-task scope-boundary check that can land
alongside either.
