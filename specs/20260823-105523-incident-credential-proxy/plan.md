# Implementation Plan: Per-Incident Credential Proxy for War-Room Investigators

**Branch**: `20260823-105523-incident-credential-proxy` | **Date**: 2026-08-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260823-105523-incident-credential-proxy/spec.md`

## Summary

No investigator, human or AI agent, joined to a Landfall war room should ever hold a
direct credential to a connected integration; every proxied call should be short-lived,
task-scoped, attributed to both the human and the agent/tool that placed it, and scoped to
the war room's own lifecycle. **Verified against source** (`research.md`): Landfall already
has a working, tenant-isolated credential proxy (feature 002/046) that neither of the two
real investigator-facing surfaces — the Edge Bridge (`edge.controller.ts`) or the hosted
connector (`mcp-gateway.service.ts`) — currently reaches at all. This plan extends both
surfaces into the existing proxy, adds the one piece of machinery that's genuinely new
(incident-lifecycle-triggered grant revocation), and reuses the existing hash-chained audit
trail for blended human+agent attribution. No new credential-storage mechanism, no new
token scheme, no new datastore.

## Technical Context

**Language/Version**: TypeScript, NestJS (monorepo `apps/core-api`), matching the rest of the platform.
**Primary Dependencies**: `@landfall/signals` (plugin registry), `@landfall/persistence` (Prisma), `@landfall/observability` (`AuditService`), `@landfall/auth` (`verifyMcpAccessToken`), `@landfall/mcp-gateway` (tool catalog/dispatch), `jose` (existing JWT dependency) — no new package.
**Storage**: PostgreSQL via Prisma, RLS-enforced (`withTenant`) — one new lightweight table (`EdgeProxyGrant`) plus new columns/writers on the existing `McpGrant`/`AuditLogEntry` rows; no new datastore technology.
**Testing**: `pnpm test` (unit) + `pnpm nx run-many -t test:integration` (Testcontainers: Postgres, Redis, NATS, OpenFGA, MailHog) — same suite, new spec files, per repo convention.
**Target Platform**: Existing `core-api` NestJS service (Linux container, K8s-ready).
**Project Type**: Web service (monorepo backend feature — no new deployable app).
**Performance Goals**: Revocation observable within 60s of incident resolution (SC-003); proxied query latency bounded by the underlying provider call plus the registry's existing overhead (no new hop beyond one new route handler).
**Constraints**: Must not exceed the underlying connected integration's own grant (D6); must never expose credential material to a caller at any layer (FR-001, structurally guaranteed by the existing plugin registry).
**Scale/Scope**: Two new route/tool call sites, one new grant table, new audit action string, one new revocation listener — no new service, no new plugin.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

- **I. Buy/Adopt Over Build** — PASS. No infrastructure plumbing is being built; this
  composes four already-adopted/already-built pieces (`research.md` D7). No OSS evaluation
  needed because nothing new is being adopted.
- **II. Security & Multi-Tenant Isolation First** — PASS. Every new check defaults to deny
  (D6); tenant isolation is inherited unchanged from `TenantCredentialResolver`/RLS; secrets
  never leave the plugins' private fields (unchanged, D1).
- **III. Built for Scale & Statelessness** — PASS. No new stateful process; the one new
  table is a normal Prisma/Postgres row, and revocation is checked fresh per request
  (matching the existing `resolveScope` pattern), not cached in a way that would break
  multi-instance correctness.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. Access Events append to the
  existing hash-chained audit log (D4); every proxied action carries actor + target +
  outcome, satisfying the provenance requirement directly.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, and this feature is a direct
  implementation of this principle's own "access to external systems MUST be proxied,
  least-privilege, and auditable" clause. This feature covers reads; write/remediation
  stays behind the existing `propose_action` approval gate (`spec.md` Assumptions) —
  unchanged, not weakened.
- **VI. Monorepo & Framework Discipline** — PASS. New code lands in existing NestJS modules
  (`EdgeController`, the connector's tool catalog) using existing Guards/Interceptors; no
  new service, no new framework pattern.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan itself follows the SDD flow;
  `contracts/incident-signals-proxy.md` is the authoritative interface, kept in sync with
  implementation per Principle VII.
- **Integration requirements (Constitution v1.2.0/v1.4.0)** — **N/A, not a new
  integration.** This feature adds no new externally-facing provider; it changes *who* can
  reach already-connected integrations and *how* that access is scoped/audited. The four
  Integration DoD items (docs page, dynamic agent access, incident-triggering, architecture
  page) apply to `cloudwatch`/`datadog`/`grafana`/etc. themselves, not to this
  cross-cutting access-control feature. The existing "Integrations Architecture" docs page
  gets a documentation update describing the new proxy-scoping model as part of this
  feature's own polish work, but that is not the same requirement as adding a new
  integration.

No violations. **Complexity Tracking is empty** — nothing here requires justification
against a simpler alternative; the simpler alternative (extend what exists) *is* the design.

## Project Structure

### Documentation (this feature)

```text
specs/20260823-105523-incident-credential-proxy/
├── plan.md              # This file
├── research.md          # Phase 0 output — source-verified reuse/gap analysis
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── incident-signals-proxy.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── edge/
│   ├── edge.controller.ts        # + new POST .../edge/signals/query route
│   └── edge-proxy-grant.service.ts   # NEW — mint on join, revoke on leave/incident-resolve
├── mcp-gateway/
│   ├── mcp-gateway.service.ts    # resolveScope gains an "incident still open" check
│   └── incident-resolve-revocation.listener.ts  # NEW — revokes McpGrant rows on incident resolve
├── signals/
│   └── tenant-credential-resolver.ts   # UNCHANGED — new callers only
libs/
├── mcp-gateway/src/
│   ├── types.ts                  # McpScopeName gains 'signals:read'
│   └── tools.ts                  # + query_signals tool descriptor
├── signals/                      # UNCHANGED — registry/plugins untouched
├── observability/                # UNCHANGED — AuditService reused as-is
libs/persistence/prisma/
└── schema.prisma                 # + EdgeProxyGrant model; McpGrant/AuditLogEntry unchanged in shape
```

**Structure Decision**: Extends two existing modules (`apps/core-api/src/edge`,
`apps/core-api/src/mcp-gateway`) plus the shared `libs/mcp-gateway` tool catalog. No new
app, no new library. This mirrors how the last several integration features (Loki, Grafana,
Prometheus) landed — new plugin/route code inside existing modules, not new services.

## Complexity Tracking

*(empty — no Constitution Check violations to justify)*
