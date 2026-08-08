# Implementation Plan: Opsgenie Action Webhook Inbound

**Branch**: `052-opsgenie-webhook-ingest` | **Date**: 2026-08-07 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/052-opsgenie-webhook-ingest/spec.md`

## Summary

Give Opsgenie a landing spot on the trigger gateway: a new public endpoint, `POST
/triggers/opsgenie`, accepts Opsgenie's alert action webhook (Create / Acknowledge / Close /
anything else Opsgenie sends, since a single webhook integration cannot subscribe to a subset of
action types), authenticates it with a **per-organization shared secret** presented in a custom
header, normalizes the payload into the existing `CanonicalTrigger` shape, and routes it through
the **same** `TriggersService` incident-creation core every other automated trigger source already
uses. A new, small `OpsgenieAlertLink` table (tenant-scoped, unique on `(tenantId,
opsgenieAlertId)`) is the only new durable state: it is what lets a later Acknowledge/Close for an
alert Landfall has already seen find the right incident instead of guessing or duplicating.

This plan deliberately mirrors two things already in the repo rather than inventing new
mechanisms: **feature 040's public-endpoint posture** (cost-ascending checks, byte-identical
rejections, no bearer token in a URL/log, never a 5xx that would trigger Opsgenie's own retry
storm for anything short of real Landfall unavailability) for the endpoint's security shape, and
the **existing `IngestTokenGuard` pattern** (SHA-256 hash of a presented secret, matched against a
per-organization stored hash) for the authentication mechanism itself — extended to a
**per-provider** column (`Organization.opsgenieWebhookSecretHash`) rather than reusing the generic
`triggerIngestTokenHash`, because that token is already a distinct credential with its own
issue/rotate lifecycle (`POST /o/:slug/triggers/ingest-token`) serving a different caller (an
operator's own scripts, not Opsgenie).

Sibling story #206 (PagerDuty Webhooks v3) is running in parallel under the same epic (#189) with
its own task breakdown (#237 signature verification, #238 payload normalizer); this plan does not
depend on #206's implementation landing first, but it does reuse the same shared vocabulary
addition (a new `TriggerSource` enum member) so the two do not each invent a different name for
"how did this webhook authenticate."

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js 20, NestJS 11 (`apps/core-api`).
**Primary Dependencies**: `node:crypto` (`createHash`, mirroring `IngestTokenGuard` — no new
signing/HMAC library needed since the mechanism is a shared-secret header comparison, not a
computed signature), `@nestjs/throttler` (already used by the trigger gateway and `selfmon`),
Prisma (existing ORM).
**Storage**: PostgreSQL, via the existing tenant-isolated (RLS) Prisma schema. One new table
(`OpsgenieAlertLink`), one new nullable column on `Organization`.
**Testing**: Jest unit tests for the normalizer (pure function, fixture-based, mirroring
`normalize.spec.ts`); a Testcontainers integration spec for the endpoint itself
(`opsgenie-ingest.integration-spec.ts`, mirroring `selfmon-ingest.integration-spec.ts`) covering
Create/attach/Ack/Close/reject paths. Story #208 ("Ingest hardening") owns the **cross-provider**
replay/flood/bad-signature battery shared with PagerDuty; this feature's own integration spec
covers Opsgenie-specific behavior (region handling, action-type dispatch, alert-link dedup) so it
is independently verifiable before #208 lands.
**Target Platform**: `core-api` (Linux container, existing deploy path — no new service).
**Project Type**: Web service (NestJS monorepo app + shared libs) — extends an existing module,
adds no new deployable.
**Performance Goals**: SC-001's 5-second end-to-end budget is dominated by the existing incident
create + two-event append path (already sub-second in production); the new work (secret-hash
comparison, one indexed link-table lookup) adds negligible overhead.
**Constraints**: Endpoint MUST NOT 5xx for an authentic-but-unprocessable Opsgenie payload (mirrors
feature 040's SNS-retry-storm avoidance — Opsgenie's own webhook delivery retries on non-2xx).
Rejections MUST be byte-identical in shape regardless of cause (FR-003). Cheap checks (secret
comparison) MUST run before any DB read (SC-004).
**Scale/Scope**: One new controller endpoint, one new guard, one new normalizer function, one new
Prisma model, two new timeline event types. No new deployable service, no new external dependency.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No infrastructure plumbing is being built: this is product
  surface (an incident-ingest adapter for one more provider), exactly the kind of work Principle I
  says IS Landfall's core to build. No new library is introduced.
- **II. Security & Multi-Tenant Isolation** — PASS. The webhook authenticates to exactly one
  organization (the secret is resolved to a tenant, mirroring `IngestTokenGuard`); no request can
  act cross-tenant. Default-deny: an organization with no configured secret rejects every request
  the same way an org with a wrong secret does (FR-002/edge case in spec.md). The secret is stored
  hashed, never in plaintext, consistent with `triggerIngestTokenHash`.
- **III. Built for Scale & Statelessness** — PASS. The endpoint is stateless (no in-process
  session); the alert-link table is ordinary tenant-scoped Postgres state reachable from any
  replica. No single-node assumption.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. Every outcome (incident opened,
  incident attached, Ack/Close recorded, rejection) lands on the append-only timeline or the
  existing audit log; nothing is a side-mutation outside that log. New timeline events carry
  `ingest: 'opsgenie'` provenance (mirroring the existing `ingest` discriminator).
  **Deviation flagged and justified below**: an out-of-band Postgres table (`OpsgenieAlertLink`)
  is the dedup key, not the timeline itself — see Complexity Tracking.
- **V. Human-in-the-Loop** — PASS. This feature only ever *appends* incident/timeline state from
  an external system's report; it performs no state-changing action against any external system
  and does not touch Landfall's own incident *resolution* status (FR-008 explicitly keeps
  resolution a human decision). Nothing here needs an approval gate because nothing here writes
  outward.
- **VI. Monorepo & Framework Discipline** — PASS. Extends the existing `apps/core-api/src/triggers`
  NestJS module with a Guard + Controller + a small service method, following the exact shape of
  `IngestTokenGuard`/`TriggerIngestController`/`TriggersService`. No new app, no new framework.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → clarify → plan →
  tasks; contracts are documented below; the endpoint is Testcontainers-tested per the Testing
  section above.

No unjustified violations. One deviation is recorded in Complexity Tracking (dedup-key storage
choice) because it is a genuine, if narrow, departure from "the timeline is the whole source of
truth" that is worth naming explicitly rather than leaving implicit.

## Project Structure

### Documentation (this feature)

```text
specs/052-opsgenie-webhook-ingest/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── opsgenie-webhook.md
└── tasks.md              # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
apps/core-api/src/triggers/
├── opsgenie-webhook.guard.ts        # NEW — per-org shared-secret auth (mirrors ingest-token.guard.ts)
├── opsgenie-webhook.controller.ts   # NEW — POST /triggers/opsgenie
├── opsgenie-link.service.ts         # NEW — OpsgenieAlertLink read/write + open-or-attach/append-only logic
├── triggers.module.ts               # EDIT — register the new guard/controller/service
├── normalize.ts                     # EDIT — normalizeOpsgenie(...)
└── triggers.types.ts                # EDIT if the NormalizedTrigger shape needs an opsgenie variant

libs/contracts/src/
└── trigger-events.ts                # EDIT — add 'opsgenie' to TriggerSourceSchema and to the
                                      #        IncidentTriggeredPayload `ingest` enum; add
                                      #        OPSGENIE_ACKNOWLEDGED / OPSGENIE_CLOSED event types
                                      #        + their payload schemas

libs/persistence/prisma/
├── schema.prisma                    # EDIT — Organization.opsgenieWebhookSecretHash,
                                      #        new model OpsgenieAlertLink
└── migrations/<timestamp>_opsgenie_alert_link/
    └── migration.sql                # NEW — additive: one column, one table, both nullable/optional

apps/core-api/test/integration/
└── opsgenie-ingest.integration-spec.ts   # NEW
```

**Structure Decision**: No new app or library. Everything lives inside the existing
`apps/core-api/src/triggers` module (same module that already hosts the Datadog/CloudWatch
ingest path and the feature-011 multi-source normalizers), plus the shared `libs/contracts` event
vocabulary and one additive Prisma migration. This is the minimum-footprint shape consistent with
how PagerDuty's sibling story (#206) is also being built — one module, extended, not duplicated.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|---------------------------------------|
| A Postgres table (`OpsgenieAlertLink`) is consulted to decide open-vs-attach and to find the target incident for Ack/Close, rather than deriving that answer purely by replaying the timeline | Replaying every tenant's timeline (or even every OPEN incident's timeline) on every inbound webhook to find "which incident, if any, already has an `incident.triggered` event whose payload names this Opsgenie alert id" is an unbounded, unindexed scan with no natural cutoff — the timeline has no index on an arbitrary field buried in a JSON payload. A dedicated, uniquely-indexed link row is the same shape of read-model exception the codebase already accepts for `IncidentMetrics` ("NOT a source of truth... may be dropped and rebuilt at any time") | Rejected: adding a generic `externalAlertId` JSON-indexed lookup across all timeline payloads was considered and rejected as solving a much bigger problem (arbitrary provenance search) than this feature needs, for a cost this feature doesn't have to pay. The link row is intentionally reconstructable — it can be rebuilt from the timeline's own `incident.triggered.rawSummary`/payload if ever lost, so it stays a derived index, not new source-of-truth, matching the `IncidentMetrics` precedent this repo already ratified. |
