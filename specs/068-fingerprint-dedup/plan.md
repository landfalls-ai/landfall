# Implementation Plan: Fingerprint Dedup — Re-Firing Alert Attaches, Never Duplicates

**Branch**: `068-fingerprint-dedup` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/068-fingerprint-dedup/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #229 closes a real gap: `TriggersService.ingest()` — the shared core every automated
ingest path funnels through — opens a brand-new incident on every single call with zero dedup,
which is fine for PagerDuty (already protected by its own externalRef-based attach in
`PagerDutyWebhookService`) and Opsgenie (protected by `OpsgenieLinkService`), but leaves Datadog
and CloudWatch (the two sources that go through `normalizeAutomated` → `ingest()` directly)
completely unprotected — a flapping CloudWatch alarm opens one incident per alarm transition
today. This plan adds a deterministic, provider-native-identity fingerprint
(`sha256('<source>:<alarm-name-or-monitor-id>')`, computed in each per-source normalizer) plus a
new tenant-scoped index table, `alert_fingerprint_links` (mirroring `OpsgenieAlertLink`'s
"derived, droppable" status but, unlike it, upsertable — this feature's whole point is
supporting the closed→new-episode case Opsgenie's own table explicitly does not), and a
fingerprint-based attach-or-create step inside `ingest()` itself, locked the same way
`PagerDutyWebhookService.decide()` already locks its own decision. A re-fire is recorded as one
new, additive timeline event (`trigger.refired`) whose count IS the visible re-fire count — no
separate counter column to drift. PagerDuty and Opsgenie keep their own, more precise attach
mechanisms unchanged; they are extended only to also stamp the shared fingerprint field and bump
the same shared re-fire-count step, so the visible behavior (FR-005/FR-008) is identical across
every source without duplicating or replacing either already-shipped mechanism.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `node:crypto` (already used elsewhere in this codebase for SHA-256
hashing of ingest-token-family secrets) for the fingerprint hash — no new package.
**Storage**: PostgreSQL — one new table, `alert_fingerprint_links`, migration
`0030_alert_fingerprint_links` (or next-free at implementation time — research.md R6), RLS-
protected identically to `OpsgenieAlertLink` (migration `0029`).
**Testing**: Jest unit tests for the pure fingerprint-hash function and the attach-or-create
decision logic; a Testcontainers integration spec (`fingerprint-dedup.integration-spec.ts`)
proving the full lifecycle in contracts/fingerprint-dedup.md's "Shared invariant" list, run once
per source (Datadog, CloudWatch, PagerDuty, Opsgenie) per SC-002.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no new UI surface is required by
any acceptance criterion beyond FR-005/FR-007's "visible" requirement, satisfied by the existing
incident detail read surface gaining the derived count/link field.
**Performance Goals**: The attach lookup is a single indexed `(tenant_id, fingerprint)` query
(FR-009) — not a JSON-payload scan, per research.md R1's rejection of the PagerDuty-style
payload-query approach for this higher-volume, cross-source case.
**Constraints**: MUST NOT open a second incident for an open fingerprint (FR-004); MUST open a
new, linked incident when the fingerprint's prior incident is closed (FR-006/FR-007); MUST NOT
merge two different fingerprints (FR-002); MUST stay correct under concurrent multi-replica
re-fires (FR-010); MUST NOT degrade ingest latency for unrelated fingerprints under a burst
(FR-009/SC-005).
**Scale/Scope**: One new Prisma model + migration, one new small service
(`AlertFingerprintLinkService`, mirrors `OpsgenieLinkService`), one new timeline event type, small
additive changes to `normalize.ts` (two existing normalizer functions gain a `fingerprint`
computation), `TriggersService.ingest()` (the attach step), `PagerDutyWebhookService`/
`OpsgenieLinkService`'s open/linked branches (stamp fingerprint + bump count), and
`IncidentTriggeredPayloadSchema` (two new additive optional fields). Zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: `node:crypto` (already adopted) for hashing; no new locking,
  queueing, or dedup library — reuses the already-shipped `pg_advisory_xact_lock` pattern. PASS.
- **II. Security & Multi-Tenant Isolation First**: New table RLS-protected + explicit
  `tenant_id` predicates on every query (FR-011), identical posture to `OpsgenieAlertLink` and
  `PagerDutyWebhookService`'s own documented reasoning for why the explicit predicate matters even
  under RLS. No new credential or trust boundary. PASS.
- **III. Built for Scale & Statelessness**: The attach decision is a transaction-scoped advisory
  lock with the same documented, accepted residual as `PagerDutyWebhookService.decide()`
  (research.md R5) — no in-memory state, safe under multiple replicas. PASS.
- **IV. Event-Sourced Truth & Auditability**: One new timeline event type
  (`trigger.refired`) for a genuinely new fact ("this alert fired again") with no existing home,
  plus two additive optional fields on an existing payload — normal, expected event-sourcing
  usage per this principle (research.md R4), following the exact precedent
  `ExternalTriggerRef`/story #206 already set. The re-fire count is a fold, never a separately
  writable counter. PASS.
- **V. Human-in-the-Loop**: This feature never changes incident status — attaching a re-fire and
  linking a new episode to a prior one are both purely additive, informational writes; closing an
  incident remains exclusively a human action, unchanged. N/A / PASS.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS service + Prisma model inside the
  existing `apps/core-api/src/triggers/` directory and `libs/persistence`. No new deployable
  service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-011 and SC-001–SC-005 are each directly
  testable; the integration suite explicitly covers the multi-source parity requirement (SC-002)
  and the concurrent-replica requirement (SC-004), not just the single-source happy path. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/068-fingerprint-dedup/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── fingerprint-dedup.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                                    # MODIFY: add `model AlertFingerprintLink`
└── migrations/0030_alert_fingerprint_links/          # NEW: migration.sql (table + RLS)

libs/contracts/src/
└── trigger-events.ts                                 # MODIFY: TRIGGER_EVENT_TYPES.TRIGGER_REFIRED,
                                                        # TriggerRefiredPayloadSchema,
                                                        # IncidentTriggeredPayloadSchema gains
                                                        # `fingerprint` + `previousIncidentId`

libs/triggers/src/
└── fingerprint.ts                                    # NEW: pure sha256 fingerprint helper

apps/core-api/src/triggers/
├── normalize.ts                                       # MODIFY: normalizeCloudWatch/normalizeDatadog
│                                                        # compute + attach `fingerprint`
├── normalizePagerDutyTrigger (same file)               # MODIFY: computes + attaches `fingerprint`
├── alert-fingerprint-link.service.ts                   # NEW: mirrors opsgenie-link.service.ts
├── triggers.service.ts                                 # MODIFY: ingest() attach-or-create step,
│                                                        # bumpRefireCount()
├── pagerduty.service.ts                                # MODIFY: stamp fingerprint, call
│                                                        # bumpRefireCount() on `linked`
├── opsgenie-link.service.ts / wherever OG dispatch      # MODIFY: same, for Opsgenie's attach branch
└── triggers.types.ts                                   # MODIFY: NormalizedTrigger gains
                                                          # `fingerprint?: string`

apps/core-api/test/integration/
└── fingerprint-dedup.integration-spec.ts               # NEW
```

**Structure Decision**: Single project (NestJS monorepo). Entirely additive changes inside the
existing `apps/core-api/src/triggers/` directory plus one new Prisma migration and one small
addition to `libs/triggers`/`libs/contracts`. No new deployable app, no new npm dependency.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
