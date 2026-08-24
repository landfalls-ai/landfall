# Data Model: Service Extraction Roadmap

**Feature**: `20260825-service-extraction-roadmap` | **Date**: 2026-08-25

Most spec entities map onto existing mechanisms rather than new tables; only US5 adds schema.

## Investigation run job (US1) — JetStream message, no table

A `DomainEvent` with `streamKey: 'diagnosis-run:{incidentId}'` → subject `landfall.events.{tenantId}.diagnosis-run.{incidentId}` (inside the stream's existing `landfall.events.>` capture); durable pull consumer `background-worker-diagnosis` on filter `landfall.events.*.diagnosis-run.>` via the new `subscribeDurable` API (corrected per design-review.md F1/F2).

| Field | Type | Notes |
|-------|------|-------|
| tenantId | string | RLS scope for the worker's Prisma calls |
| slug | string | org slug (DiagnosisService API takes slug) |
| incidentId | string | target incident |
| requestedBy | string | actor id ('trigger-pipeline', 'demo-seed', user sub) |
| requestedAt | ISO string | for queue-latency observability |

States are not stored on the message: run lifecycle already lives on the incident timeline (`agent.run.started`/terminal events). Consumer idempotency rule: if the timeline shows an active or concluded run for this request window, ack and drop (research R1). Ack after terminal state; ackWait 180s > `DIAGNOSIS_RUN_TIMEOUT_MS`.

## Inbound alert envelope (US2) — not materialized

Research R3 replaced the queued envelope with process isolation; the durable record remains the incident event store. No new entity.

## Realtime session (US3) — unchanged entity, relocated holder

Session/connection state remains in Socket.IO + Redis adapter exactly as today; only the process holding the server moves. No schema change. Rooms stay `tenant:<tenantId>:incident:<incidentId>`.

## Background job execution / lease (US4) — existing per-sweep locks retained

No new table. `BACKGROUND_ROLES` (validated config enum list) decides which process ticks; existing Redis lock (voice-retention) and single-flight (slo-evaluator) remain as defense in depth. Failure direction: a dead worker means late execution after restart, never permanent zero execution (compose restart policy + health checks).

## Upload grant (US5) — Redis-held operational state (revised: F15, then PR #2008 review)

No table (the first draft's `artifact_upload_grants` Postgres design was retired by design-review F15 — this section now matches the implementation). A grant is a 5-minute Redis record at `artifact-grant:{tenantId}:{grantId}`:

| Field | Notes |
|-------|-------|
| incidentId | grant is incident-pinned; presenting it elsewhere is a 404-shaped refusal |
| uploadKey | `pending/{tenantId}/{incidentId}/{grantId}` — the ONLY key the presigned PUT can write; finalize writes the canonical content-addressed key itself and deletes this one (PR #2008 finding 3) |
| filename / contentType | policy-validated at grant time AND re-applied at finalize via the shared share path |
| sha256 | client-declared digest; signed into the PUT as `x-amz-checksum-sha256`; recomputed server-side at finalize |
| sizeBytes | declared size; signed into the PUT as `content-length`, so the store bounds the transfer |
| maxBytes | copied from MAX_ARTIFACT_BYTES at grant time |
| createdBy | verified session subject |

Lifecycle: TTL expiry is Redis-native; single-use is one atomic GETDEL (reuse and expiry both read as absent → 410). Abandoned uploads (granted, PUT, never finalized) exist only under `pending/`, which the bucket's Terraform lifecycle rule expires after one day — nothing orphans, and no finalized artifact is touched (canonical keys are outside the filter).

## Config additions (libs/config schema)

| Key | Type/Values | Default | Consumer |
|-----|-------------|---------|----------|
| BACKGROUND_ROLES | '' (unset=legacy) \| 'none' \| csv of diagnosis,relay,sweeps,reactors | unset | core-api + background-worker |
| DIAGNOSIS_EXECUTION | 'inline' \| 'queue' | inline | DiagnosisLauncher |
| REALTIME_MODE | 'local' \| 'remote' | local | RealtimeModule + publisher |
| ARTIFACT_DIRECT_UPLOAD_ENABLED | flag string | 'false' | artifacts grant endpoints (mounted only when on, house posture) |

All go through `config.schema.ts` + typed `AppConfigService` accessors (house rule; no raw `process.env`).
