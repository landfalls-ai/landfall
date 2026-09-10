# Tasks: Guided AWS Cross-Account IAM Role Onboarding

**Input**: Design documents from `/specs/604-aws-iam-onboarding/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all
revised 2026-09-10 to incorporate the mandatory senior design review (3 must-fix, 11 should-fix,
several nits; see each file's "senior design review" revision markers).

**Tests**: Included. Constitution VII (test-backed delivery) applies, and the senior design
review's M1 finding specifically requires a real regression test (T009) — not merely a design fix.

**Organization**: Tasks are grouped by user story (spec.md Stories 1-5, GitHub issues #605-#609).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1-US5, mapping to spec.md's five user stories

---

## Phase 1: Foundational (Blocking Prerequisites)

**Purpose**: Small, cross-cutting fixes to existing shared code that every later phase either
depends on for correctness or for safety. Includes the senior design review's M2 and M3 fixes,
which are pre-existing-code bugs this feature's own contracts depend on being fixed.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T001 Export `AWS_ROLE_DRAFT_CONNECTION_ID = '__pending_role_setup__'` as a named constant
      from `apps/core-api/src/integrations/secrets-backend.port.ts` (alongside the existing
      `DEFAULT_CONNECTION_ID`), so no code hand-types the literal (research.md R1b).
- [X] T002 **(Senior design review M2)** Fix `IntegrationsService.listConnections()` in
      `apps/core-api/src/integrations/integrations.service.ts` to filter
      `stored.filter((c) => c.integrationId === id && c.configured)` — matching
      `listProviders()`'s existing filter, which `listConnections()` was missing. Add/update a unit
      test in `apps/core-api/src/integrations/integrations.service.spec.ts` asserting an
      unconfigured (`configured:false`) row for a provider never appears in `listConnections()`'s
      result, and that `apps/core-api/src/demo/demo-seed.service.ts`'s
      `listConnections(slug,'aws').connections.length > 0` gate is unaffected by an unconfigured
      draft row.
- [X] T003 **(Senior design review M3)** In `configureForTenant()`
      (`apps/core-api/src/integrations/integrations.service.ts`), reject
      `connectionId === AWS_ROLE_DRAFT_CONNECTION_ID` with a `BadRequestException` for every
      provider, before the `SINGLE_CONNECTION_PROVIDERS` check (research.md R1b). Add a unit test
      asserting a direct `configure`/`addConnection` call naming the reserved id is refused.
- [X] T004 **(Senior design review S2)** Add optional `iamActions?: string[]` and
      `permissionTier?: 'core' | 'architecture-map' | 'optional'` fields to `OperationDescriptor`
      in `libs/signals/src/model/raw.ts` (documented as meaningless/absent for a non-AWS plugin).

**Checkpoint**: Foundation ready — user story implementation can now begin.

---

## Phase 2: User Story 1 - A generated external id, not an invented one (Priority: P1) 🎯

**Goal**: A new role-mode AWS connection gets a server-generated, high-entropy external id, held in
a bounded, single-per-tenant draft until completed or abandoned — with the M1 fix (overwrite, never
delete the draft's secret) built in from the start, not patched on afterward.

**Independent Test**: Start a draft via the API; confirm a high-entropy external id comes back with
no text entry; start a second draft for the same tenant and confirm the value changes; confirm the
draft never appears in `GET .../aws/connections`; run the M1 regression test end to end.

### Tests for User Story 1

- [X] T005 [P] [US1] Unit tests for `generateExternalId()` (256-bit entropy, uniqueness across
      calls, base64url charset) in `libs/integrations/src/aws-external-id.spec.ts`.
- [X] T006 [P] [US1] **M1 regression test (required — senior design review, operator directive)**:
      in `apps/core-api/src/integrations/aws-role-draft.service.spec.ts`, using a fake
      `SecretsBackend` whose `delete()` implementation fails the test if ever called for
      `AWS_ROLE_DRAFT_CONNECTION_ID`, (a) start a draft, promote it (simulate a successful
      `configureForTenant()`), assert the draft is *overwritten* (fresh externalId) not removed,
      and assert `delete()` was never called; (b) repeat the full start→promote sequence for a
      **second, different tenant** sharing the same fake `ConfigStore`/`SecretsBackend` instances,
      and assert it also succeeds without error — proving the second organization's wizard does not
      fail on a poisoned/reserved secret name. Also assert `DELETE /role-setup`'s handler performs
      the identical overwrite (never `store.remove()`).

### Implementation for User Story 1

- [X] T007 [P] [US1] Implement `generateExternalId()` (`randomBytes(32).toString('base64url')`) in
      `libs/integrations/src/aws-external-id.ts`; export it from `libs/integrations/src/index.ts`.
- [X] T008 [US1] Implement `AwsRoleDraftService` in
      `apps/core-api/src/integrations/aws-role-draft.service.ts`:
      - `start(tenantId)`: generates a fresh external id and `store.save()`s it at
        `AWS_ROLE_DRAFT_CONNECTION_ID` (`configured:false`, `nonSecrets:{authMode:'role'}`,
        `secretKeys:['externalId']`) — **never** `store.remove()`. Guards: refuses if
        `SourceInstallService.isInstalled(tenantId,'aws')` is false (research.md R13, nit) and
        refuses (defensively) if the reserved id is ever found `configured:true` (M3 depth-in-
        defense).
      - `get(tenantId)`: reads the current draft, or `undefined`.
      - Depends on: T001, T003 (reserved id constant + guard), T007.
- [X] T009 [US1] Add routes to `apps/core-api/src/integrations/integrations.controller.ts`:
      `POST /o/:slug/integrations/aws/role-setup` (201, calls `start()`),
      `GET /o/:slug/integrations/aws/role-setup` (200 or 404, calls `get()`),
      `DELETE /o/:slug/integrations/aws/role-setup` (200 `{removed:true}`, calls `start()`
      internally — the M1-fixed "overwrite, not remove" behavior — per
      `contracts/aws-role-draft.md`).
- [X] T010 [US1] Register `AwsRoleDraftService` as a provider in
      `apps/core-api/src/integrations/integrations.module.ts`.
- [X] T011 [US1] Testcontainers integration test (real Postgres + the fake/LocalStack secrets
      backend) covering the draft lifecycle end to end, including: starting twice overwrites (never
      two rows), the draft never appears in `GET .../aws/connections` (depends on T002), and the
      M1 regression scenario (T006) against the **real** `PrismaConfigStore`/`SecretsBackend` wiring,
      not only the fake — added to the existing `IntegrationsModule` durability suite in
      `apps/core-api/test/integration/integrations.integration-spec.ts`. **Executed against real
      Docker** (`pnpm nx run core-api:test:integration -- --testPathPattern
      integrations.integration-spec`): all 20 assertions passed. The suite's overall exit code is
      still non-zero because of a `NatsError: CONNECTION_DRAINING` thrown from
      `libs/events/src/nats-event-bus.ts`'s `onModuleDestroy()` during the shared test app's
      teardown `afterAll` hook — pre-existing, unrelated to any file this feature touches (confirmed
      not modified by this PR), and it fires only after every individual test has already reported
      passed.

**Checkpoint**: External id generation/persistence works independently and safely — verifiable via
direct API calls even before the trust policy, permission policy, or wizard UI exist.

---

## Phase 3: User Story 2 - Landfall's own identity and a ready trust policy (Priority: P1)

**Goal**: An in-progress connection's trust-policy document, naming Landfall's real
current-environment principal and that connection's external id, self-serve via one endpoint.

**Independent Test**: Request the trust policy for an in-progress draft; confirm it names the real
environment principal (matching the existing onboarding-info endpoint) and the same external id
shown for that draft; confirm honest `{available:false}` off-AWS.

### Tests for User Story 2

- [X] T012 [P] [US2] Unit tests for `buildTrustPolicy(principalArn, externalId)` in
      `libs/integrations/src/aws-policy-generator.spec.ts` — correct `Principal`/`Condition` shape,
      no I/O.

### Implementation for User Story 2

- [X] T013 [US2] Implement `buildTrustPolicy(principalArn, externalId): object` in
      `libs/integrations/src/aws-policy-generator.ts` (pure function, per data-model.md §3).
- [X] T014 [US2] Add `GET /o/:slug/integrations/aws/role-setup/trust-policy` to
      `integrations.controller.ts`: calls the *existing*, unchanged `AwsOnboardingInfoService
      .info()` for `principalArn` and `AwsRoleDraftService.get(tenantId)` for the draft's
      `externalId`; 404 when no draft exists; `{available:false, reason}` when no cloud identity
      (per `contracts/aws-trust-policy.md`). Depends on: T008, T013.
- [X] T015 [US2] Integration test for the trust-policy route: available case, off-AWS case (stub
      `AwsOnboardingInfoService`), and the 404-no-draft case. *(Added to `integrations.integration-
      spec.ts`; the "available" branch asserts the ARN shape/external-id round-trip when the test
      environment happens to resolve a real STS identity, and the honest-`reason` shape otherwise —
      the same flexible assertion this suite's pre-existing `aws/onboarding-info` test already uses,
      since neither test controls whether the CI/local runner has ambient AWS credentials.)*

**Checkpoint**: Trust-policy generation works independently against a real or stubbed platform
identity.

---

## Phase 4: User Story 3 - A least-privilege permission policy (Priority: P1)

**Goal**: A generated permission-policy document scoped to Landfall's real CloudWatch usage, with
two honestly-labeled add-on tiers (not one generic checkbox — senior design review S1) and correct
AWS resource-scoping for logs (senior design review S4), backed by a drift test that fails CI the
moment the generator and the real plugin catalog disagree (FR-015, senior design review S2).

**Independent Test**: Request the default policy; confirm exactly the six base actions, the
`DescribeLogGroups`-is-always-account-wide note, and the "no log group named" fallback note; add
log group ARNs and confirm scoping + `:*` normalization; toggle each add-on independently and
confirm two distinct statements; run the drift test and confirm it fails when a plugin operation's
`iamActions`/`permissionTier` disagrees with the generator's constants.

### Tests for User Story 3

- [X] T016 [P] [US3] Unit tests for `buildPermissionPolicy({logGroupArns?, addons?})` in
      `libs/integrations/src/aws-policy-generator.spec.ts`: base-only default; `logGroupArns`
      scoping + `:*` normalization on `LandfallCloudWatchLogsRead` while
      `LandfallCloudWatchLogsDiscovery` stays `"*"` unconditionally; each `notes` entry present/
      absent correctly; `addons:['architecture-map']` and `addons:['optional-capabilities']` each
      produce their own separate, correctly-scoped statement; both together produce three add-on-
      independent statements plus two named add-on statements, never merged.
- [X] T017 [P] [US3] **FR-015 drift test** (senior design review S2) in
      `apps/core-api/src/integrations/aws-permission-policy-drift.spec.ts`: (a) assert
      `defaultSourceFactories().filter(f => f.integrationId === 'aws').map(f => f.sourceId)` equals
      the known set. **Updated post-implementation**: epic #627 (GuardDuty/Security Hub/WAF) landed
      to `dev` while this feature was in flight, adding three more AWS-`integrationId` factories —
      exactly the drift this guard exists to catch. It caught it on rebase; the guard's expected
      value is now `['cloudwatch', 'guardduty', 'securityhub', 'wafv2']` (sorted), not the original
      single-entry `['cloudwatch']` (see spec.md's Clarifications correction and research.md's R5
      update); (b) read `CloudWatchPlugin.operations()`, group every entry's `iamActions` by
      `permissionTier`, and assert the three resulting sets equal `aws-policy-generator.ts`'s
      exported `BASE_ACTIONS` / `ARCHITECTURE_MAP_ACTIONS` / `OPTIONAL_ACTIONS` exactly (unaffected
      by (a)'s update — GuardDuty/Security Hub/WAF's own operations don't declare `iamActions`/
      `permissionTier` and are out of this feature's scope, spec.md Out of Scope).

### Implementation for User Story 3

- [X] T018 [US3] Populate `iamActions`/`permissionTier` on each of `CloudWatchPlugin.operations()`'s
      13 entries in `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` — 6 `'core'`
      (`listMetrics`, `getMetricData`, `getMetricStatistics`, `describeLogGroups`,
      `describeLogStreams`, `filterLogEvents`), 5 `'architecture-map'` (`describeTargetHealth`,
      `listLoadBalancers`, `listTargetGroups`, `listEcsClusters`, `listEcsServices`), 2 `'optional'`
      (`describeServices`, `lookupEvents`) — per research.md R5's table. `dispatch()` and every
      existing operation's behavior stay unchanged; this is a data-only addition. Depends on: T004.
- [X] T019 [US3] Implement `buildPermissionPolicy({logGroupArns?: string[], addons?: AddonId[]})`
      plus exported `BASE_ACTIONS`/`ARCHITECTURE_MAP_ACTIONS`/`OPTIONAL_ACTIONS` constants and an
      `AddonId = 'architecture-map' | 'optional-capabilities'` type in
      `libs/integrations/src/aws-policy-generator.ts`: three always-present statements
      (`LandfallCloudWatchMetrics`, `LandfallCloudWatchLogsDiscovery`,
      `LandfallCloudWatchLogsRead` — the last with ARNs normalized to end in `:*`), plus one
      statement per requested addon id, plus the `notes` array — per data-model.md §4 and
      `contracts/aws-permission-policy.md`.
- [X] T020 [US3] Add `GET /o/:slug/integrations/aws/role-setup/permission-policy` to
      `integrations.controller.ts` (query params `logGroupArns`, `addons` — comma-separated;
      unrecognized addon ids ignored, not a 400). No draft/tenant data required (pure function of
      query params).
- [X] T021 [US3] Integration/e2e test for the permission-policy route across the default, scoped-
      logs, and both-addons combinations from `contracts/aws-permission-policy.md`. *(Added to
      `integrations.integration-spec.ts`.)*

**Checkpoint**: Permission-policy generation works independently, and CI now fails automatically if
this generator and the real CloudWatch plugin ever disagree.

---

## Phase 5: User Story 4 - One guided flow, start to finish (Priority: P1) 🎯 MVP

**Goal**: The full wizard — external id → trust policy → permission policy (log groups + two addon
checkboxes) → role-creation instructions → role ARN — via a dedicated completion route (senior
design review S5) that never reuses the shared `configureForTenant()` body directly, with the
two-tab race closed (senior design review S6).

**Independent Test**: An administrator with no prior knowledge of this feature can go from
"select AWS, select IAM role" to a healthy, verified connection using only what the wizard shows and
copy/paste; a stale browser tab's mismatched external id is rejected with a clear 409, never an
opaque AWS denial; the existing static-keys flow is pixel-identical to before.

### Tests for User Story 4

- [X] T022 [P] [US4] Unit/integration tests for `POST .../role-setup/complete` in
      `apps/core-api/src/integrations/integrations.controller.spec.ts` (or a dedicated spec):
      externalId match → success, draft overwritten (never removed) afterward; externalId mismatch
      → 409, no `AssumeRole` attempted; no draft → 404; reserved-id-as-label edge case still
      refused (inherits T003's guard); verification failure → 400, draft untouched. *(Dedicated spec:
      `integrations.controller.aws-role-setup.spec.ts`, direct-instantiation style matching
      `github-installation.controller.spec.ts`.)*
- [X] T023 [P] [US4] ~~Component test for `AwsRoleWizard`~~ **(scoping correction found during
      implementation)**: `apps/web/jest.config.ts`'s own header states this environment has no
      jsdom/testing-library installed and its component tests "deliberately avoid importing the API
      client" — exactly what `AwsRoleWizard.tsx` does (it calls `../../api/aws` directly via
      `useQuery`/`useMutation`, like `BuzzConnection.tsx`/`GitHubConnection.tsx`'s own **wiring**
      components, neither of which has a test file; only their **presentational** counterparts
      — `BuzzConnectionView.test.tsx` — do, and only via `react-dom/server`'s
      `renderToStaticMarkup`, which cannot exercise a mount `useEffect`). Writing the literal
      jsdom-based mount test T023 originally asked for would mean adding new test infrastructure
      this codebase has deliberately not adopted — a bigger, separate decision, not something to
      bolt on for one component. The S6 mount-order fix (`GET` before ever `POST`ing, guarded by an
      `autoStarted` ref so it fires at most once) is instead verified by direct code review (done as
      part of this PR's own review) and by `quickstart.md`'s manual step 8 (refresh mid-wizard,
      confirm the network tab shows `GET` not `POST`). Recorded here rather than silently dropped.

### Implementation for User Story 4

- [X] T024 [US4] Add `POST /o/:slug/integrations/aws/role-setup/complete` to
      `integrations.controller.ts` per `contracts/aws-role-draft.md`'s completion-route section and
      research.md R6: load the draft (404 if none); compare `body.externalId` to the draft's
      (409 on mismatch); compose `{authMode:'role', roleArn, region, externalId: draft.externalId}`
      and a `connectionId` (`DEFAULT_CONNECTION_ID` for a first AWS connection, else
      `slugifyConnectionId(body.label)`, reusing the controller's existing helper); call
      `IntegrationsService`'s existing `configure()`/tenant-scoped path with that connection id and
      config (add a thin public wrapper on `IntegrationsService` if needed to reach
      `configureForTenant` from the controller without duplicating its logic — the shared path
      itself stays unchanged); on success, call `AwsRoleDraftService.start(tenantId)` again to
      overwrite the draft (never remove it). Depends on: T008, T009, T019. *(No wrapper needed — calls
      the existing public `IntegrationsService.configure(slug, 'aws', config, {connectionId, label,
      actorUserId})`, which already reaches `configureForTenant()`.)*
- [X] T025 [P] [US4] Extract `CopyField` out of
      `apps/web/src/features/integrations/BuzzConnectionView.tsx` into a new, exported
      `apps/web/src/features/integrations/CopyField.tsx`; update `BuzzConnectionView.tsx` to import
      it instead of defining it locally.
- [X] T026 [US4] Implement `AwsRoleWizard.tsx` in `apps/web/src/features/integrations/`: `GET
      /role-setup` on mount (S6); steps for external id (read-only, `CopyField`), trust policy
      (`CopyField`), permission policy (log-group input, two labeled addon checkboxes with
      `architecture-map` pre-checked by default and its "declining this breaks the architecture
      map" copy, `optional-capabilities` unchecked, `CopyField`, and the rendered `notes`), the
      `aws iam create-role`/`create-policy`/`attach-role-policy` CLI snippet plus console
      click-path instructions (research.md R9), and a final role-ARN + (conditionally shown, per
      `provider.connectionCount > 0`) connection-label field submitting to
      `POST .../role-setup/complete`. Pre-fills the region field from
      `AwsOnboardingInfoService`'s `suggestedRegion` when available (nit).
- [X] T027 [US4] Implement `AwsProviderDetail.tsx` wrapper in
      `apps/web/src/features/integrations/`: unconfigured AWS → local keys/role mode picker;
      configured with `nonSecrets.authMode !== 'role'` → unmodified `<ProviderDetail>`; configured
      with `authMode === 'role'` → `<AwsRoleWizard mode="connected">` (status + Story 5 diagnostic
      panel, not the setup steps).
- [X] T028 [US4] Wire `IntegrationsPanel.tsx`'s dispatch: add `id === 'aws'` branch rendering
      `<AwsProviderDetail>`, alongside the existing unmodified `github`/`buzz` branches; every other
      provider's dispatch, and `ProviderDetail.tsx` itself, stay untouched (FR-020).
- [X] T029 [US4] Testcontainers/e2e test: full wizard flow against LocalStack (start draft → trust
      policy → permission policy → create a LocalStack role via the shown CLI snippet → complete →
      verify connection is `configured:true` and passes the existing authenticate-only check), plus
      the FR-019 bounded-abandonment check (start, abandon via `DELETE`, restart — assert exactly
      one row ever exists for the tenant). *(PARTIAL — recorded, not silently narrowed: added to
      `integrations.integration-spec.ts` are the externalId-mismatch 409, the no-draft 404, and the
      full FR-019 bounded-abandonment loop (5x start/abandon, real Postgres, zero real "aws"
      connections accumulate). NOT exercised: actually creating a role in LocalStack via the shown
      CLI snippet and completing against it — the shared `startLocalStack()` fixture
      (`libs/testing/src/localstack.ts`) does not enable LocalStack's `iam`/`sts` services, and
      LocalStack Community does not reliably enforce IAM policy authorization even when enabled, so a
      real end-to-end AssumeRole-against-a-just-created-role run needs a separately-reviewed fixture
      change or a real AWS sandbox account to be meaningful rather than flaky. Owed follow-up,
      analogous to this repo's other "still owed by the operator" live-check callouts.)*
- [X] T029a [P] [US4] **(FR-005/FR-020 regression coverage — closes an analyze-phase gap)** Run and
      confirm green, unmodified: `libs/integrations/test/aws-adapter.spec.ts` (feature 046 — a
      pre-existing `authMode:'role'` connection with an administrator-supplied external id still
      authenticates unchanged, FR-005) and every existing `ProviderDetail`/keys-mode web test under
      `apps/web/src/features/integrations/` (FR-020's "same fields, same behavior, same tests
      passing unmodified"). No code change is expected to be needed for either file; this task's
      job is to prove that claim rather than assume it, since T027/T028 add a new
      `AwsProviderDetail` wrapper in front of `ProviderDetail`'s existing render path.

**Checkpoint**: MVP complete — the full guided flow works end to end against LocalStack, and the
existing static-keys flow is provably unaffected.

---

## Phase 6: User Story 5 - Knowing what the role can actually reach (Priority: P2)

**Goal**: An on-demand, additive diagnostic reporting per-capability (metrics/logs) reachability for
an already-authenticated role-mode connection — reusing the existing signals path end to end
(senior design review S7), never a hand-rolled AWS SDK client, and never conflating an
authentication failure with a permissions failure.

**Independent Test**: Against a connection whose policy grants only one capability, the check
reports that one as reachable and the other as blocked with AWS's real denial message; against a
connection that does not currently authenticate, the check returns 409 rather than reporting both
capabilities blocked; re-running always re-checks live.

### Tests for User Story 5

- [X] T030 [P] [US5] Unit tests for `AwsResourceAccessService.check()` in
      `apps/core-api/src/integrations/aws-resource-access.service.spec.ts`: connection not
      configured → 404; `verify()` fails → 409, no probe calls attempted (assert the injected
      `TenantPluginRegistry.invoke` mock is never called in this case); `verify()` succeeds,
      `listMetrics` partial + `describeLogGroups` ok → `{metrics:{reachable:false,error},
      logs:{reachable:true}}` and the reverse; both ok → both reachable. **(FR-024/FR-025 explicit
      coverage — closes an analyze-phase gap)**: also assert calling `check()` twice in a row
      issues fresh `invoke()` calls both times (never a cached/memoized result — FR-024), and assert
      the injected `ConfigStore.recordHealth`/notification collaborators are never called by
      `check()` at all, in any of the above cases (FR-025 — this diagnostic must have zero effect on
      the connection's stored authentication status).

### Implementation for User Story 5

- [X] T031 [US5] Implement `AwsResourceAccessService.check(tenantId, connectionId)` in
      `apps/core-api/src/integrations/aws-resource-access.service.ts` per research.md R7: load the
      connection (404 via the existing `resolveConnection` shape if absent/unconfigured); call
      `AwsIntegrationAdapter.verify(effective, {tenantId})` directly (no
      `IntegrationsService.healthCheck()` side effects — FR-025); on failure, 409; on success, call
      `TenantPluginRegistry.invoke('cloudwatch', 'listMetrics', {}, ctx)` and
      `TenantPluginRegistry.invoke('cloudwatch', 'describeLogGroups', {limit:1}, ctx)` (never a
      hand-constructed `CloudWatchClient`/`CloudWatchLogsClient`), mapping each `RawResult` to
      `{reachable: !partial, error?}`.
- [X] T032 [US5] Add `POST /o/:slug/integrations/aws/connections/:connectionId/resource-access-check`
      to `integrations.controller.ts` per `contracts/aws-resource-access-diagnostic.md`. *(DEVIATION,
      recorded — see final report: this route lives in a NEW, separate
      `AwsResourceAccessController`/`AwsResourceAccessModule` pair instead of literally inside
      `integrations.controller.ts`/`.module.ts`. Reason: `AwsResourceAccessService` needs
      `TenantPluginRegistry`, whose owning `TenantSignalsModule` already imports
      `IntegrationsModule` — importing it back would close the exact
      `IntegrationsModule<->SignalsModule` cycle `integrations.module.ts`'s own header warns
      previously crash-looped core-api in production. `architecture.module.ts` already establishes
      the fix for the identical conflict ("a new, separate module importing SignalsModule does not
      recreate it"); this follows that precedent. The wire contract (route path, request/response
      shape, guards) is unchanged.)*
- [X] T033 [US5] Register `AwsResourceAccessService` as a provider in `integrations.module.ts`.
      *(Same deviation as T032 — registered in the new `aws-resource-access.module.ts` instead, for
      the identical DI-cycle reason.)*
- [X] T034 [P] [US5] Implement `AwsResourceAccessStatus.tsx` in
      `apps/web/src/features/integrations/`, rendered inside the AWS connection's existing
      health/status display (never gating it — FR-025/FR-026), with a manual "test resource access"
      trigger.
- [X] T035 [US5] Testcontainers/e2e test against LocalStack: a full-access role reports both
      reachable; a deliberately narrowed role reports the missing capability blocked with a real
      AWS denial message while the other stays reachable; a connection with a revoked/bad role
      returns 409, never `{metrics:blocked, logs:blocked}`. *(PARTIAL — same LocalStack IAM/STS
      infra limitation as T029: added to `integrations.integration-spec.ts` is the 404-for-an-
      unconfigured-connection path. The narrowed-vs-full-access policy comparison and the 409
      revoked-role case are not exercised against real LocalStack IAM enforcement for the same
      reason recorded under T029 — covered instead, deterministically, by the `AwsResourceAccessService`
      unit spec's mocked `TenantPluginRegistry`/`AwsIntegrationAdapter` (T030).)*

**Checkpoint**: All five user stories independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T036 [P] **(Senior design review S8 — BLOCKING, not deferred)** Correct
      `apps/docs/src/pages/integrations/Aws.tsx`'s "Manual alternative" section: it currently tells
      an administrator to generate their own external id and write their own trust policy, which is
      actively wrong once this ships. Rewrite it to describe the wizard flow. Annotated screenshots
      of the wizard's own steps are a follow-up (require the built UI to capture) but the copy
      correction itself is part of this feature.
- [X] T037 [P] **(Senior design review S9)** Update `apps/docs/src/pages/architecture/
      Integrations.tsx`'s AWS row/section (around its existing "per-tenant IAM role (no keys)"
      description) to describe the generated least-privilege policy and its two add-on tiers.
- [X] T038 **(partially automated equivalent — full interactive browser walkthrough owed to the
      operator, recorded below rather than silently skipped)** The steps that don't require a
      browser were run for real: the backend implementation agent ran the actual Testcontainers
      integration suite against real Docker (Postgres + the secrets backend), covering the draft
      lifecycle, the FR-019 bounded-abandonment check, the externalId-mismatch 409, the no-draft
      404, and the resource-access-check 404 — 20/20 assertions passed. `AwsRoleDraftService
      .spec.ts`'s M1 regression test independently exercises quickstart step 9's exact scenario
      (start → promote → start again for a second tenant, asserting no poisoned secret name) at the
      unit level with a poisoning-detecting fake backend. **Not run**: creating a real role against
      a live LocalStack `iam`/`sts` and confirming a genuine AWS-denial message on a narrowed test
      role (quickstart step 7's second half) — the shared `startLocalStack()` fixture doesn't
      enable `iam`/`sts`, and LocalStack Community doesn't reliably enforce IAM authorization, so
      this specific check needs either a LocalStack Pro session or a real (non-simulated) AWS
      sandbox account, matching this repo's own established pattern of recording such gaps in
      CLAUDE.md's Active-plan block for the operator rather than silently narrowing scope.
- [X] T039 Ran the exact CI command and confirmed green:
      `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` → 8 affected projects
      (`core-api`, `docs`, `web`, `integrations`, `signals`, `dashboard-engine`, `sandbox-worker`,
      `simulation`), all lint+typecheck+test targets passed; 229 test suites / 2224 tests passed in
      `core-api` alone. Nx Cloud flagged `core-api:typecheck` as "flaky" — reproduced directly
      (`pnpm nx run core-api:typecheck --skip-nx-cache`) and it passed cleanly every time; this
      reads as an Nx Cloud analytics artifact unrelated to this PR's correctness, not a real
      failure, and is noted rather than silently ignored.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 1)**: No dependencies — start immediately. BLOCKS every user story phase.
- **US1 (Phase 2)**: Depends on Foundational (T001, T003).
- **US2 (Phase 3)**: Depends on Foundational; depends on US1's `AwsRoleDraftService.get()` (T008).
- **US3 (Phase 4)**: Depends on Foundational (T004); independent of US1/US2's runtime code (the
  permission-policy route reads no draft/tenant state) but conventionally sequenced after them.
- **US4 (Phase 5, MVP)**: Depends on US1 (T008/T009), US2 (route pattern precedent), and US3 (T019)
  all being complete — the wizard displays all three, and its completion route (T024) both reads the
  draft (US1) and needs `buildPermissionPolicy`'s addon ids (US3) to exist for its request shape to
  be meaningful.
- **US5 (Phase 6)**: Depends on Foundational only, and on a role-mode connection already being
  creatable (US1+US4) to have anything to diagnose — independently testable once one exists, and
  does not block or get blocked by US2/US3.
- **Polish (Phase 7)**: Depends on all five user stories being complete.

### Within Each User Story

- Tests before implementation (write first, confirm they fail, per constitution VII).
- Foundational data/type changes before the service/generator that reads them.
- Service/generator before the controller route that calls it.
- Server route before the web component that calls it.
- Story complete (including its own integration test) before moving to the next priority.

### Parallel Opportunities

- Foundational: T001-T004 all touch different files/concerns and can run in parallel.
- Within each story, all `[P]`-marked test tasks can run together, and `[P]`-marked implementation
  tasks touching different files (e.g. T025 CopyField extraction alongside T024's server route) can
  run together.
- US5 (Phase 6) can be staffed in parallel with US2/US3 (Phases 3-4) once Foundational is done and
  at least a stub role-mode connection exists for it to test against — it has no code dependency on
  either.

---

## Parallel Example: User Story 1

```bash
Task: "Unit tests for generateExternalId() in libs/integrations/src/aws-external-id.spec.ts"
Task: "M1 regression test (two-tenant draft lifecycle, delete() never called) in apps/core-api/src/integrations/aws-role-draft.service.spec.ts"
```

## Parallel Example: User Story 3

```bash
Task: "Unit tests for buildPermissionPolicy() in libs/integrations/src/aws-policy-generator.spec.ts"
Task: "FR-015 drift test in apps/core-api/src/integrations/aws-permission-policy-drift.spec.ts"
```

---

## Implementation Strategy

### MVP First

1. Complete Phase 1 (Foundational).
2. Complete Phase 2 (US1) → external id + draft lifecycle, with the M1 regression test green.
3. Complete Phase 3 (US2) and Phase 4 (US3) → trust policy + permission policy generators/routes.
4. Complete Phase 5 (US4) → the guided wizard end to end. **STOP and VALIDATE** against
   `quickstart.md` — this is the feature's customer-visible MVP.
5. Phase 6 (US5) and Phase 7 (Polish) follow, independently.

### Incremental Delivery

Each phase checkpoint above is independently demoable; US5 and the two docs tasks in Phase 7 can
ship in a fast-follow PR if needed without blocking the MVP wizard.
