# Tasks: Enforce the URL-field address policy at the integrations boundary

**Input**: Design documents from `/specs/106-url-ssrf-boundary/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — this is a security-boundary control (Constitution Principle II/VII), and every
merged feature in this repo ships with test-backed delivery; the adversarial `ip-policy`/`safe-fetch`
suites in particular are the exact regression gate SC-005 depends on staying green through the move.

**Organization**: Tasks are grouped by user story (spec.md's US1/US2/US3) after a Foundational phase
that both P1 stories depend on (the extracted library and the schema-driven field discovery).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

**Purpose**: Scaffold the new library before anything moves into it.

- [ ] T001 Create `libs/net-policy/` scaffold (`project.json`, `package.json`, `tsconfig.lib.json`, `tsconfig.spec.json`, `jest.config.ts`), copying `libs/tenant-idp/`'s equivalents and updating names to `net-policy`/`@landfall/net-policy` (per `contracts/net-policy-extraction.md`)
- [ ] T002 Add `"@landfall/net-policy": ["libs/net-policy/src/index.ts"]` to `tsconfig.base.json`'s path map, alphabetically ordered among the existing `@landfall/*` entries

**Checkpoint**: `libs/net-policy` exists as an empty, buildable library.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The extracted policy library and the schema-driven field-discovery helper both US1 and
US2 call. Nothing in Phase 3/4 can be implemented before this phase is done.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T003 Move `libs/tenant-idp/src/ip-policy.ts` to `libs/net-policy/src/ip-policy.ts` verbatim (`git mv`, no content change) — per research.md R1
- [ ] T004 Move `libs/tenant-idp/src/safe-fetch.ts` to `libs/net-policy/src/safe-fetch.ts` verbatim (`git mv`, no content change) — per research.md R1
- [ ] T005 Move `libs/tenant-idp/test/ip-policy.spec.ts` to `libs/net-policy/test/ip-policy.spec.ts` verbatim (`git mv`)
- [ ] T006 Move `libs/tenant-idp/test/safe-fetch.spec.ts` to `libs/net-policy/test/safe-fetch.spec.ts` verbatim (`git mv`)
- [ ] T007 Write `libs/net-policy/src/index.ts` re-exporting everything `ip-policy.ts`/`safe-fetch.ts` export, matching the exact export list currently in `libs/tenant-idp/src/index.ts`'s address-policy section, PLUS the new `devExemptAddressPolicy`/`devExemptHostnamePolicy` from T028 (added after T028 lands — see note there)
- [ ] T008 Rewrite `libs/tenant-idp/src/index.ts`'s address-policy export block to re-export from `@landfall/net-policy` instead of local files (per `contracts/net-policy-extraction.md`); add `@landfall/net-policy` as a dependency in `libs/tenant-idp/tsconfig.lib.json`'s references if the monorepo's lib-to-lib pattern requires an explicit reference (check a sibling lib-to-lib dependency, e.g. how `libs/dashboard-engine` references another lib, for the exact mechanism)
- [ ] T009 Run `pnpm nx run-many -t typecheck -p tenant-idp,net-policy` and `pnpm nx run-many -t test -p tenant-idp,net-policy` — confirm all eight `apps/core-api/src/tenant-idp/*` consumer files compile with zero edits and every moved spec passes unmodified (the regression proof research.md R1 and `contracts/net-policy-extraction.md` require)
- [ ] T010 [P] Add `integrations.allowInsecureUrls` getter to `libs/config/src/app-config.service.ts`, mirroring the existing `tenantIdp.allowInsecureHttp` getter exactly (new env var `INTEGRATIONS_ALLOW_INSECURE_URL`, clamped to `false` when `nodeEnv === 'production'` regardless of the env var) — per research.md R2
- [ ] T011 [P] Add the clamp-in-production unit test case for the new getter in `libs/config/src/app-config.service.spec.ts`, mirroring the existing `tenantIdp.allowInsecureHttp` test case
- [ ] T012 Add `findUrlFields(schema: IntegrationConfigSchema): ConfigField[]` (pure, filters `schema.fields` for `type === 'url'`) to `libs/integrations/src/validate.ts`, and export it from `libs/integrations/src/index.ts` — per data-model.md
- [ ] T013 [P] Create `libs/integrations/test/validate.spec.ts` (new file — none exists today) with cases for `findUrlFields`: no `url` fields → `[]`; one `url` field → `[field]`; multiple mixed-type fields → only the `url`-typed ones, in schema order; verified against the real `AwsIntegrationAdapter`/`DatadogIntegrationAdapter`/`MockIntegrationAdapter` schemas as fixtures (not synthetic ones), so the test is grounded in the actual production schemas
- [ ] T014 Add `checkUrlFields(schema, config, opts: {allowInsecureHttp: boolean}): Promise<UrlPolicyRefusal | undefined>` to `apps/core-api/src/integrations/integrations.service.ts` (or a small co-located helper file in the same directory if that keeps the service file's existing organization intact) — calls `findUrlFields`, then for each discovered field with a non-empty value calls `@landfall/net-policy`'s `resolveAndValidate` with `classifyAddressOverride`/`classifyHostnameOverride` set to `devExemptAddressPolicy(classifyAddress)`/`devExemptHostnamePolicy(classifyHostname)` (T028) when `opts.allowInsecureHttp` is true, `undefined` otherwise, catching `SafeFetchError` and mapping its `reason`/`addressReason` into `{error:'url_refused', field, reason}` per `contracts/url-policy-refusal.md`'s behavior table (rows 1-9); returns `undefined` when every guarded field passes or is absent-and-optional
- [ ] T028 **(added post-hoc, research.md R6 — do this BEFORE T007/T014)** Add `devExemptAddressPolicy(real: typeof classifyAddress): typeof classifyAddress` and `devExemptHostnamePolicy(real: typeof classifyHostname): typeof classifyHostname` to a new `libs/net-policy/src/dev-exemption.ts`: each wraps the real classifier, additionally treating `loopback`/`private`/`link-local`/`carrier-grade-nat` verdicts as allowed, while passing every other refusal (`reserved`/`multicast`/`unspecified`/`unique-local`/`unparseable`) through unchanged — verified against `startDatadogStub()`/`startCoralogixStub()` in `apps/core-api/test/integration/signals.integration-spec.ts`, which hand callers a real `http://127.0.0.1:<port>` URL that must classify as allowed under this wrapper (but NOT under the real, unwrapped `classifyAddress`). Add `libs/net-policy/test/dev-exemption.spec.ts` covering: loopback/private/link-local/CGNAT → allowed under the wrapper; reserved/multicast/unspecified/unparseable → still refused; a real public address → allowed by both the wrapper and the unwrapped classifier (byte-identical verdict). Export both from `libs/net-policy/src/index.ts` (completes T007).

**Checkpoint**: The library move is regression-tested green, the production clamp exists,
`devExemptAddressPolicy`/`devExemptHostnamePolicy` correctly widen-but-don't-eliminate the address
floor, and `checkUrlFields` is a complete, independently unit-testable function — but nothing calls
it yet.

---

## Phase 3: User Story 1 - An administrator's provider URL is checked before it is saved (Priority: P1) 🎯 MVP

**Goal**: `POST :id/configure` refuses a `url`-typed field naming a forbidden address before anything
is persisted, with a refusal visibly distinct from a provider credential failure.

**Independent Test**: Submit `configure` for AWS with `endpoint` set to a loopback/private/link-local
address; confirm `400 {error:'url_refused', field:'endpoint', reason:...}` and that no row is written
to `integration_configs`. Submit the same call with a valid AWS endpoint/region but a bad key; confirm
the response is the existing plain-string provider-refusal shape, unchanged.

### Tests for User Story 1

- [ ] T015 [P] [US1] Add unit tests to `apps/core-api/src/integrations/integrations.service.spec.ts` (new file, or extend if one is added by Phase 2 tooling) covering: AWS `configure` with a loopback `endpoint` → refused, no `store.save` call; Datadog `configure` with a private-network `apiBase` → refused; AWS `configure` with an unparseable `endpoint` string (FR-009) → refused as `reason:'unparseable'`, never passed through; AWS `configure` with `endpoint` blank → proceeds to the existing verify-before-save path unchanged; AWS `configure` with a public `endpoint` → proceeds unchanged
- [ ] T016 [P] [US1] Add integration-level cases to `apps/core-api/test/integration/integrations.integration-spec.ts`: a real `POST :id/configure` call against the Testcontainers stack with a forbidden `endpoint`/`apiBase` returns `400` with the `url_refused` shape and leaves `GET :id/connections` unchanged (per quickstart.md §2); a call with a valid public value still saves as today

### Implementation for User Story 1

- [ ] T017 [US1] Wire `checkUrlFields` into `IntegrationsService.configure()` in `apps/core-api/src/integrations/integrations.service.ts`, called after `validateConfig` succeeds and before the `SINGLE_CONNECTION_PROVIDERS` collision check and before `VERIFY_BEFORE_SAVE`'s `runHealthCheck` call — a refusal throws `new BadRequestException({error:'url_refused', field, reason})` and returns immediately, with `store.save` never reached
- [ ] T018 [US1] Resolve `opts.allowInsecureHttp` for the call from the injected `AppConfigService.integrations.allowInsecureUrls` (T010), never from any value in the request body

**Checkpoint**: User Story 1 is fully functional and independently testable — `configure` is safe.

---

## Phase 4: User Story 2 - The same check applies to the pre-save "Test connection" probe (Priority: P1)

**Goal**: `POST :id/health-check` — both the wizard-supplied-config path and the "no config, test what's
stored" path — is refused under the identical policy, so `configure`'s guard cannot be bypassed by
probing instead of saving.

**Independent Test**: Submit `health-check` with no prior saved connection and a forbidden address on
a `url` field; confirm the identical `url_refused` refusal shape and that no outbound request is made.
Save a connection whose `url` field is later reconfigured to point somewhere forbidden won't occur
(US1 already blocks that at save time) — the specific case this story adds is the unpersisted-config
probe path.

### Tests for User Story 2

- [ ] T019 [P] [US2] Add unit tests to `apps/core-api/src/integrations/integrations.service.spec.ts` covering: `healthCheck` with wizard-supplied config naming a forbidden address → refused before `registry.runHealthCheck` is called; `healthCheck` with an empty config body against an already-configured connection whose stored `url` field is forbidden → still refused (the "test what's stored" merge path also goes through the check)
- [ ] T020 [P] [US2] Add integration-level cases to `apps/core-api/test/integration/integrations.integration-spec.ts` per quickstart.md §3: a `health-check` call with no prior saved connection and a forbidden address is refused with the same shape as `configure`'s refusal

### Implementation for User Story 2

- [ ] T021 [US2] Wire `checkUrlFields` into `IntegrationsService.healthCheck()` in `apps/core-api/src/integrations/integrations.service.ts`, called on the `effective` config (after the existing "merge stored config when the request body is empty" step, so a stored forbidden value is caught too) and before `this.registry.runHealthCheck(...)` — a refusal throws the same `url_refused` shape as US1 and returns before any health-check outcome is recorded via `store.recordHealth`

**Checkpoint**: User Stories 1 AND 2 both work — the boundary is closed on both write paths.

---

## Phase 5: User Story 3 - A future provider cannot ship with an unguarded URL field (Priority: P2)

**Goal**: Prove the guard is schema-driven, not enumerated — a newly registered adapter's `url` field
is covered with zero validation-code change.

**Independent Test**: Register a test-only adapter with a `url` field the production adapters don't
have, submit a forbidden address for it, and confirm the refusal fires without touching
`integrations.service.ts` or `validate.ts` again.

### Tests for User Story 3

- [ ] T022 [P] [US3] Add a test-only adapter fixture (e.g. in `apps/core-api/src/integrations/integrations.service.spec.ts` or a small shared test fixture file) whose `configSchema` declares a `url` field named `probeUrl` not present on any production adapter; register it with a throwaway `IntegrationRegistry` instance for the test only (never the production registry)
- [ ] T023 [US3] Assert `checkUrlFields`/the wired `configure`/`health-check` path refuses a forbidden `probeUrl` value for this fixture adapter, proving SC-001/FR-003 by construction rather than by inspection

**Checkpoint**: All three user stories are independently functional; the mechanism is proven durable.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final regression proof and manual verification per quickstart.md.

- [ ] T024 [P] Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` across the whole workspace — confirm zero regressions outside the files this feature touches
- [ ] T025 [P] Run the existing `apps/core-api/test/integration/integrations.integration-spec.ts` and `integration-config-durability.integration-spec.ts` suites in full (Testcontainers) — confirm both pass unmodified apart from this feature's own added cases (SC-004)
- [ ] T026 Walk through quickstart.md §2-§6 manually against a locally running stack (or confirm each step is covered by an automated test added above) — in particular §6 (production clamp holds regardless of the flag)
- [ ] T027 `grep -rn "classifyAddress\|classifyHostname\|resolveAndValidate" libs/ apps/ --include=*.ts | grep -v net-policy | grep -v "tenant-idp/src/index.ts"` — confirm only call sites, never a second definition (SC-005, literal check from `contracts/net-policy-extraction.md`)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS User Stories 1, 2, and 3 — none of them can
  call `checkUrlFields` or `@landfall/net-policy` before T003-T014 land.
- **User Story 1 (Phase 3)**: Depends on Foundational only. Independently testable/shippable on its own.
- **User Story 2 (Phase 4)**: Depends on Foundational only — NOT on User Story 1's completion (it
  reuses the same `checkUrlFields` from Phase 2, wired into a different method). Can run in parallel
  with Phase 3 if staffed separately, though both touch `integrations.service.ts` so a single
  implementer should do T017 and T021 as one pass to avoid a merge conflict on the same file.
- **User Story 3 (Phase 5)**: Depends on Foundational only (specifically T012's schema-driven design).
  Can run any time after Phase 2; ordered last here because it is P2 and its value is proving the
  mechanism already built by US1/US2, not adding new user-facing behavior.
- **Polish (Phase 6)**: Depends on whichever of Phase 3/4/5 were completed.

### Within Each User Story

- Tests before implementation (T015/T016 before T017/T018; T019/T020 before T021; T022 before T023).
- Story complete and independently checkpointed before moving to the next.

### Parallel Opportunities

- T001/T002 (Setup) — sequential in practice (T002 needs T001's directory to exist) but both fast.
- T003-T006 (the four verbatim moves) are independent files and can run in parallel.
- T010/T011 (config getter + its test) can run in parallel with T003-T009 (different libs entirely).
- T013 can run in parallel with T010/T011 (different files).
- T015/T016 (US1 tests) in parallel with each other; same for T019/T020 (US2).
- US1 (Phase 3) and US2 (Phase 4) can be staffed in parallel once Phase 2 is done, with the caveat
  above about T017/T021 sharing one file.

---

## Parallel Example: Foundational Phase

```bash
# Launch the four verbatim moves together:
Task: "Move libs/tenant-idp/src/ip-policy.ts to libs/net-policy/src/ip-policy.ts verbatim"
Task: "Move libs/tenant-idp/src/safe-fetch.ts to libs/net-policy/src/safe-fetch.ts verbatim"
Task: "Move libs/tenant-idp/test/ip-policy.spec.ts to libs/net-policy/test/ip-policy.spec.ts verbatim"
Task: "Move libs/tenant-idp/test/safe-fetch.spec.ts to libs/net-policy/test/safe-fetch.spec.ts verbatim"

# Once those land, in parallel:
Task: "Add integrations.allowInsecureUrls getter to libs/config/src/app-config.service.ts"
Task: "Create libs/integrations/test/validate.spec.ts with findUrlFields cases"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (CRITICAL — blocks both P1 stories)
3. Complete Phase 3: User Story 1 (`configure` is safe)
4. **STOP and VALIDATE**: quickstart.md §2 and §4 pass
5. This alone closes "the majority of the risk reduction" per the epic's own framing — worth shipping
   even before US2 lands, though US2 should follow immediately given how small it is once Phase 2 exists.

### Incremental Delivery

1. Setup + Foundational → the reusable mechanism exists, tested, nothing wired yet.
2. Add User Story 1 → `configure` closed → validate → ship.
3. Add User Story 2 → `health-check` closed too → validate → ship (closes the epic's own warning that
   guarding only `configure` is "decorative").
4. Add User Story 3 → proves durability → validate → ship.
5. Polish → full-suite regression + manual quickstart walkthrough.

## Notes

- [P] tasks touch different files with no dependency on an incomplete task.
- Every `url_refused` refusal path is tested at both the unit level (fast, no containers) and the
  Testcontainers integration level (proves the real controller/guard chain), matching this repo's
  existing dual-coverage pattern for `apps/core-api/src/integrations`.
- T009's regression run is the literal enforcement of `contracts/net-policy-extraction.md`'s claim
  that the library move is "zero edits" for every existing `tenant-idp` consumer — do not skip it
  even though it produces no new functionality, because it is the proof the extraction was safe.
- No task in this file touches `apps/core-api/src/tenant-idp/*` — if the extraction turns out to
  require touching one of those eight files, that is a signal research.md R1's "zero coupling"
  premise was wrong and the file should be re-verified before proceeding, not patched around.
