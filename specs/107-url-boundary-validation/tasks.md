# Tasks: Enforce the SSRF address policy on admin-supplied provider URLs

**Input**: Design documents from `/specs/107-url-boundary-validation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/url-validation.md, quickstart.md

**Tests**: Included — the epic and spec (SC-001..SC-006) are correctness/security-bearing and this codebase's own convention (every prior `libs/integrations`/`libs/tenant-idp` feature) ships unit + structural coverage with the change.

**Organization**: Tasks are grouped by user story (US1/US2/US3 from spec.md), after a Setup + Foundational phase that both stories depend on (the `libs/net-guard` extraction and the config plumbing — genuinely shared prerequisites, not story-specific work).

## Phase 1: Setup

**Purpose**: Scaffold the new `libs/net-guard` library (empty shell, wired into the build/test graph) before any code moves into it.

- [ ] T001 Create `libs/net-guard/` scaffold: `package.json` (`"name": "@landfall/net-guard"`, `"main"/"types": "src/index.ts"`, no dependencies — mirror `libs/tenant-idp/package.json`'s shape), `project.json` (mirror `libs/tenant-idp/project.json`'s `lint`/`typecheck`/`test` targets, `"name": "net-guard"`), `tsconfig.lib.json` + `tsconfig.spec.json` (mirror `libs/tenant-idp`'s), `jest.config.ts` (mirror `libs/tenant-idp/jest.config.ts`, `displayName: 'net-guard'`), and an empty `src/index.ts`.
- [ ] T002 Add `"@landfall/net-guard": ["libs/net-guard/src/index.ts"]` to `tsconfig.base.json`'s `compilerOptions.paths`, inserted alphabetically between `@landfall/mcp-gateway` and `@landfall/observability`.

**Checkpoint**: `pnpm nx run net-guard:typecheck` and `pnpm nx run net-guard:test` both run cleanly (trivially, against the empty shell).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Move the address-classification policy into `libs/net-guard` and make `libs/tenant-idp` a consumer of it (research.md Decision 1), and add the dev-exemption config plumbing (research.md Decision 5) both user stories need. **Must complete before Phase 3/4.**

- [ ] T003 Move `libs/tenant-idp/src/ip-policy.ts` to `libs/net-guard/src/ip-policy.ts` verbatim (same exports: `IpRefusalReason`, `IpVerdict`, `parseIpv4`, `classifyIpv4`, `parseIpv6`, `classifyIpv6`, `classifyAddress`, `isAddressAllowed`, `classifyHostname`). No logic change.
- [ ] T004 Move the corresponding test file (`libs/tenant-idp/test/ip-policy.spec.ts` or equivalent — locate via `grep -rl classifyAddress libs/tenant-idp/test`) to `libs/net-guard/test/ip-policy.spec.ts`, updating only its import path. No assertion changes.
- [ ] T005 Extract `resolveAndValidate`, `SafeFetchError`, the resolution-relevant subset of `FetchRefusalReason` (`'scheme_not_https' | 'invalid_url' | 'hostname_refused' | 'address_refused' | 'dns_failure'`), and `DEFAULTS` (only the fields `resolveAndValidate` itself uses — clarify against `libs/tenant-idp/src/safe-fetch.ts`'s actual usage) from `libs/tenant-idp/src/safe-fetch.ts` into a new `libs/net-guard/src/resolve-and-validate.ts`, importing `classifyAddress`/`classifyHostname` from the co-located `./ip-policy`. No logic change to `resolveAndValidate`'s body.
- [ ] T006 Create `libs/net-guard/src/index.ts` barrel exporting everything from `./ip-policy` and `./resolve-and-validate`.
- [ ] T007 Update `libs/tenant-idp/src/safe-fetch.ts`: delete the code moved in T005 (keep `safeFetch`, `connectAndRead`, `safeFetchJson`, `SafeFetchOptions`, `SIZE_CAPS`, and the full `FetchRefusalReason` union which still needs the transport-only reasons), import `resolveAndValidate`/`SafeFetchError`/the moved `FetchRefusalReason` subset from `@landfall/net-guard`, and re-export `classifyAddress`/`classifyHostname`/`IpRefusalReason`/`IpVerdict` from `@landfall/net-guard` for source compatibility with any existing importer of `libs/tenant-idp/src/ip-policy.ts`. Delete `libs/tenant-idp/src/ip-policy.ts` itself once nothing in `libs/tenant-idp` imports it directly except via the new re-export.
- [ ] T008 Run `libs/tenant-idp`'s full existing test suite (`pnpm nx run tenant-idp:test`) and confirm it passes with **zero assertion changes** — this is the proof that the extraction is behavior-preserving (spec SC-005's "exactly one implementation" depends on this being a pure move, not a rewrite).
- [ ] T009 [P] Add `INTEGRATIONS_ALLOW_INSECURE_URL: z.string().default('false')` to `libs/config/src/config.schema.ts`, placed near `TENANT_IDP_ALLOW_INSECURE` with a comment cross-referencing it (per research.md Decision 5 — "never set in any deployed environment").
- [ ] T010 [P] Add a new `integrations` getter to `libs/config/src/app-config.service.ts` mirroring the existing `tenantIdp` getter exactly: `get integrations(): { allowInsecureUrl: boolean } { const requested = this.get('INTEGRATIONS_ALLOW_INSECURE_URL') === 'true'; return { allowInsecureUrl: this.nodeEnv === 'production' ? false : requested }; }` with the same "clamped here, not at the call site" doc comment `tenantIdp` carries.
- [ ] T011 [P] Unit test in `libs/config`'s existing app-config spec file: `AppConfigService.integrations.allowInsecureUrl` is `true` when `INTEGRATIONS_ALLOW_INSECURE_URL=true` and `NODE_ENV` is not `'production'`, and is `false` when `NODE_ENV==='production'` regardless of the env var — mirror the existing `tenantIdp.allowInsecureHttp` test case exactly.

**Checkpoint**: `@landfall/net-guard` exists, is imported by `libs/tenant-idp` with its own suite green, and the config surface both user stories need is in place.

---

## Phase 3: User Story 1 - A malicious or mistaken internal URL is refused before anything is stored (Priority: P1)

**Goal**: `configure` and `health-check` refuse a disallowed `type: 'url'` value before persisting anything or making an outbound request, with a refusal message distinguishable from a provider-credential failure.

**Independent Test**: Submit `configure`/`health-check` with a loopback/RFC1918/link-local literal or resolving hostname in a `type: 'url'` field and confirm a 400 naming the field, nothing persisted, no outbound request — see quickstart.md items 3-4.

- [ ] T012 [P] [US1] Create `libs/integrations/src/url-field-guard.ts`: `guardedUrlFields(schema: IntegrationConfigSchema): string[]` (pure — `schema.fields.filter(f => f.type === 'url').map(f => f.key)`), and `validateUrlFields(schema, values: IntegrationConfigValues, opts: { allowInsecureHttp: boolean; classifyAddressOverride?: ...; classifyHostnameOverride?: ... }): Promise<UrlFieldVerdict>` per data-model.md's `UrlFieldVerdict` shape — for each guarded field with a non-empty string value, call `resolveAndValidate` from `@landfall/net-guard`, catch `SafeFetchError`, and return `{ ok: false, field, reason: error.addressReason ?? error.reason }` on the first failure, `{ ok: true }` if all guarded fields pass or are absent/empty.
- [ ] T013 [US1] Export `guardedUrlFields`, `validateUrlFields`, and `UrlFieldVerdict` from `libs/integrations/src/index.ts`.
- [ ] T014 [P] [US1] Unit tests `libs/integrations/src/url-field-guard.spec.ts`: `guardedUrlFields` returns `['endpoint']` for the real `AwsIntegrationAdapter().configSchema`, `['apiBase']` for `DatadogIntegrationAdapter`, `['baseUrl']` for `MockIntegrationAdapter`; `validateUrlFields` refuses a loopback literal (`http://127.0.0.1/`, expect `reason` reflecting `'loopback'`), an RFC 1918 literal, a hostname stubbed (via `classifyHostnameOverride`/`classifyAddressOverride` test seam) to resolve into a link-local address, a non-`https` scheme with `allowInsecureHttp: false`, a malformed/unparseable URL string, and a hostname stubbed to fail DNS resolution (both must be treated as a refusal, per spec.md's Edge Cases "fail closed" requirement — never a pass-through), and an empty/absent guarded field (passes — FR guards non-empty values only); accepts a legitimate `https://` hostname (stubbed to resolve publicly).
- [ ] T015 [US1] Add a `describeRefusal(reason: IpRefusalReason | FetchRefusalReason): string` helper (in `url-field-guard.ts` or a small co-located file) mapping each reason to a short human-readable phrase (e.g. `'private' → 'resolves to a private address'`, `'loopback' → 'resolves to a loopback address'`, `'scheme_not_https' → 'must use https'`) per research.md Decision 6 — never leak `SafeFetchError`'s own low-level `message` string.
- [ ] T016 [US1] In `apps/core-api/src/integrations/integrations.service.ts`'s `configure()`, after the existing `validateConfig` check and before the `SINGLE_CONNECTION_PROVIDERS` cap check, call `validateUrlFields(adapter.configSchema, config ?? {}, { allowInsecureHttp: false })` (US1 only — US2 wires the real flag) and on `{ ok: false }` throw `new BadRequestException(\`"${id}" configuration was refused: field "${field}" ${describeRefusal(reason)}\`)` — matching contracts/url-validation.md's message shape exactly. Nothing must be persisted before this check (confirm by reading the method top-to-bottom: no `store.save()` call precedes it).
- [ ] T017 [US1] In the same file's `healthCheck()`, apply the identical `validateUrlFields` call to `effective` (the merged wizard-supplied-or-stored config) before the existing `registry.runHealthCheck()` call — this closes the pre-save "Test connection" bypass the epic's evidence section names explicitly.
- [ ] T018 [US1] Unit test in `apps/core-api/src/integrations/integrations.service.spec.ts` (or create it if it doesn't already exist — check first): `configure()` with a loopback `endpoint` throws `BadRequestException` with a message containing `field "endpoint"`, and a spied/mocked `store.save` is **never called**.
- [ ] T019 [US1] Unit test in the same file: `healthCheck()` with a disallowed `apiBase` on **unpersisted** config (no prior stored connection) throws/returns the refusal, and a spied/mocked `registry.runHealthCheck` is **never called**.
- [ ] T020 [P] [US1] Unit test: the message produced by `configure()`'s URL-policy refusal is textually distinct from the existing provider-refusal message template (`\`"${id}" credentials were refused by the provider: ...\`\`) — assert the two do not share the substring `'credentials were refused'` (FR-007/SC-004).
- [ ] T021 [P] [US1] Unit test: a `configure()`/`health-check()` call with a legitimate, publicly-resolving `https://` URL in a guarded field proceeds exactly as it did before this feature (no new refusal introduced) — a straight regression check for FR-008.

**Checkpoint**: User Story 1 is independently complete and testable — every currently-registered `type: 'url'` field is guarded on both write paths, with a distinguishable refusal.

---

## Phase 4: User Story 2 - Local development and CI keep working against LocalStack and mock hosts (Priority: P1)

**Goal**: The loopback addresses LocalStack/mock-Datadog use in dev/CI keep working, and the exemption that permits them is structurally unreachable in a production build.

**Independent Test**: Run the existing dev/CI suites that configure AWS/Datadog against LocalStack/mock hosts and confirm they pass unmodified; separately confirm the same loopback URL is refused when `NODE_ENV=production`. See quickstart.md item 5.

- [ ] T022 [US2] In `apps/core-api/src/integrations/integrations.service.ts`, inject `AppConfigService` if not already available in the constructor (it is — `private readonly config: AppConfigService` already exists per the current file) and replace the T016/T017 hardcoded `allowInsecureHttp: false` with `this.config.integrations.allowInsecureUrl`.
- [ ] T023 [US2] Implement the dev-only address-classification override (research.md Decision 5): when `this.config.integrations.allowInsecureUrl` is `true`, construct a `classifyAddressOverride`/`classifyHostnameOverride` pair (in `url-field-guard.ts` or a small helper it exposes) that permits loopback/private/link-local ranges through by delegating everything else unchanged to the real `classifyAddress`/`classifyHostname` from `@landfall/net-guard`, and pass it into `validateUrlFields`'s `opts`. When `allowInsecureUrl` is `false`, no override is constructed — `validateUrlFields` uses the real policy with no relaxation.
- [ ] T024 [P] [US2] Unit test: with `allowInsecureHttp: true` and the dev override applied, `validateUrlFields` accepts `http://127.0.0.1:PORT` for a guarded field (the LocalStack/mock-Datadog shape) and still refuses a genuinely disallowed non-loopback/non-private address the override doesn't cover (proving the override is scoped, not "accept everything").
- [ ] T025 [P] [US2] Unit test: with `allowInsecureHttp: false` (simulating the production clamp from T010/T011), the same `http://127.0.0.1:PORT` value is refused — proving the exemption has no effect once the clamp is engaged, independent of whether `INTEGRATIONS_ALLOW_INSECURE_URL` is set.
- [ ] T026 [US2] Locate the existing dev/CI test(s) that configure the AWS or Datadog adapter against LocalStack/a mock host (`grep -rl "127.0.0.1\|localhost" apps/core-api/test/integration apps/core-api/src/integrations libs/integrations/test 2>/dev/null` to find them) and run them (`pnpm nx run-many -t test:integration --projects=core-api` or the specific spec file) to confirm they pass **unmodified** after T022/T023 land — this is SC-003/FR-009's regression gate; if any such test fails, the override in T023 is scoped incorrectly and must be fixed, not the test.

**Checkpoint**: User Story 2 is independently complete — dev/CI keeps working, and the exemption is proven inert once the production clamp applies.

---

## Phase 5: User Story 3 - The guard covers every current and future `type: 'url'` field, not a maintained list (Priority: P2)

**Goal**: A structural test proves guard coverage is derived from adapters' own schemas, so a future adapter with an unguarded `type: 'url'` field is caught automatically.

**Independent Test**: The structural test enumerates the real, production-composed `IntegrationRegistry` and fails if any `type: 'url'` field is not in `guardedUrlFields`'s output for its adapter — see quickstart.md item 3 (second bullet).

- [ ] T027 [US3] Create `libs/integrations/src/url-field-guard-coverage.spec.ts` (or add to `url-field-guard.spec.ts` if that reads more naturally): construct an `IntegrationRegistry` registered with every adapter class `libs/integrations/src/index.ts` exports (`AwsIntegrationAdapter`, `DatadogIntegrationAdapter`, `MockIntegrationAdapter`, `CoralogixIntegrationAdapter`, `AzureIntegrationAdapter`, `GcpIntegrationAdapter`, `SlackIntegrationAdapter`, `PagerDutyIntegrationAdapter`, `OpsgenieIntegrationAdapter`, `TelegramIntegrationAdapter`, `TeamsIntegrationAdapter` — the same set `IntegrationsService`'s own registry construction uses, verified against `integrations.service.ts`'s constructor), call `.describe()`, and for every descriptor assert every `type: 'url'` field in its `configSchema` is present in `guardedUrlFields(descriptor.configSchema)`.
- [ ] T028 [US3] Add one test case in the same file using a locally-constructed fixture schema (not a shipped adapter) with a `type: 'url'` field, asserting `guardedUrlFields` on that fixture correctly discovers it — a positive-control test proving the coverage assertion in T027 isn't vacuously true.

**Checkpoint**: User Story 3 is independently complete — the coverage test exists and would fail if a future PR added an adapter with an ungoverned `type: 'url'` field.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final structural/regression proof that the epic's own success criteria (spanning all three stories) hold.

- [ ] T029 [P] Add a structural test (e.g. `libs/net-guard/test/single-implementation.spec.ts` or a repo-root structural spec, matching the existing convention `apps/core-api`'s `no-monorepo-coupling.test.mjs`/`no-env-credentials.spec.ts` use) asserting `classifyAddress`/`classifyHostname`/`resolveAndValidate` are defined in exactly one place in the tree (`libs/net-guard/src/`) — grep for `export function classifyAddress` (or equivalent) across `apps/` and `libs/` and assert exactly one match (spec SC-005).
- [ ] T030 [P] Run the full existing `apps/core-api` unit suite (`pnpm nx run core-api:test`) and confirm zero pre-existing assertions changed outside the files this feature touched.
- [ ] T031 Run `pnpm nx run-many -t typecheck --projects=net-guard,tenant-idp,integrations,core-api` and fix any type errors surfaced by the extraction/wiring.
- [ ] T032 Update `quickstart.md`'s manual-verification section (already drafted) if any endpoint path, config key name, or message string changed during implementation from what research.md/data-model.md/contracts/ specified — keep the doc byte-accurate to what shipped.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)** → **Phase 2 (Foundational)**: hard dependency — nothing in `libs/integrations`/`apps/core-api` can import `@landfall/net-guard` before it exists with the moved code inside it.
- **Phase 2 → Phase 3 (US1)**: hard dependency — `url-field-guard.ts` (T012) imports `resolveAndValidate` from `@landfall/net-guard` (T005/T006).
- **Phase 3 (US1) → Phase 4 (US2)**: soft dependency — US2's tasks (T022/T023) edit the exact call sites US1's T016/T017 create. US2 cannot start before US1's T016/T017 land, but does not require US1's test tasks (T018-T021) to be done first.
- **Phase 2 → Phase 5 (US3)**: hard dependency on T012/T013 (the `guardedUrlFields` function T027/T028 test), but Phase 5 is otherwise independent of US1's service-wiring tasks and US2's config tasks — it only needs the pure function to exist.
- **Phase 6 (Polish)**: depends on all of Phase 2-5 being complete.

Both User Story 1 and User Story 2 are P1 in spec.md; US1 is sequenced first here because US2 edits the exact lines US1 introduces (T022 literally replaces T016/T017's hardcoded argument) — implementing them in the reverse order would mean rewriting US1's tasks rather than extending them.

## Parallel Execution Examples

- **Within Phase 2**: T003+T004 (the `ip-policy.ts` move) can run in parallel with T009+T010+T011 (the config plumbing) — different files, no shared state. T005/T006/T007/T008 must follow T003/T004 sequentially (each depends on the previous file existing).
- **Within Phase 3 (US1)**: T012 and T014 touch the same new file and are sequential in practice (tests need the function to exist), but T020 and T021 are independent unit tests that can be written/run in parallel with each other once T016/T017 land.
- **Within Phase 4 (US2)**: T024 and T025 are independent test cases and can run in parallel.
- **Across stories**: once Phase 2 is done, Phase 5 (US3, T027/T028) can proceed in parallel with Phase 3 (US1) and Phase 4 (US2) — it only depends on the pure `guardedUrlFields` function (T012), not on the service-layer wiring either story adds.

## Implementation Strategy

**MVP scope**: Phase 1 + Phase 2 + Phase 3 (User Story 1) alone already delivers the epic's core value — every currently-registered `type: 'url'` field is guarded at `configure`/`health-check` time. Phase 4 (User Story 2) is not truly optional in practice (shipping US1 alone would break every dev/CI flow against LocalStack), so despite being organized as a separate story it should land in the same PR/release as US1. Phase 5 (User Story 3) and Phase 6 (Polish) can follow as a fast-follow if a strict MVP cut is needed, since they add proof/regression-resistance rather than new refusal behavior.
