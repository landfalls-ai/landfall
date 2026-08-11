---

description: "Task list for Enforce `type: 'url'` Config Fields at the Boundary"
---

# Tasks: Enforce `type: 'url'` Config Fields at the Boundary

**Input**: Design documents from `/specs/107-url-boundary-enforce/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/url-guard.md, quickstart.md

**Tests**: Included — this is a security-boundary story (Constitution Principle II, VII), and every sibling story under epic #331 as well as this repo's established convention includes test coverage as explicit tasks.

**Organization**: Tasks are grouped by user story (US1/US2/US3 from spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)
- Every task includes an exact file path

## Path Conventions

Backend-only, inside the existing NestJS monorepo: `libs/net-policy/` (new), `libs/tenant-idp/`, `libs/integrations/`, `libs/config/`, `apps/core-api/src/integrations/`, `apps/core-api/test/integration/`. No `apps/web` paths — this story has no frontend acceptance criterion.

---

## Phase 1: Setup

**Purpose**: Scaffold the new shared library this feature depends on.

- [ ] T001 Scaffold `libs/net-policy` (`project.json`, `tsconfig.json`, `tsconfig.lib.json`, `package.json` as `@landfall/net-policy`, `src/index.ts`), mirroring the minimal shape of `libs/entitlements` (`project.json`'s `lint`/`typecheck`/`test` targets, `package.json`'s `main`/`types: src/index.ts`). No dependencies added — the library is pure TypeScript + Node built-ins only.

**Checkpoint**: `libs/net-policy` exists as an empty, buildable, lintable, typecheckable library.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Extract the shared address-classification policy and add the dev/CI exemption config surface. **Every user story below depends on this phase.**

⚠️ **CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Move `libs/tenant-idp/src/ip-policy.ts` to `libs/net-policy/src/ip-policy.ts` **verbatim** (no logic change — `classifyIpv4`, `classifyIpv6`, `classifyAddress`, `classifyHostname`, `parseIpv4`, `parseIpv6`, all `IpRefusalReason`/`IpVerdict` types). Delete the original file's content and leave `libs/tenant-idp/src/ip-policy.ts` re-exporting from `@landfall/net-policy` ONLY if any file still imports the old path directly after T003b — otherwise delete the file outright once no import remains (research.md R1/R7).
- [ ] T003 [P] Move `resolveAndValidate` and its supporting types (`SafeFetchError`, `FetchRefusalReason`, `SafeFetchOptions`'s address-resolution-relevant fields: `allowInsecureHttp`, `classifyAddressOverride`, `classifyHostnameOverride`) out of `libs/tenant-idp/src/safe-fetch.ts` into a new `libs/net-policy/src/resolve.ts`, importing `classifyAddress`/`classifyHostname` from the sibling `./ip-policy` (same library — no cross-library import needed for this internal call). `safeFetch()` itself (the full-fetch wrapper: redirect following, size caps, content-type checks, `onConnect` telemetry) stays in `libs/tenant-idp/src/safe-fetch.ts` and now imports `resolveAndValidate` from `@landfall/net-policy` instead of defining it locally.
- [ ] T004 [P] `libs/net-policy/src/index.ts` — barrel-export `classifyAddress`, `classifyHostname`, `parseIpv4`, `parseIpv6`, `IpRefusalReason`, `IpVerdict`, `resolveAndValidate`, `SafeFetchError`, `FetchRefusalReason` from `./ip-policy` and `./resolve`.
- [ ] T005 Update every remaining import in `libs/tenant-idp/src/` (`oidc-client.factory.ts`, `tenant-idp.service.ts`, `discovery.ts`, and any test file) that referenced `./ip-policy` or the moved `safe-fetch.ts` exports to import from `@landfall/net-policy` instead, where applicable. Update `libs/tenant-idp`'s own `package.json`/`project.json` to declare a dependency on `@landfall/net-policy` if the monorepo's Nx project-graph convention requires an explicit declared dependency (check `libs/*/project.json` `implicitDependencies` or TS path-mapping in `tsconfig.base.json` for the existing pattern other cross-lib imports use, and follow it).
- [ ] T006 [P] Regression gate: run `libs/tenant-idp`'s existing unit test suite (`ip-policy.spec.ts`/`safe-fetch.spec.ts` or equivalently-named existing test files, wherever they live under `libs/tenant-idp/src/` or `libs/tenant-idp/test/`) **unmodified** and confirm 100% pass — proves T002–T005 changed no behavior (research.md R7, SC-005's "exactly one implementation" prerequisite).
- [ ] T007 [P] Add `AppConfigService.integrationUrlPolicy` getter to `libs/config/src/app-config.service.ts`, reading a new env var `INTEGRATIONS_ALLOW_INSECURE_URL` (`=== 'true'`) and clamping `allowInsecureHttp` to `false` whenever `this.nodeEnv === 'production'` — copy the exact clamp mechanics and doc-comment style of the existing `tenantIdp` getter (same file, "clamped to `false` in production, here, not at the call site" rationale) verbatim in spirit, citing this feature instead of 043.
- [ ] T008 [P] Unit test for `AppConfigService.integrationUrlPolicy` in `libs/config/src/app-config.service.spec.ts` (or wherever `tenantIdp.allowInsecureHttp`'s existing test lives, extended) — asserts: env var `'true'` + non-production → `true`; env var `'true'` + `NODE_ENV=production` → `false`; env var unset/anything-else → `false` regardless of `NODE_ENV`.

**Checkpoint**: `libs/net-policy` holds the one true address-policy implementation; `libs/tenant-idp` behaves identically through it; `AppConfigService.integrationUrlPolicy` exists and is tested. User story implementation can now begin.

---

## Phase 3: User Story 1 - A malicious or mistaken admin-supplied URL is refused before anything happens (Priority: P1) 🎯 MVP

**Goal**: `configure` and `health-check` refuse any `type:'url'` field naming a forbidden address (literal or by DNS resolution) or a non-`https` URL under production, before anything is persisted or dialled, with a response distinguishable from a provider/credential failure.

**Independent Test**: Submit a `configure` request for AWS with `endpoint: "http://169.254.169.254/"` and confirm HTTP 400 with `{error:'url_not_permitted', field:'endpoint', reason:'link-local'}`, nothing persisted, no outbound request. Repeat against `health-check`.

### Tests for User Story 1 ⚠️ (write first, confirm they fail before implementation)

- [ ] T009 [P] [US1] Unit test `libs/integrations/src/url-guard.spec.ts` for `assertUrlFieldsAllowed(schema, values, opts)`: every `IpRefusalReason` value (loopback/private/carrier-grade-nat/link-local/unique-local/multicast/reserved/unspecified/unparseable) via a literal address, the same set via a stubbed/injected resolver returning a forbidden address for a hostname, `scheme_not_https` for a non-`https` URL when `allowInsecureHttp: false`, `invalid_url` for an unparseable string, a pass-through (no throw) when `allowInsecureHttp: true` and the URL is `http://` on loopback, and a pass-through when the field is empty/omitted or the schema has zero `type:'url'` fields.
- [ ] T010 [P] [US1] Unit test extending `apps/core-api/src/integrations/integrations.service.spec.ts`: `configure()` calls the guard after `validateConfig` succeeds and before the `SINGLE_CONNECTION_PROVIDERS` cap check / `VERIFY_BEFORE_SAVE` provider call / `store.save()`; a guard refusal throws `BadRequestException` with the structured `{error:'url_not_permitted', field, reason}` body and `store.save()` is never called (assert via the mocked store's call count).
- [ ] T011 [P] [US1] Unit test extending the same spec file: `healthCheck()` calls the guard against `effective` (both the raw-`config` case and the stored-connection-fallback case) before `this.registry.runHealthCheck(...)`; a guard refusal means `runHealthCheck` is never called (assert via the mocked registry's call count) and `store.recordHealth` is never called either.
- [ ] T012 [P] [US1] New Testcontainers integration spec `apps/core-api/test/integration/url-boundary-enforce.integration-spec.ts` — Scenario A: `POST :id/configure` for each of AWS/Datadog/mock with their guarded field set to a forbidden literal address → 400, structured body, nothing persisted (verified via a follow-up `GET` or direct store read).
- [ ] T013 [US1] Same spec file — Scenario B: the guarded field set to a hostname that resolves (via an injected/stubbed DNS layer or a hostname known to resolve to a forbidden range in the test environment) to a forbidden address → identical refusal.
- [ ] T014 [US1] Same spec file — Scenario C: `POST :id/health-check` with the same forbidden values, both with no prior saved connection and with a prior saved connection and empty request `config` (the stored-fallback path) → identical refusal in both cases, before any provider call is made.
- [ ] T015 [US1] Same spec file — Scenario D: a non-`https` URL submitted with the process running under a production-like `NODE_ENV=production` → refused with `reason:'scheme_not_https'`, even when `INTEGRATIONS_ALLOW_INSECURE_URL=true` is also set (proves the clamp from T007 is unconditional, FR-008).
- [ ] T016 [US1] Same spec file — Scenario E: a refused-URL response (`{error:'url_not_permitted', ...}`) versus a genuine provider-credential-failure response (a permitted URL, deliberately-wrong credentials against a real or stubbed provider) — assert the two response bodies are structurally distinct (one is the new object shape, one is the existing plain-string `message`), covering FR-006/SC-004.
- [ ] T016a [US1] Regression lock for FR-010: capture the exact existing `message` strings `validateConfig`'s missing-required-field path and `VERIFY_BEFORE_SAVE`'s provider-refused path produce today (before this feature's other changes touch `configure()`/`healthCheck()`), and assert byte-identical strings after — proving this feature adds a NEW failure mode without altering the detail/informativeness of the two that already existed. Add as a pinned-literal assertion in `integrations.service.spec.ts` alongside T010/T011, not a new file.

### Implementation for User Story 1

- [ ] T017 [US1] Implement `assertUrlFieldsAllowed(schema: IntegrationConfigSchema, values: IntegrationConfigValues, opts: {allowInsecureHttp: boolean}): Promise<void>` in `libs/integrations/src/url-guard.ts` — derives guarded fields via `schema.fields.filter(f => f.type === 'url')`, skips empty/omitted values, calls `resolveAndValidate` (from `@landfall/net-policy`) per present value, and on any refusal throws `new BadRequestException({error: 'url_not_permitted', field: f.key, reason: <mapped reason>})` — mapping `SafeFetchError.reason`/`SafeFetchError.addressReason` onto the `data-model.md`-defined `reason` union (contracts/url-guard.md).
- [ ] T018 [US1] Wire `assertUrlFieldsAllowed` into `IntegrationsService.configure()` (`apps/core-api/src/integrations/integrations.service.ts`) immediately after the existing `validateConfig` check and before the `SINGLE_CONNECTION_PROVIDERS` cap check.
- [ ] T019 [US1] Wire `assertUrlFieldsAllowed` into `IntegrationsService.healthCheck()` (same file) immediately after `effective` is computed (after the stored-config fallback merge) and before `this.registry.runHealthCheck(id, effective, ...)`.
- [ ] T020 [US1] Inject `AppConfigService` into `IntegrationsService`'s constructor if not already present, and pass `this.config.integrationUrlPolicy.allowInsecureHttp` as `opts.allowInsecureHttp` at both T018/T019 call sites.
- [ ] T021 [US1] Document the new `INTEGRATIONS_ALLOW_INSECURE_URL` env var alongside the existing `TENANT_IDP_ALLOW_INSECURE` in whichever local-dev-only-flags list already documents that variable (`README.md`, `.env.example`, or `deploy/aws/README.md`'s "never set in any deployed environment" note — locate the existing `TENANT_IDP_ALLOW_INSECURE` mention and add this variable beside it with the same "local/CI only" framing).

**Checkpoint**: User Story 1 is fully functional and independently testable — the security property the whole feature exists for is complete and verified.

---

## Phase 4: User Story 2 - A future provider integration inherits the guard automatically (Priority: P2)

**Goal**: A newly registered adapter's `type:'url'` field is guarded with zero additional code, proven structurally rather than by inspection.

**Independent Test**: Register a test-only adapter with a `type:'url'` field inside a test (only), submit a forbidden value through it via `configure`/`health-check`, confirm refusal with no production code touched beyond T017–T020.

### Tests for User Story 2

- [ ] T022 [P] [US2] Structural test `libs/integrations/src/url-guard-coverage.spec.ts` (or extend `libs/integrations/src/registry.spec.ts` if a more natural home exists there) — constructs the real, production-composed `IntegrationRegistry` (the same construction the app's DI module uses, extracted if necessary into a reusable factory per this repo's established `createIntegrationRegistry()` precedent from story #276's `telemetry-readable.spec.ts`), enumerates every adapter's `configSchema.fields.filter(f => f.type === 'url')`, and asserts each one is guarded (via a call through `IntegrationsService.configure()`/`assertUrlFieldsAllowed` directly) rather than checking against a hardcoded list of the three known fields today.
- [ ] T023 [US2] In the same test file, register a test-only adapter (constructed inline in the test, never added to the production registry) whose `configSchema` includes a `type:'url'` field, run it through the same coverage sweep as T022, and confirm a forbidden value on that field is refused — proving SC-002's "zero additional wiring" claim by demonstration, not assertion.

### Implementation for User Story 2

- [ ] T024 [US2] If T022 finds `IntegrationRegistry`'s construction is not already exposed as a reusable, DI-independent factory function (check for an existing `createIntegrationRegistry()` per story #276's own already-shipped precedent — if it exists, reuse it directly and this task is a no-op confirmed by a code comment; if it does not, extract one from wherever the registry is currently constructed for production DI, mirroring #276's approach exactly).

**Checkpoint**: User Stories 1 and 2 both work; a future adapter's `type:'url'` field is provably covered with no additional wiring.

---

## Phase 5: User Story 3 - Local development and CI keep working against LocalStack and mock hosts (Priority: P1)

**Goal**: Every existing local/CI flow that configures AWS against LocalStack or Datadog against a mock host continues to work unmodified; the production clamp cannot be bypassed by request content.

**Independent Test**: Run the full existing integration suite unmodified and confirm 100% pass; separately confirm a request cannot itself force the dev exemption on in a production-configured instance.

### Tests for User Story 3

- [ ] T025 [P] [US3] Regression gate: run the complete existing `apps/core-api/test/integration/` suite that exercises AWS against LocalStack and Datadog against a mock host (at minimum `integration-config-durability.integration-spec.ts`, `cloudfront-5xx.integration-spec.ts`, `dashboard-live-demo.integration-spec.ts`, `signals.integration-spec.ts`, `signals-multi-connection.integration-spec.ts`, `dashboard-photo-data.integration-spec.ts`, `timeline-watcher.integration-spec.ts`, `artifacts.integration-spec.ts`, `voice-recording.integration-spec.ts`, `cloudfront-5xx-eval.integration-spec.ts` — every spec found via `grep -rl "localstack.endpoint" apps/core-api/test/integration/`) — confirm **zero assertions changed, 100% still pass** (SC-003). Any spec that calls `IntegrationsService.configure()`/`.healthCheck()` directly with a LocalStack endpoint must run under the dev/CI exemption (non-production `NODE_ENV`, matching how these tests already run today) with no test-file edits.
- [ ] T026 [US3] Unit/integration test proving `assertUrlFieldsAllowed`'s `allowInsecureHttp` option comes ONLY from `AppConfigService.integrationUrlPolicy` (server-side config) and is never read from, or influenced by, any field in the request body — i.e., a request cannot itself claim "allow insecure" to bypass the guard (FR-008's "regardless of what any individual request claims").

### Implementation for User Story 3

- [ ] T027 [US3] If T025 surfaces any spec that does NOT already run with a non-production `NODE_ENV` (unlikely, since that is CI's default, but verify rather than assume), confirm the test harness's default `NODE_ENV` for `apps/core-api/test/integration/` and adjust nothing in application code — only document the finding in this task's own commit message if a genuine gap is found (expected outcome: no code change needed, this task closes as a verification).

**Checkpoint**: All three user stories independently functional; the feature is complete and every existing workflow this feature could have broken is proven unbroken.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final structural guarantees and full-suite verification.

- [ ] T028 [P] Structural test (new or extended, e.g. `libs/net-policy/src/no-duplicate-policy.spec.ts` or a repo-root structural test alongside the existing `no-monorepo-coupling.test.mjs`/`no-env-credentials.spec.ts` precedent) asserting exactly one address-classification implementation exists in the tree — e.g., grep/AST-scan `apps/` + `libs/` for a second definition of address-range classification logic (a second `classifyIpv4`-shaped function, a second RFC-1918-range literal table) outside `libs/net-policy` (SC-005).
- [ ] T029 [P] Sweep `libs/tenant-idp/src/*.ts` doc comments and any `specs/043-*/`-adjacent documentation that names `ip-policy.ts`/`safe-fetch.ts`'s file location for the moved code, updating references to point at `@landfall/net-policy` where the comment is asserting a fact about current code location (do not edit historical spec artifacts under `specs/043-tenant-idp-federation/` — those are point-in-time records per CLAUDE.md's stated policy).
- [ ] T030 Run the full existing unit + integration regression suite (`pnpm test` and `pnpm nx run-many -t test:integration`) and confirm zero unrelated assertion changes beyond what T006/T025 already targeted.
- [ ] T031 Walk `quickstart.md`'s manual verification steps 1–8 against a local `core-api` instance (or record precisely why a step could not be run in this environment) as the final human-legible proof this feature works end-to-end.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001). **BLOCKS all user stories** — the shared policy library and config getter must exist before any guard logic can be written or tested.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational AND on US1's `assertUrlFieldsAllowed`/wiring existing (T017–T020) — its structural coverage test drives requests through the real guard, so it cannot be written first.
- **User Story 3 (Phase 5)**: Depends on Foundational AND on US1's implementation existing (the regression suite must run WITH the new guard in place to prove it doesn't break anything) — cannot be meaningfully executed before US1's implementation tasks land.
- **Polish (Phase 6)**: Depends on US1, US2, and US3 all being complete.

### Within Each User Story

- Tests (T009–T016 for US1, T022–T023 for US2, T025–T026 for US3) are written first and confirmed to fail before their corresponding implementation tasks.
- US1's implementation order: guard function (T017) → service wiring (T018–T020) → docs (T021).

### Parallel Opportunities

- T002–T004 (the three-way file move + barrel export) can proceed together once T001 completes, though T002/T003 touch adjacent logic in the same conceptual unit — treat as sequential if the same implementer does both, parallel if split across two.
- T007/T008 (config getter + its test) are independent of T002–T006 and can run in parallel with the extraction work.
- All of US1's test tasks (T009–T016) are parallel with each other (different files/scenarios) and should all be written before T017–T021.
- T022/T023 (US2) and T025/T026 (US3) are each internally parallel-eligible with the other story's tasks once US1 is done, since they touch disjoint files.

---

## Parallel Example: Foundational Phase

```bash
# Launch after T001 (setup) completes:
Task: "Move ip-policy.ts to libs/net-policy/src/ip-policy.ts verbatim"
Task: "Add AppConfigService.integrationUrlPolicy getter in libs/config/src/app-config.service.ts"
```

## Parallel Example: User Story 1 tests

```bash
# Launch together, before any US1 implementation task:
Task: "Unit test assertUrlFieldsAllowed in libs/integrations/src/url-guard.spec.ts"
Task: "Unit test configure() guard ordering in integrations.service.spec.ts"
Task: "Unit test healthCheck() guard ordering in integrations.service.spec.ts"
Task: "Integration test forbidden-literal refusal in url-boundary-enforce.integration-spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational) — the shared policy library and config getter.
2. Complete Phase 3 (User Story 1) — the refusal behavior itself, fully tested.
3. **STOP and VALIDATE**: run T009–T016; confirm every scenario in spec.md's User Story 1 acceptance scenarios holds.
4. This alone delivers the epic's stated majority of the risk reduction (epic #331: "Story 1 is independently shippable and is the majority of the risk reduction").

### Incremental Delivery

1. Setup + Foundational → shared policy extracted, config surface ready.
2. User Story 1 → the security boundary itself, independently valuable and shippable.
3. User Story 2 → proves the boundary is durable against future adapters (no new risk, pure verification + a possible small refactor if T024 finds the registry isn't already factored for reuse).
4. User Story 3 → proves nothing broke; can run in parallel with User Story 2 once US1 lands, since both only read US1's finished implementation.
5. Polish → the structural "exactly one implementation" guarantee and full-suite sign-off.

### Parallel Team Strategy

With multiple implementers: one completes Setup + Foundational alone (it is a small, sequential extraction); once done, one implementer takes US1's guard+wiring while a second drafts US1's test suite in parallel (tests-first, so the test author does not block on the implementer); US2 and US3 can then be split across two implementers once US1 merges, since neither touches files the other needs.

---

## Notes

- [P] tasks touch different files with no dependency on an incomplete task.
- [US1]/[US2]/[US3] map directly to spec.md's three user stories.
- This feature has no data-model entities beyond in-memory shapes (data-model.md) — there are no "model" tasks in the traditional sense; T017 (the guard function) is the closest analog.
- No `apps/web` tasks — this story's acceptance criteria are entirely server-side per spec.md and plan.md's Structure Decision.
- Zero migration tasks — data-model.md confirms no schema change.
