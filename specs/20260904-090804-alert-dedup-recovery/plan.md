# Implementation Plan: Alert Dedup and Recovery for Datadog and CloudWatch

**Branch**: `20260904-090804-alert-dedup-recovery` | **Date**: 2026-09-04 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260904-090804-alert-dedup-recovery/spec.md`

## Summary

Datadog and CloudWatch deliveries get an alert identity and a kind at normalization, and the
ingest decision becomes open / attach / record / ignore instead of always open. The mechanisms are
the ones the codebase already uses for Alertmanager (identity on the trigger entry, JSONB lookup)
and PagerDuty (advisory lock around the decision, follow-up append with retry, no automatic
status change). Two new timeline events render in chat, on the Status page and in the record; the
docs carry the identity fields; a one-time script archives the operator organization's duplicates.
Research is in [research.md](research.md), verified against the source.

## Technical Context

**Language/Version**: TypeScript 5.6 on Node 22; NestJS core-api (and the `trigger-ingest` deployable that imports the same `TriggersModule`)
**Primary Dependencies**: Prisma/Postgres (JSONB path query, `pg_advisory_xact_lock`), zod contracts, React SPA and docs
**Storage**: existing `timeline_events` and `incidents` tables; no migration
**Testing**: Jest unit, Testcontainers integration (`trigger*.integration-spec.ts`), Playwright stubbed e2e
**Target Platform**: unchanged
**Project Type**: monorepo web application
**Performance Goals**: one extra indexed JSONB lookup and one advisory lock per Datadog/CloudWatch delivery; other sources unaffected
**Constraints**: no change to the public route, token or documented body shapes beyond additive fields; a provider's recovery never resolves a room (Principle V precedent in `pagerduty.service.ts`)
**Scale/Scope**: about 18 files: normalizer + types, service decision, controller status, contracts, two renderers, Status page, scribe, three docs pages, tests, one maintenance script

## Constitution Check

- **I. Buy over build**: PASS. No new dependency; Postgres advisory locks and JSONB paths already in use.
- **II. Security and tenant isolation**: PASS. The lookup carries the explicit `tenant_id` predicate plus RLS through `withTenant`, like the Alertmanager lookup; attach never bypasses `IngestTokenGuard`; the cleanup acts through the human-only append route as the operator.
- **III. Scale**: PASS. Serialization is per `(tenant, alert identity)`, not global.
- **IV. Event-sourced truth**: PASS. Identity and follow-ups are timeline events; the open-room decision is a fold over them plus the incident status projection.
- **V. Agents suggest, humans apply (v2.0.0)**: PASS. Nothing here executes or resolves; recovery is recorded, resolution stays human.
- **VI. Monorepo and NestJS**: PASS. Same module, same guards.
- **VII. Test-backed**: PASS. Unit decision table, integration spec on the real route, e2e for rendering.
- **Integration definition of done (v1.2.0)**: this changes the triggering behavior of two existing integrations, so their docs pages and the architecture page change with it (FR-011).

**Post-design re-check**: unchanged after Phase 1; the design adds no endpoint, table or dependency.

## Project Structure

### Documentation (this feature)

```text
specs/20260904-090804-alert-dedup-recovery/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/ingest-outcomes.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
libs/contracts/src/trigger-events.ts               # MODIFIED: TRIGGER_EVENT_TYPES + payload schemas for trigger.repeated / trigger.recovered; TriggerResult.outcome/reason
apps/core-api/src/triggers/triggers.types.ts        # MODIFIED: NormalizedTrigger.externalRef?, kind?
apps/core-api/src/triggers/normalize.ts             # MODIFIED: Datadog + CloudWatch identity, deliveryId, kind (sha256 via node:crypto)
apps/core-api/src/triggers/normalize-datadog.spec.ts, normalize-cloudwatch.spec.ts   # NEW
apps/core-api/src/triggers/triggers.service.ts      # MODIFIED: ingestAutomated decision (lock, open-room lookup, replay, append); shared appendAtNextSeq
apps/core-api/src/triggers/triggers.service.dedup.spec.ts   # NEW (fake incidents/prisma, decision table)
apps/core-api/src/triggers/triggers.controller.ts   # MODIFIED: 201 opened / 200 otherwise via passthrough response
apps/core-api/src/triggers/pagerduty.service.ts     # MODIFIED: uses the shared appendAtNextSeq (behavior identical)
apps/core-api/src/triggers/resolve.ts               # MODIFIED: the `state=OK` sev4 branch is unreachable for opens (comment only; kept for safety)
apps/core-api/test/integration/trigger-dedup.integration-spec.ts   # NEW
libs/warroom-ui/src/warroom/messageRenderers.tsx, ChatStream.tsx (+ tests)   # MODIFIED: two system lines, allowlist
apps/web/src/pages/StatusPage.tsx                   # MODIFIED: recovery in the feed + header line
libs/scribe/src/postmortem.ts (+ test)              # MODIFIED: alert-repeated / alert-recovered kinds
apps/web/test/e2e/alert-recovery.e2e.ts             # NEW
apps/docs/src/pages/integrations/Datadog.tsx, CloudwatchAlerts.tsx, architecture/Integrations.tsx   # MODIFIED
scripts/maintenance/archive-duplicate-alert-incidents.mjs   # NEW (dry-run, idempotent)
```

**Structure Decision**: existing layout. The decision stays in `TriggersService` next to the
Alertmanager one rather than in a new service, because the two are the same shape and share the
lookup query; the shared `appendAtNextSeq` moves out of the PagerDuty service into the triggers
service so there is one copy.

## Phase ordering for `/speckit-tasks`

1. Contracts and normalizer (pure, unit-tested).
2. Service decision + controller status + PagerDuty helper share; integration spec.
3. Rendering: chat lines, Status page, scribe; e2e.
4. Docs.
5. Cleanup script; run on dev after merge; record.

## Complexity Tracking

None. The one judgment call, bounding the lookup to open rooms while Alertmanager's stays
unbounded, is recorded in research R2.
