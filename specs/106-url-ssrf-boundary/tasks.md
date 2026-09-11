# Tasks: Enforce the URL-field address policy at the integrations boundary

**Status: IMPLEMENTED** (2026-09-11), in the same PR as siblings #333/#334/#335. This file was
**regenerated** after the mandatory senior design review's epic-level finding E1 reshaped the
core design (a per-provider-class `AddressPolicy` tier, not a single hardcoded ruleset) — the
original pre-review task breakdown (GitHub issues #1672-#1698) is closed as superseded; see each
closed issue's comment and `spec.md`'s 2026-09-11 Clarifications for the resolution record.

**Input**: `specs/106-url-ssrf-boundary/{spec.md,plan.md,research.md,data-model.md,contracts/}`

## Phase 1 — Foundation: `@landfall/net-policy` extraction + `AddressPolicy` (E1)

- [X] T001 Extract `libs/tenant-idp/src/{ip-policy,safe-fetch}.ts` (+ their specs) to
  `libs/net-policy/` via `git mv` (history-preserving rename), with a full library scaffold
  (`project.json`/`package.json`/`tsconfig*.json`/`jest.config.ts`, mirroring `libs/tenant-idp`'s
  shape exactly) — `libs/net-policy/{src,test}/*`
- [X] T002 Add `"@landfall/net-policy"` to `tsconfig.base.json`'s path map (alphabetical, between
  `mcp-gateway` and `observability`) and as a workspace dependency of `libs/tenant-idp`,
  `libs/integrations`, `libs/signals`, and `apps/core-api` (`package.json` `dependencies`)
- [X] T003 Rewrite `libs/tenant-idp/src/index.ts`'s address-policy export block to re-export from
  `@landfall/net-policy` — zero edits to any of the 8 `apps/core-api/src/tenant-idp/*` consumers
  (regression-proven: `pnpm exec jest --config libs/tenant-idp/jest.config.ts` and `libs/net-policy`'s
  own suite both green, 53 + 170 tests)
- [X] **E1** Add `AddressPolicy = 'public-only' | 'allow-private'` to `ip-policy.ts`; thread a
  `policy` parameter (default `'public-only'`, zero call-site drift) through
  `classifyAddress`/`classifyHostname`/`classifyIpv4`/`classifyIpv6`/`isAddressAllowed`.
  `'allow-private'` widens EXACTLY `private`/`carrier-grade-nat`(v4)/`unique-local`(v6) and the
  hostname-level private-naming-convention `reserved` cases (bare single label,
  `.internal`/`.local`/`.localhost`/`.home.arpa`/`.intranet` suffixes) — `link-local` (cloud
  metadata) and `loopback` are NEVER widened by either tier. Thread `addressPolicy` through
  `safeFetch`/`resolveAndValidate`'s `SafeFetchOptions`.
- [X] T004 (was T028) `libs/net-policy/src/dev-exemption.ts`: `devExemptAddressPolicy`/
  `devExemptHostnamePolicy`, corrected from the original pre-E1 draft to EXCLUDE `link-local`
  from the widened set (E1: cloud metadata stays refused under every tier/exemption; the original
  draft widened it too, an oversight this pass fixed) — widens
  `loopback`/`private`/`carrier-grade-nat`/`unique-local` only, dev/CI-only, never in production.
- [X] T005 `libs/net-policy/src/index.ts` barrel exporting all of the above (+ `guardedFetch`/
  `guardedNodeHttpHandler`/`awsEndpointGuard`, added by siblings #333/#334 into the same library)

**Tests**: `libs/net-policy/test/{ip-policy,safe-fetch,dev-exemption}.spec.ts` — 170 tests total,
including a dedicated `AddressPolicy — allow-private widens exactly...` suite in `ip-policy.spec.ts`
and an `addressPolicy tiers` suite in `safe-fetch.spec.ts` proving the tier end-to-end against a
real local server.

## Phase 2 — Schema-driven discovery + the per-provider policy map

- [X] T006 `libs/integrations/src/types.ts`: `ConfigField.urlPolicy?: boolean` (S1 fix — a field
  subject to the check independent of render `type`)
- [X] T007 `libs/integrations/src/validate.ts`: `findUrlFields(schema)` = fields where
  `type === 'url' || urlPolicy === true`. Tests: `libs/integrations/test/validate.spec.ts` (NEW —
  S3 corrected the plan's claim this lived in a nonexistent `mock-adapter.spec.ts`), grounded
  against the real AWS/Datadog/mock/Teams schemas.
- [X] T008 `libs/integrations/src/teams-adapter.ts`: `webhookUrl` marked `urlPolicy: true` (S1 —
  it renders `type: 'secret'` and was invisible to schema-driven discovery before this)
- [X] T009 `libs/config/src/{config.schema,app-config.service}.ts`: `INTEGRATIONS_ALLOW_INSECURE_URL`
  → `AppConfigService.integrations.allowInsecureUrls`, clamped `false` in production in the
  config service itself (mirrors `tenantIdp.allowInsecureHttp` exactly). Test:
  `libs/config/test/app-config.service.spec.ts`.
- [X] **E1** `apps/core-api/src/integrations/integrations.service.ts`:
  `ALLOW_PRIVATE_ADDRESS_PROVIDERS = {prometheus, loki, grafana, remote-source}` /
  `addressPolicyForProvider(id)` — the per-provider-class policy map. Every other provider (aws,
  datadog, sentry, coralogix, buzz, mock, teams, mcp-server) defaults to `'public-only'`.

## Phase 3 — `checkUrlFields` + wiring (US1/US2, M1 fix)

- [X] T010 `IntegrationsService.checkUrlFields(id, config)` — public (not private: `BuzzConnectionService`
  calls it directly), returns `UrlPolicyRefusal | undefined`, first-refusal-wins in schema field
  order, composes `devExemptAddressPolicy`/`devExemptHostnamePolicy` when
  `allowInsecureUrls` is set. Reason mapping per `contracts/url-policy-refusal.md`.
- [X] T011 Wired into `configureForTenant` (after `validateConfig`, before the
  `SINGLE_CONNECTION_PROVIDERS` check and `VERIFY_BEFORE_SAVE`'s `runHealthCheck`) — US1
- [X] T012 Wired into `healthCheck` (both the wizard-supplied-config path and the
  merged-from-stored "test what's stored" path) — US2
- [X] **M1 fix** Wired into `patchConfig`, checked against the MERGED (existing + partial)
  config — this route previously bypassed the entire check (every `url`-typed field is
  non-secret, landing exactly in the map this route rewrites)

**Tests**: `apps/core-api/src/integrations/integrations.service.spec.ts` (NEW — S8 corrected the
plan's claim this was an existing file to change) — 18 tests covering the policy tier end-to-end
per real provider, `configure`/`healthCheck`/`patchConfig` wiring, and the M1 regression case.

## Phase 4 — Buzz `relayUrl` (M2 fix)

- [X] **M2 fix** `apps/core-api/src/buzz/buzz-connection.service.ts`'s `connect()` calls
  `IntegrationsService.checkUrlFields('buzz', {relayUrl})` before its own scheme-only
  `isAcceptableRelayUrl` check — Buzz's admin route never went through `IntegrationsService
  .configure`/`configureForTenant` at all before this fix, so `relayUrl`'s address was completely
  unvalidated despite the spec's (false) "authoritative check" claim. Buzz keeps the strict
  `'public-only'` tier.

**Tests**: `apps/core-api/src/buzz/buzz-connection.service.spec.ts` — new case proving a
`checkUrlFields`-refused `relayUrl` is refused and never written; end-to-end regression coverage
in the mock-`checkUrlFields` unit test plus the real `buzz` schema exercised directly in
`integrations.service.spec.ts`'s policy-tier suite.

## Checkpoint / Success Criteria

- SC-005 (exactly one address-policy implementation): `apps/core-api/src/tenant-idp/
  identity-lookup-shape.spec.ts`'s structural grep, corrected to allow the reviewed
  `devExemptAddressPolicy`/`devExemptHostnamePolicy` composition (production code, not a
  test-only bypass) while still catching a raw ad-hoc override.
- Full regression: `pnpm exec jest --config apps/core-api/jest.config.ts` (234 suites / 2285
  tests), `libs/net-policy`/`libs/integrations`/`libs/signals` unit suites, all green;
  `npx tsc` clean across `apps/core-api`, `libs/net-policy`, `libs/integrations`, `libs/signals`,
  `libs/tenant-idp`, `libs/config`.
