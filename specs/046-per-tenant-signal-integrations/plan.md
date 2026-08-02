# Implementation Plan: Per-Tenant Signal Integrations

**Branch**: `046-per-tenant-signal-integrations` | **Date**: 2026-08-02 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/046-per-tenant-signal-integrations/spec.md`

## Summary

Every telemetry read in Landfall today resolves its credentials from **one process-wide
`AppConfigService.aws` / `.datadog`**, because `createPluginRegistry({aws, datadog})` is invoked
from three module-scope singletons. Organization A and organization B read the same AWS account.

The load-bearing change is a **substitution at the DI provider, not a threading exercise**.
`PluginRegistry.invoke(source, operation, params, ctx)` already takes a `TenantContext`, and every
production read path already passes a real `ctx.tenantId`. So we replace the singleton bound to the
`PluginRegistry` DI token with a `TenantPluginRegistry` that resolves the credentialed plugin
**inside `invoke()`, from `ctx.tenantId`**, against feature 041's `integration_configs` +
`SecretsBackend`. Nothing downstream changes. That is what makes SC-010 hold: `verification.service`,
`chat-reaction.service`, `live-metrics.service`, `watcher.service` and `libs/dashboard-engine`'s
`SignalsDataProxy` all become per-organization without one line of bespoke wiring, because none of
them ever constructed a registry — they were handed one.

Around that core sit six supporting slices:

1. **AWS as a configurable provider** (US2) — an eleventh `IntegrationAdapter` (`aws`), with both
   credential styles (static keys / assumed role), verified against STS at save time.
2. **Multiple connections per provider** (FR-021) — migration `0022_integration_connections` widens
   `integration_configs`' unique key to `(tenantId, integrationId, connectionId)` and adds a human
   label; `secretRef()` gains a connection discriminator that is **backwards-compatible by
   construction** so no existing secret is renamed or orphaned.
3. **Deterministic, fail-closed connection resolution** (FR-023) — a pure function with four
   outcomes and no default-connection column.
4. **The capability set follows configuration** (FR-033/034) — `listPlugins()` becomes per-tenant;
   an unconfigured source is never offered to the agent, the UI, or SLO definitions.
5. **The capability token** (FR-030, FR-035–FR-041) — widget code receives a short-lived,
   audience-bound token naming `(org, integration, connection)` as **claims**; it calls Landfall,
   Landfall calls the provider. `sandbox-worker` loses its `PluginRegistry` entirely.
6. **The guided demo stops being a special case** (FR-013/016) — a newly created organization is
   seeded with an ordinary `aws` connection pointed at the LocalStack sandbox. No second registry,
   no `isSynthetic`, no `config.demoAws`.

## Technical Context

**Language/Version**: TypeScript 5.9 / Node 22
**Primary Dependencies**: NestJS 10, Prisma 6, `@aws-sdk/client-cloudwatch{,-logs}`,
`@aws-sdk/client-sts` (**new** — the only new dependency; see research.md D3), `@datadog/datadog-api-client`
**Storage**: PostgreSQL (`integration_configs`, RLS-protected via `withTenant`); secret **values** in
the 041 `SecretsBackend` port (`AwsSecretsManagerBackend` → LocalStack in dev/CI). **Never Postgres.**
**Testing**: Jest unit (`pnpm nx run-many -t test`), Testcontainers integration (`-t test:integration`)
**Target Platform**: Linux server (core-api, sandbox-worker)
**Project Type**: NestJS monorepo (pnpm + Nx)
**Performance Goals**: credential resolution adds **≤1 secret-store round trip per 60s** per
`(tenantId, integrationId, connectionId)`; a cache hit is an in-process `Map` lookup (FR-010).
**Constraints**: no plaintext credential in Redis or Postgres; no env-sourced tenant credential
anywhere (FR-028/029); sandbox has no credential, no DB, no cloud egress (FR-040).
**Scale/Scope**: ~11 providers × N connections per organization; unbounded organizations.

## Constitution Check

*GATE: passed before Phase 0; re-checked after Phase 1 design.*

| Principle | Assessment |
|---|---|
| **I. Buy/adopt over build** | PASS. No new infrastructure is built. Secret storage stays 041's adopted `SecretsBackend` port over AWS Secrets Manager; credential verification uses AWS's own STS rather than a bespoke probe; the cache is a plain in-process `Map` (deliberately **not** a new component — see below). |
| **II. Security & multi-tenant isolation first** | **This feature exists to satisfy it.** It closes a live cross-tenant read: today two organizations share one AWS account. Resolution is keyed by the tenant already in context, read through `withTenant` so RLS applies, and the cache key includes `tenantId` so no hit can cross an organization. Credentials never enter Postgres (FR-032) and never come from the environment (FR-028). The capability token is audience-bound and claims-based (FR-036/037). |
| **III. Scale & statelessness** | PASS with a **recorded, bounded exception**: the 60-second credential cache is per-process state. It is *correctness-neutral* — a cold process resolves from the durable store, so any instance can serve any request; the cache only removes a round trip. FR-010 requires it be in-process precisely so plaintext cloud credentials do **not** land in shared Redis. |
| **IV. Event-sourced truth & audit** | PASS. No incident data is stored. `signal.invoke` audit records continue and now identify the connection (FR-020). Every widget data fetch is audited (FR-041). Integration config mutations remain covered by the global `AuditInterceptor`. |
| **V. Human-in-the-loop** | PASS. Everything here is read-only telemetry. No write/state-changing provider operation is added; the AWS plugin imports read commands only. Credential *configuration* is an admin action behind `PoliciesGuard`. |
| **VI. Monorepo & NestJS discipline** | PASS. Pure libs (`libs/integrations`, `libs/signals`) stay pure; the tenant-resolving registry is a Nest provider bound to the existing `PluginRegistry` token; rate limiting uses `@nestjs/throttler`. |
| **VII. Spec-driven, test-backed** | PASS. Isolation is proven **at the outbound AWS SDK boundary** (SC-001/SC-011/SC-015), not by inspecting configuration; the env-credential ban and the sandbox's lack of credentials are asserted **statically** (SC-013/SC-021). |

### Complexity Tracking

| Violation | Why needed | Simpler alternative rejected because |
|---|---|---|
| Per-process credential cache (Principle III's "no local state") | FR-010: agent runs, widget refreshes and watcher polls make credential resolution a hot path; 041's no-cache premise is explicitly invalidated by this feature. | **Redis** was the obvious adopt-don't-build answer and is deployed — and is rejected by FR-010 by name: the shared store holds no plaintext tenant cloud credentials today, and this must not be the change that puts them there. **No cache** was rejected because it puts a secret-manager round trip on every metric refresh during an incident. |

## Project Structure

### Documentation (this feature)

```text
specs/046-per-tenant-signal-integrations/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions D1..D12
├── data-model.md        # Phase 1 — migration 0022 + secret namespace
├── quickstart.md        # Phase 1 — how to verify, and what a human must still do
├── contracts/
│   ├── connection-resolution.md   # FR-023's four outcomes
│   └── widget-capability-token.md # FR-030/035–041
└── tasks.md             # Phase 2 (/speckit.tasks)
```

### Source code

```text
libs/integrations/src/
├── aws-adapter.ts              # NEW — the 11th provider; STS-verified, two credential styles
├── connection-resolver.ts      # NEW — FR-023, pure, four outcomes
├── config-store.ts             # CHANGED — connectionId + label on the port; get()/remove() take a connection
└── types.ts                    # CHANGED — AwsConnectionConfig shape

libs/signals/src/
├── plugins/cloudwatch/cloudwatch.plugin.ts  # CHANGED — accepts an assumed-role credential provider
└── model/raw.ts                             # CHANGED — TenantContext gains optional connectionId

apps/core-api/src/
├── integrations/
│   ├── prisma-config-store.ts        # CHANGED — connection-aware; legacy-compatible secretRef
│   ├── secrets-backend.port.ts       # CHANGED — secretRef(tenantId, integrationId, connectionId)
│   ├── integrations.service.ts       # CHANGED — AWS registered; verify-before-save; connection CRUD
│   └── integrations.controller.ts    # CHANGED — connection-scoped routes (additive)
├── signals/
│   ├── tenant-credential-resolver.ts # NEW — the ONE place credentials become a plugin (FR-003)
│   ├── tenant-plugin-registry.ts     # NEW — the DI substitution; list() is loud, listFor() is per-org
│   ├── tenant-signals.module.ts      # NEW — exports the PluginRegistry token for every consumer
│   ├── signals.service.ts            # CHANGED — listPlugins(tenantId)
│   └── signals.module.ts             # CHANGED — no createPluginRegistry from config
├── widget-data/                      # NEW — the capability-token endpoint (FR-030/035–041)
│   ├── widget-token.service.ts
│   ├── widget-data.controller.ts
│   └── widget-data.module.ts
├── dashboards/dashboards.module.ts   # CHANGED — imports TenantSignalsModule instead of building one
└── demo/demo-seed.service.ts         # CHANGED — seeds an ordinary AWS connection (FR-013)

apps/sandbox-worker/src/sandbox/
├── sandbox.module.ts                 # CHANGED — NO PluginRegistry, NO AppConfigService creds
└── capability-token-proxy.ts         # NEW — DataProxy over HTTPS to Landfall (FR-040)
```

**Structure Decision**: no new app and no new library. Provider adapters belong in the existing
`libs/integrations`; the tenant-resolving registry belongs in `apps/core-api/src/signals` because it
needs Nest DI, Prisma and the `SecretsBackend` — deliberately **not** in `libs/signals`, which must
stay a pure, dependency-light lib. `libs/signals`' own `createPluginRegistry` is kept and narrowed to
what it always claimed to be: "the only place raw credentials are read" (FR-003) — it is now called
once per `(tenant, connection)` instead of once per process.

## Key design decisions (detail in research.md)

- **D1 — the substitution point.** `TenantPluginRegistry extends PluginRegistry`, bound to the
  `PluginRegistry` DI token. Subclassing (not a new token) is what makes SC-010 hold without touching
  five consumers. Inherited `list()` is **overridden to throw**, so a residual non-tenant caller is a
  loud failure rather than a silently empty capability list.
- **D2 — how a caller names a connection.** `TenantContext` gains an optional `connectionId`. This is
  the minimum addition that lets a widget descriptor name its connection (FR-035) while leaving
  `PluginRegistry`'s method signatures untouched, as the spec's Assumptions require.
- **D4 — legacy-compatible secret namespace.** `secretRef(t, i, 'default')` returns the **exact
  legacy path**; any other connection id appends `/{connectionId}`. Existing secrets are neither
  renamed nor orphaned (FR-025/SC-012), and no data migration touches the secret manager.
- **D6 — `config.demoAws` is deleted and its role narrowed.** The sandbox endpoint survives as
  `config.demoSandbox` — **platform** configuration (FR-029 explicitly keeps SSM for that), read
  exactly once, at organization creation, to *write* an ordinary tenant AWS connection. It is not a
  credential source and is unreachable from any read path. The `DEMO_AWS_*` env var names are kept so
  no `deploy/` change is needed.

## What this plan deliberately does not do

- It does not rework `PluginRegistry` or the `SourcePlugin` interface (spec: Out of Scope).
- It does not add a Vault `SecretsBackend` adapter, or purge a deleted organization's secrets.
- It does not backfill existing organizations from the env-level AWS account (FR-018, resolved).
- It does not touch `remediation.service.ts` (writes — a different trust decision).
- It does not touch `apps/web`, `apps/core-api/src/auth/`, `onboarding/` or `tenant-idp/` — a
  concurrent feature owns those. Consequence recorded honestly: FR-042b's "visible **on the widget**"
  is delivered as far as the **API contract** (the render response and the durable descriptor carry
  the resolved connection label); painting it in the React widget chrome is left to that lane.
