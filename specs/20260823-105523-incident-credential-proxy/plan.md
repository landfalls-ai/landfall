# Implementation Plan: Per-Incident Credential Proxy for War-Room Investigators

**Branch**: `20260823-105523-incident-credential-proxy` | **Date**: 2026-08-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260823-105523-incident-credential-proxy/spec.md`

**Revision note (2026-08-23)**: this plan was rewritten after the constitution's mandatory
senior design review (`research.md`'s revision note has the full findings). The original
draft's headline premise was wrong (an incident-scoped signals route already exists) and
one design decision was built on a table that doesn't exist. Both are corrected below. The
review also surfaced a real, currently-live authorization gap — independent of this
feature's own idea, but now this feature's job to close.

## Summary

No investigator, human or AI agent, joined to a Landfall war room should ever hold a
direct credential to a connected integration, and access should be scoped to the war
room's own lifecycle. **Verified against source**: Landfall already has a working,
tenant-isolated credential proxy (feature 002/046) *and* an incident-scoped route onto it
(`SignalsController`, feature 002 US2) — but that route is reachable today by any Edge
Bridge session, **including a war-room guest with no organization membership**, because
`PoliciesGuard`'s edge short-circuit matches this route's `:id` param and skips the
OpenFGA membership check entirely. This plan hardens that existing route (adds a real
per-investigator grant check, an incident-open check, blended attribution, and
timeline-visible denials) rather than adding a duplicate one, and adds the one piece of
machinery that's genuinely new: incident-lifecycle-triggered grant revocation. The hosted
connector surface (`query_signals` MCP tool) is explicitly deferred — its tool-result
redaction pipeline would reject or mangle real provider payloads, which is its own design
problem, not solvable as a side effect of this plan. See `research.md` for the full,
source-verified reasoning.

## Technical Context

**Language/Version**: TypeScript, NestJS (`apps/core-api`).
**Primary Dependencies**: `@landfall/signals` (unchanged, reused), `@landfall/persistence` (Prisma — one new table), `@landfall/observability` (`AuditService`, extended call site), `@landfall/auth` (`PoliciesGuard`, extended), `@landfall/edge-consolidation` (existing event-append mechanism, reused for the new denial timeline event) — no new package.
**Storage**: PostgreSQL via Prisma/RLS — one new table (`SignalsProxyGrant`); no schema change to `McpGrant`/`AuditLogEntry` beyond populating existing optional fields; `AuditLogEntrySchema` (contracts package) gains one optional field.
**Testing**: `pnpm test` + `pnpm nx run-many -t test:integration` (existing Testcontainers suite — Postgres, Redis, NATS, OpenFGA, MailHog).
**Target Platform**: Existing `core-api` NestJS service.
**Project Type**: Web service (monorepo backend feature — no new deployable app).
**Performance Goals**: Grant-liveness + incident-open checks add one indexed lookup + one status read per proxied call; revocation observable within 60s of resolution via the per-request check (SC-003), independent of whether the NATS defense-in-depth listener has run.
**Constraints**: Must not regress the existing route's multi-connection/management-account support (`connectionId`/`accountId`); must close the guest-bypass gap without breaking the existing edge short-circuit for the routes that legitimately rely on it (war-room chat/timeline contribution).
**Scale/Scope**: One route hardened (not duplicated), one new table, one extended audit call site + two new optional audit-read filters, one new timeline event type, one new NATS listener. No new service, no new plugin, no connector-surface change.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

- **I. Buy/Adopt Over Build** — PASS. Nothing new is built beyond one narrow table and one
  route hardening; the NATS subscription pattern, the audit log, and the plugin registry
  are all reused as-is.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this plan is itself a
  security fix: it closes a live default-allow gap (edge sessions bypassing OpenFGA
  membership on the signals-invoke route) rather than introducing one. Every new check
  defaults to deny.
- **III. Built for Scale & Statelessness** — PASS. New table is ordinary RLS-scoped Postgres;
  liveness is re-checked per request (no cross-instance cache-coherency assumption); the
  NATS listener follows the exact pattern two existing services already use.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. Access Events extend the
  existing hash-chained log via the existing `signal.invoke` action (no parallel log); a
  denial additionally becomes a first-class timeline event (FR-008), which the incident's
  event-sourced timeline already supports as its append mechanism.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS for the surface this plan
  touches (reads only). Write/remediation credentialing is explicitly **out of scope** and
  recorded as a known, pre-existing gap (`research.md` D8) — not silently assumed solved,
  and not weakened by this plan either way.
- **VI. Monorepo & Framework Discipline** — PASS. Extends an existing controller/service
  pair using existing Guards; no new service, no new framework pattern.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. `contracts/incident-signals-proxy.md`
  is the authoritative interface for the hardened route, kept in sync with implementation.
- **Integration requirements (Constitution v1.2.0/v1.4.0)** — items 1 and 3 (per-provider
  setup guide, incident-triggering) are **N/A**: no new provider is added. Item 2 (dynamic
  agent discovery) is satisfied **by construction**, not N/A: both the existing route this
  plan hardens and any future connector work route through the same `@landfall/signals`
  catalog with zero per-provider special-casing — stated explicitly here per review
  feedback rather than left implicit. Item 4 (the shared "Integrations Architecture" page)
  applies and is now `spec.md` FR-013, not left as unstructured "polish." Item 5 (v1.4.0,
  local runnability without real credentials) is satisfied for free: the hardened route
  reaches the same locally-composed Grafana/Loki/Prometheus services every other
  signals-based feature already documents.

**Known, explicitly deferred (not violations — recorded per the constitution's own
"known gap" pattern)**:
- The hosted connector's `query_signals` tool (`research.md` D4) — needs its own design
  for surviving the connector's redaction pipeline.
- Write/remediation credential scoping (`research.md` D8) — pre-existing gap, unrelated to
  this feature's own mechanism.
- The `landfalls-ai/landfall-cli` MCP tool wrapper for the hardened route — a sequenced
  follow-up PR in that repo, per the established two-PR rhythm (`CLAUDE.md`), tracked as a
  task in this feature but not delivered by this repo's PR alone.

No unjustified violations. **Complexity Tracking is empty.**

## Project Structure

### Documentation (this feature)

```text
specs/20260823-105523-incident-credential-proxy/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── incident-signals-proxy.md
└── tasks.md              # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── signals/
│   ├── signals.controller.ts     # + grant/incident-open checks ahead of existing invoke
│   ├── signals.service.ts        # recordInvoke gains agent/human blended metadata
│   └── signals-proxy-grant.service.ts   # NEW — mint on join, revoke on leave/incident-resolve
├── edge/
│   └── edge.controller.ts        # join/leave call into signals-proxy-grant.service.ts
libs/
├── auth/src/
│   └── policies.guard.ts         # UNCHANGED — the edge short-circuit stays; the new grant
│                                  #   check lives in the route handler, not the guard, so
│                                  #   routes that legitimately rely on the short-circuit
│                                  #   (chat/timeline contribution) are unaffected
├── observability/                # UNCHANGED — AuditService reused as-is
├── contracts/src/dto/
│   └── audit.ts                  # AuditLogEntrySchema + metadata (optional)
libs/persistence/prisma/
└── schema.prisma                 # + SignalsProxyGrant model; McpGrant/AuditLogEntry shape unchanged
```

**Structure Decision**: Extends the existing `apps/core-api/src/signals` module (the
correct owner — this is where `SignalsController`/`SignalsService` already live) plus a
small `edge` module touchpoint for grant mint/revoke on join/leave. No new app, no new
library, no connector-surface change.

## Complexity Tracking

*(empty — no Constitution Check violations to justify)*
