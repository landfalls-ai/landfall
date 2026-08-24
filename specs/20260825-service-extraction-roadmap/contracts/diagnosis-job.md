# Contract: Diagnosis run job (US1)

**Subject**: `landfall.diagnosis.run.requested` (JetStream, via existing `NatsEventBus`)
**Producer**: core-api `DiagnosisLauncher` (queue mode) — enqueued through `OutboxService` so publish follows the domain commit
**Consumer**: `background-worker` role `diagnosis`, durable consumer `background-worker-diagnosis`, manual ack, ackWait 180s

Payload (JSON): `{ tenantId, slug, incidentId, requestedBy, requestedAt }` — see data-model.md.

Semantics:
- At-least-once. Consumer MUST check the incident timeline's run lifecycle before starting: active or already-terminal run for this request → ack, drop, log at debug.
- Ack only after the run reaches a terminal state (concluded, timed out, failed-fatal). A worker crash mid-run leaves the message unacked; redelivery re-enters through the idempotency check.
- Launcher fallback (edge case, spec): if publish fails (bus down), launcher falls back to inline execution and logs a warning; a run is never silently dropped.
- `DIAGNOSIS_EXECUTION=inline` (default) bypasses this contract entirely: launcher calls `DiagnosisService.start` in-process, byte-identical to today.

Call sites replaced (verified, research R1): `triggers.service.ts`, `demo-connection.service.ts`. Any future starter MUST go through the launcher (enforced by a lint-style spec asserting no other importer of `DiagnosisService.start`).
