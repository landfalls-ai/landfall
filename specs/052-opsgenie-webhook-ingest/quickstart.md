# Quickstart: Opsgenie Action Webhook Inbound

## Verify locally

1. `pnpm dev:up && pnpm nx run persistence:db:generate` (applies the new `OpsgenieAlertLink` table
   + `Organization.opsgenieWebhookSecretHash` column via the additive migration).
2. `pnpm nx serve core-api`.
3. Issue a webhook secret for a test org (new endpoint, mirrors the existing ingest-token issue
   flow) — capture the raw secret (returned once).
4. Send a synthetic Create payload:
   ```bash
   curl -s -X POST http://localhost:3000/triggers/opsgenie \
     -H "X-Landfall-Opsgenie-Secret: <secret>" \
     -H "Content-Type: application/json" \
     -d '{"action":"Create","alert":{"alertId":"test-1","message":"High latency","priority":"P1","tags":["service:checkout"],"source":"Datadog"}}'
   ```
   Expect `202 { "outcome": "opened", "incidentId": "<uuid>" }`. Confirm the incident exists in the
   org's war room with title/severity mapped from the payload.
5. Repeat step 4 with the same `alertId` — expect `{ "outcome": "attached", ... }` with the SAME
   `incidentId`, not a second incident.
6. Send an Acknowledge action for `test-1` — expect `{ "outcome": "recorded", ... }` and a new
   `opsgenie.alert.acknowledged` timeline event on that incident.
7. Send a Close action for `test-1` — expect `{ "outcome": "recorded", ... }`, a new
   `opsgenie.alert.closed` timeline event, and confirm the incident's own Landfall `status` is
   **unchanged** (FR-008 — Opsgenie closing the alert must not auto-resolve the incident).
8. Send any payload with a missing/wrong `X-Landfall-Opsgenie-Secret` — expect `401
   {"error":"unauthorized"}`, byte-identical regardless of which check failed.

## Run the integration suite

```bash
pnpm nx run core-api:test:integration --testPathPattern=opsgenie-ingest
```

Covers: Create-opens, Create-attaches (dedup), Acknowledge/Close-recorded, Acknowledge/Close with
no existing link (accepted no-op), unknown action type (accepted no-op), bad secret (401,
byte-identical across causes, zero DB reads), and — jointly with story #208's cross-provider suite
once that lands — replay/flood posture.

## Demonstrable without a real Opsgenie account

Every step above uses a synthetic payload shaped like Opsgenie's own documented action-webhook
format; no live Opsgenie account, API key, or outbound call is required to verify this feature
end-to-end. (The existing, unrelated `libs/integrations/src/opsgenie-adapter.ts` read-side
`verify()` call against a real Opsgenie account is a separate, already-shipped capability this
feature does not touch.)
