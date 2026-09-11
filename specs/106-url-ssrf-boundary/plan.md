# Implementation Plan: Enforce the URL-field address policy at the integrations boundary

**Branch**: `106-url-ssrf-boundary` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/106-url-ssrf-boundary/spec.md` (GitHub issue #332, epic #331)

## Summary

**Updated 2026-09-11 (research.md R7)**: at plan-authoring time (2026-08-11) three registered
adapters declared a `configSchema` field of `type: 'url'`; re-verified against current `dev` this has
grown to ten adapters (AWS, Buzz, Datadog, Grafana, Loki, the generic MCP-server source, the mock
adapter, Prometheus, the generic remote-source adapter, Sentry) — expected to keep growing. This is
exactly why the design below is schema-driven (`findUrlFields`) rather than an enumerated list; no
part of the plan changes as a result, only the illustrative counts throughout this document.

Three registered integration adapters (`aws-adapter.ts`, `datadog-adapter.ts`, and the test-only
`mock-adapter.ts`) declare a `configSchema` field of `type: 'url'`, and nothing validates that value
before it is persisted (`POST :id/configure`) or dialled against an unpersisted "Test connection"
probe (`POST :id/health-check`). This plan closes that gap by reusing the address-classification
and guarded-resolution logic feature 043 already built and proved (`ip-policy.ts`/`safe-fetch.ts`),
extracted from `libs/tenant-idp` into a new pure library, `libs/net-policy`, so `libs/integrations`
depends on a correctly-scoped utility rather than an identity-shaped one. Both write paths run a new
schema-driven check — `findUrlFields` (pure) discovers which config keys need validation from the
adapter's own schema, and a new async step in `apps/core-api/src/integrations/integrations.service.ts`
resolves and validates each one via `@landfall/net-policy`'s `resolveAndValidate` before any
provider `verify()` call and before anything is written to `integration_configs`. A refusal is a
new, structured `{error:'url_refused', field, reason}` response body — visibly distinct from every
existing plain-string `BadRequestException` message this controller already produces — so an
administrator (or an automated caller) can always tell "my URL was refused" from "my credential was
refused." A dev/CI exemption for LocalStack/mock hosts follows the exact clamp-in-production pattern
`AppConfigService.tenantIdp.allowInsecureHttp` already proved.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api` and `libs/*`.
**Primary Dependencies**: `@landfall/net-policy` (new lib, extracted from `@landfall/tenant-idp`),
`@landfall/integrations`, `@landfall/config` (`AppConfigService`) — all in-repo; zero new npm
dependencies.
**Storage**: N/A — no new persisted state (see data-model.md). Existing `integration_configs` table
(feature 041) is read/written by the unchanged `configure()` write path only after this feature's
check passes.
**Testing**: Jest unit tests (`libs/net-policy`, `libs/integrations`), plus the existing
Testcontainers integration suite for `apps/core-api/src/integrations` (`integrations.integration-spec.ts`
if present, else the unit-level `integrations.service.spec.ts`) extended with the new refusal cases.
**Target Platform**: Linux server (NestJS `core-api`), same as every other backend feature.
**Project Type**: Web service (NestJS monorepo, `apps/core-api` + two `libs/*`).
**Performance Goals**: Adds at most one DNS resolution per `url`-typed field per `configure`/
`health-check` call (typically 0-2 fields per request) — negligible relative to the network call
`verify()` already makes to the real provider.
**Constraints**: MUST NOT change the response shape or behavior of any EXISTING failure path
(missing-required, provider-credential-refused, unknown-integration) — only ADD the new `url_refused`
shape. MUST NOT weaken the production clamp under any request-supplied value (FR-008).
**Scale/Scope**: Three existing adapters gain coverage immediately; the mechanism is schema-driven
so any future adapter's `url` field is covered with zero validation-code change (US3/FR-003).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. This feature adopts Landfall's own already-built,
  already-adversarially-tested address-policy code (feature 043) rather than a third-party SSRF
  filter or a hand-rolled second classifier. The epic's own Constitution Check (issue #331) already
  did the buy-vs-build evaluation for the underlying policy (`ssrf-req-filter` /
  `request-filtering-agent` evaluated and rejected by feature 043, re-affirmed here as still
  correct — neither library re-validates redirect hops or pins the resolved IP). This plan's only
  new decision is *placement* (R1), not a new build-vs-buy call.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this feature exists specifically to
  close a gap in this principle: an admin-supplied value was reaching a network client with no
  authorization-adjacent check at all. The fix runs *before* persistence and *before* any outbound
  call, fails closed on anything unparseable (FR-009), and the production clamp cannot be
  overridden by any request-supplied value (FR-008).
- **III. Built for Scale & Statelessness From Day One** — PASS, no change: no new state, the check
  is a pure function plus one stateless async resolution per request, safe under any number of
  replicas.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. A `url_refused` outcome is
  audit-log-only for its resolved-address detail (mirrors `IpRefusalReason`'s own existing "reported
  to the audit log, never to the caller" comment) and never reaches `integration_configs` — nothing
  new needs to become event-sourced because nothing new is persisted.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A / PASS. This is a validation gate on an
  admin's own configuration action, not a new state-changing automation; no approval-gate surface is
  touched.
- **VI. Monorepo & Framework Discipline** — PASS. `libs/net-policy` follows the exact `project.json`/
  `tsconfig`/`jest.config.ts` shape every sibling lib already uses (see
  `contracts/net-policy-extraction.md`); the service-boundary check is added to the existing NestJS
  `IntegrationsService`, not a new module or a bespoke guard.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. `spec.md` FRs/SCs are testable; contracts
  (`contracts/url-policy-refusal.md`, `contracts/net-policy-extraction.md`) are the authoritative
  shape for the new refusal and the library move; the epic's existing regression suites
  (`ip-policy.spec.ts`/`safe-fetch.spec.ts`, moved not duplicated) remain the adversarial coverage.

**No Complexity Tracking entries** — no principle is violated; the one architectural choice this
plan makes (extracting `libs/net-policy`) is Constitution-compliant reuse, not a deviation.

## Project Structure

### Documentation (this feature)

```text
specs/106-url-ssrf-boundary/
├── plan.md              # this file
├── research.md           # R1-R5: library placement, exemption reuse, refusal shape, check placement, scope confirmation
├── data-model.md         # derived findUrlFields(), UrlPolicyRefusal shape, the moved net-policy library
├── quickstart.md         # manual smoke test: refused/permitted configure + health-check, prod clamp
├── contracts/
│   ├── url-policy-refusal.md      # the checkUrlFields() behavior table + response-shape contract
│   └── net-policy-extraction.md   # the libs/tenant-idp → libs/net-policy move, byte-for-byte
└── tasks.md              # /speckit-tasks output (not created by this command)
```

### Source Code (repository root)

```text
libs/
├── net-policy/                        # NEW — extracted from libs/tenant-idp (R1)
│   ├── project.json
│   ├── package.json
│   ├── tsconfig.lib.json
│   ├── tsconfig.spec.json
│   ├── jest.config.ts
│   ├── src/
│   │   ├── index.ts
│   │   ├── ip-policy.ts               # moved verbatim from libs/tenant-idp/src/ip-policy.ts
│   │   └── safe-fetch.ts              # moved verbatim from libs/tenant-idp/src/safe-fetch.ts
│   └── test/
│       ├── ip-policy.spec.ts          # moved verbatim from libs/tenant-idp/test/ip-policy.spec.ts
│       └── safe-fetch.spec.ts         # moved verbatim from libs/tenant-idp/test/safe-fetch.spec.ts
│
├── tenant-idp/
│   ├── src/
│   │   ├── index.ts                   # CHANGED — re-exports address-policy names from @landfall/net-policy
│   │   ├── ip-policy.ts               # DELETED (moved)
│   │   └── safe-fetch.ts              # DELETED (moved)
│   └── test/
│       ├── ip-policy.spec.ts          # DELETED (moved)
│       └── safe-fetch.spec.ts         # DELETED (moved)
│
└── integrations/
    ├── src/
    │   ├── validate.ts                # CHANGED — adds pure findUrlFields(schema)
    │   └── index.ts                   # CHANGED — exports findUrlFields
    └── test/
        └── validate.spec.ts           # NEW — findUrlFields cases (no validate.spec.ts exists today)

apps/core-api/src/
├── integrations/
│   ├── integrations.service.ts        # CHANGED — new checkUrlFields() async step in configure() and healthCheck()
│   └── integrations.controller.ts     # unchanged (the service throws; the controller already passes exceptions through)
└── ...

apps/core-api/test/integration/
└── integrations.integration-spec.ts   # CHANGED — new url_refused cases against the real controller (Testcontainers)

tsconfig.base.json                     # CHANGED — new "@landfall/net-policy" path entry

libs/config/src/
├── app-config.service.ts              # CHANGED — new `integrations.allowInsecureUrls` getter (R2), mirrors `tenantIdp.allowInsecureHttp`
└── app-config.service.spec.ts         # CHANGED — new getter's clamp-in-production case
```

**Structure Decision**: Standard NestJS-monorepo library split already used throughout this repo —
a new pure `libs/net-policy` (no NestJS, no I/O beyond `node:dns`/`node:http`/`node:https`, exactly
like the `libs/tenant-idp` code it's extracted from) consumed by both `libs/tenant-idp` (unchanged
public API) and `libs/integrations`/`apps/core-api`. No new app, no new NestJS module — the check is
a service-level addition to the existing `IntegrationsModule`.

## Complexity Tracking

*No entries — Constitution Check above is a clean PASS with no deviation to justify.*
