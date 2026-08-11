# Quickstart: Repeated-Alert Dedup for Sources With No Stable Identity

## Prerequisites

- Story #229 (`specs/068-fingerprint-dedup/`, branch `068-fingerprint-dedup`) merged — this
  feature's integration point is 068's own "no fingerprint" skip branch inside
  `TriggersService.ingest()`. Until #229 merges, this feature's tasks that touch `ingest()`
  directly stay `[BLOCKED: #229]`; the pure correlation-key function and the `AlertCorrelationService`
  Redis logic are independently implementable and testable today.
- Story #320 (`specs/095-trigger-source-vocab/`) merged, for any real source that would reach the
  no-stable-id path today (Coralogix/Grafana via story #321, or a future generic webhook source).
- Local dev stack up (`pnpm dev:up`) — Redis is already part of the existing compose stack
  (`RedisIoAdapter` already depends on it).

## Manual smoke test (once #229 and #320 are merged)

1. Configure an organization's `alertCorrelationWindowSeconds` to a short value (e.g., 30) via the
   existing org-settings admin route, for a fast manual test loop.
2. POST two structurally-identical no-stable-id trigger payloads (same resolved entity/severity,
   no alarm name / monitor id / dedup key field) to the tenant's ingest endpoint, a few seconds
   apart.
3. Verify: exactly one incident exists; its timeline shows one `incident.triggered` and one
   `trigger.refired`.
4. Wait past the configured window; POST the same payload again.
5. Verify: a second, distinct incident is opened.
6. Close the first incident; POST the original payload again (within a fresh window).
7. Verify: a new incident opens, and its `incident.triggered` payload carries `previousIncidentId`
   pointing at the closed one.
8. Stop the local Redis container; POST the no-stable-id payload again.
9. Verify: an incident is still created (no 5xx, no dropped trigger) and a degradation is logged.

## Automated coverage

- `libs/triggers/test/correlation-key.spec.ts` — pure function, no I/O, covers a no-identity
  payload and the entity/severity distinctness cases (SC-005).
- `apps/core-api/test/integration/alert-correlation.integration-spec.ts` — the full lifecycle
  (contracts/alert-correlation.md's "Shared invariant" list), run against a real Redis via
  Testcontainers, including the two-replica race (SC-002) and the Redis-unreachable case (SC-004).
- Regression: `apps/core-api/test/integration/triggers*.integration-spec.ts` and 068's own
  `fingerprint-dedup.integration-spec.ts` pass unmodified — this feature only ever runs on inputs
  068's own decision table already classifies as "no fingerprint."
