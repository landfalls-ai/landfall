# Contract: Diagnosis run job (US1)

*Rewritten after senior design review (design-review.md F1/F2/F3/F6): the original cited mechanisms that do not exist in the live source.*

**Subject**: the job rides the EXISTING outbox → JetStream path as a `DomainEvent` with `streamKey: 'diagnosis-run:{incidentId}'`, which the fixed `subjectForEvent` mapping publishes as `landfall.events.{tenantId}.diagnosis-run.{incidentId}` — inside the stream's existing `landfall.events.>` capture (`nats-event-bus.ts:33`). No custom subject and no new stream: `OutboxService.enqueue(tx, event)` is called inside the same domain transaction that records the request.

**Consumer**: `background-worker` role `diagnosis`, filter `landfall.events.*.diagnosis-run.>`, via a NEW `NatsEventBus` API this feature adds: a **durable pull consumer** (`subscribeDurable(filterSubject, { durableName, ackWaitMs, handler })`) with `durableName: 'background-worker-diagnosis'`, `ackWaitMs: 180_000`, explicit ack handed to the handler. The existing `subscribe()` is deliberately NOT used: it is an ephemeral deliver-new push consumer that auto-acks on handler resolve (`nats-event-bus.ts:81-98,148-151`) — correct for the five existing live reactors, wrong for a work queue (no catch-up while the worker is down, no queue semantics across replicas, ~30s default ackWait under a 120s run).

**Run execution**: `DiagnosisService.startRun` is fire-and-forget by design (returns in ms, detached promise, `diagnosis.service.ts:301-312`). This feature adds an awaitable `executeRun` entry (same body, promise resolves at terminal state) used only by the worker; `startRun` keeps its shape for inline mode.

Payload (JSON): `{ tenantId, slug, incidentId, requestedBy, requestedAt }` — see data-model.md.

Semantics:
- At-least-once. Consumer checks the incident timeline's run lifecycle before starting: active or already-terminal run for this request → ack, drop, log at debug.
- Ack only after `executeRun` resolves (concluded, timed out, failed-fatal). Worker crash mid-run leaves the delivery unacked; redelivery re-enters through the idempotency check after ackWait.
- Launcher fallback (edge case, spec): if enqueue fails, launcher falls back to inline execution and logs a warning; a run is never silently dropped.
- `DIAGNOSIS_EXECUTION=inline` (default) bypasses this contract entirely: launcher calls `startRun` in-process, byte-identical to today.
- The worker binds the realtime Redis emitter at bootstrap (`new Emitter(redis).of('/realtime')`, the `cxi-grpc-server.main.ts:81-103` precedent) so investigation steps reach open war rooms live (design-review F5).

Call sites replaced (design-review F3 corrected the count to THREE): `diagnosis.controller.ts` (the human "Start investigation" endpoint, `POST /o/:slug/incidents/:incidentId/diagnose`), `triggers.service.ts` (autostart path), `demo-connection.service.ts` (demo seed). ChatReactionService does not start runs (verified). A guard spec asserts no importer other than the launcher and the worker calls `startRun`/`executeRun`.
