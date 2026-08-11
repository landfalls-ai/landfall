# Implementation Plan: Enforce the SSRF address policy on admin-supplied provider URLs

**Branch**: `107-url-boundary-validation` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-url-boundary-validation/spec.md` (GitHub issue #332, epic #331)

## Summary

Three registered integration adapters (`aws-adapter.ts:endpoint`, `datadog-adapter.ts:apiBase`, `mock-adapter.ts:baseUrl`) declare a config field `type: 'url'`, and nothing between the wizard and the network client validates that value — `validateConfig` (`libs/integrations/src/validate.ts`) only checks required-ness. This plan closes that gap by reusing feature 043's already-proven, already-hardened address-classification policy (`classifyAddress`/`classifyHostname` in `libs/tenant-idp/src/ip-policy.ts`) at the one real chokepoint both write surfaces already share: `IntegrationsService.configure()` and `IntegrationsService.healthCheck()` (called by the controller's `:id/configure` and `:id/health-check` routes). The guarded set of fields is discovered from each registered adapter's own `configSchema` at startup, not hand-enumerated, so a future adapter's `type: 'url'` field is covered without a corresponding guard change. The address-classification code itself (`ip-policy.ts` + the classification half of `safe-fetch.ts`) is extracted from `libs/tenant-idp` into a new, small, dependency-free shared library, `libs/net-guard`, so `libs/integrations` does not import a library shaped for OIDC identity to reach a general network-address utility — `libs/tenant-idp` becomes a consumer of `libs/net-guard`, not the other way around, keeping exactly one implementation of the policy in the tree.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api` and `libs/*`
**Primary Dependencies**: None new. Reuses `node:dns` (already used by `libs/tenant-idp/src/safe-fetch.ts`) for hostname resolution; no HTTP client library added.
**Storage**: N/A — no schema change, no migration. Existing `ConfigStore`/`IntegrationConfig` persistence is unchanged; this feature only adds a validation step before a write that already exists.
**Testing**: Jest unit tests (`libs/net-guard`, `libs/integrations`), Jest unit/integration tests for `apps/core-api/src/integrations/` (existing Testcontainers integration harness where relevant).
**Target Platform**: `core-api` (NestJS service), server-side only — no frontend change.
**Project Type**: Backend library + service change (monorepo `libs/` + `apps/core-api`).
**Performance Goals**: N/A beyond "no perceptible latency added to `configure`/`health-check`" — address classification is synchronous and CPU-only; DNS resolution for a hostname field is a single lookup already on the request's critical path in spirit (feature 043's `resolveAndValidate` already does the equivalent for tenant-IdP endpoints with no reported latency concern).
**Constraints**: Zero new runtime dependency (Principle I — the constitution and the epic itself already record why a third-party SSRF filter was evaluated and rejected for feature 043; re-litigating that here would put a second, weaker filter in the tree). Zero new database migration. Exactly one address-policy implementation must exist when this closes (epic success criterion).
**Scale/Scope**: Three currently-registered `type: 'url'` fields (`aws-adapter.ts:endpoint`, `datadog-adapter.ts:apiBase`, `mock-adapter.ts:baseUrl`); the mechanism is schema-driven so it scales to any future adapter with no code change to the guard itself.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)** — PASS. No new infrastructure is built: the address-classification policy is *reused verbatim* from feature 043, which already recorded (and this plan does not re-open) why the two closest third-party libraries (`ssrf-req-filter`, `request-filtering-agent`) were evaluated and rejected for not re-validating redirect hops or pinning the resolved address. This feature's own contribution is wiring, not a new control.
- **Principle II (Security & Multi-Tenant Isolation First)** — PASS, and this feature is itself a direct instance of the principle: it closes a server-side-request-forgery gap that lets an authenticated org admin (a customer, not an operator) direct `core-api`'s own network position at internal infrastructure. Fail-closed throughout (an unparseable address, a DNS failure, and a policy refusal are all refusals, never a pass-through).
- **Principle III (Built for Scale & Statelessness)** — PASS. The classifier is a pure, I/O-free function; the one I/O step (DNS resolution for a non-literal hostname) is stateless and per-request, with no new shared/cached state introduced beyond what `resolveAndValidate` already does today for tenant-IdP.
- **Principle IV (Event-Sourced Truth)** — N/A. This feature does not touch incident timeline state; `IntegrationConfig` is ordinary tenant-scoped configuration, not event-sourced, and remains so.
- **Principle V (Human-in-the-Loop)** — N/A. No state-changing *incident* action is involved; this is a validation gate on an admin-configuration write, already itself a deliberate, authenticated human action.
- **Principle VI (Monorepo & Framework Discipline)** — PASS. New code lives in `libs/net-guard` (a standard Nx library, same shape as every other `libs/*`) and small additive changes inside `libs/integrations` + `apps/core-api/src/integrations/`. No new app, no new service.
- **Principle VII (Spec-Driven, Test-Backed Delivery)** — PASS. This plan is itself an SDD artifact; the tasks phase will require unit coverage for the classifier reuse and the schema-driven discovery, plus a regression test that dev/CI's existing LocalStack/mock-Datadog flows are unaffected (spec SC-003/FR-009).
- **Constitution v1.1.0 "Integration documentation" gate** — N/A. This feature does not add or materially change what a customer configures for an existing integration (no new field, no new provider); it only makes existing fields' server-side handling correct. No docs-site FR is required.

No Complexity Tracking entries are needed — no principle is bent, only a new small library (permitted, not a deviation) and an additive service-layer check.

## Project Structure

### Documentation (this feature)

```text
specs/107-url-boundary-validation/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   └── url-validation.md
├── quickstart.md         # Phase 1 output
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
libs/
├── net-guard/                          # NEW — extracted from libs/tenant-idp
│   ├── src/
│   │   ├── ip-policy.ts                # moved verbatim from libs/tenant-idp/src/ip-policy.ts
│   │   ├── resolve-and-validate.ts     # extracted from libs/tenant-idp/src/safe-fetch.ts (the
│   │   │                               #   classification+resolution half; the HTTP-transport
│   │   │                               #   half of safe-fetch.ts stays in tenant-idp for now —
│   │   │                               #   out of scope here, see research.md Decision 2)
│   │   └── index.ts
│   ├── package.json                    # @landfall/net-guard, zero dependencies
│   ├── project.json
│   ├── tsconfig.lib.json / tsconfig.spec.json
│   └── jest.config.ts
│
├── tenant-idp/
│   └── src/
│       ├── ip-policy.ts                # DELETED — re-exported from @landfall/net-guard for
│       │                               #   any external importer, so nothing outside this repo's
│       │                               #   own tree breaks (none exists, but keeps the seam clean)
│       └── safe-fetch.ts               # imports resolveAndValidate from @landfall/net-guard
│                                       #   instead of defining it locally; safeFetch()'s HTTP
│                                       #   transport (connectAndRead, redirect loop) is unchanged
│
├── integrations/
│   └── src/
│       ├── url-field-guard.ts          # NEW — discovers type:'url' fields from a schema,
│       │                               #   validates a config's values against them via
│       │                               #   @landfall/net-guard, returns a typed refusal/ok result
│       ├── validate.ts                 # UNCHANGED — stays pure/I-O-free (FR-010)
│       ├── registry.ts                 # small additive change: describe() already exposes
│       │                               #   configSchema per adapter; url-field-guard consumes it
│       └── types.ts                    # UNCHANGED
│
apps/core-api/src/integrations/
├── integrations.service.ts             # configure() and healthCheck() each call the new guard
│                                       #   before persisting / before running verify()
├── integrations.controller.ts          # UNCHANGED (both existing routes already funnel through
│                                       #   the service methods above)
└── integrations.module.ts              # wires AppConfigService-derived allowInsecureHttp flag
                                       #   into the guard (or an equivalent DI-free config read)
```

**Structure Decision**: Extend the existing `libs/integrations` + `apps/core-api/src/integrations/` surfaces (Option 1 — single monorepo project, no new app). The one structural addition is `libs/net-guard`, justified in Constitution Check above and detailed in `research.md` Decision 1 — it is a refactor-extraction of already-proven code, not new infrastructure.

## Complexity Tracking

*No entries — Constitution Check passed with no violations.*
