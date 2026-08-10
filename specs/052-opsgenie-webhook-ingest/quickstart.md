# Quickstart: Opsgenie Action Webhook Inbound

## Verify locally

Every step below was walked end to end against a real `pnpm nx serve core-api` and a real Postgres
on 2026-08-10 (task #406); the responses quoted are the ones actually observed, not the ones
intended.

1. `pnpm dev:up`, then apply the schema:
   ```bash
   pnpm nx run persistence:db:generate                 # generates the client
   cd libs/persistence && pnpm exec prisma migrate deploy --schema ./prisma/schema.prisma
   ```
   `db:generate` only generates the Prisma client — it applies nothing. `migrate deploy` is what
   creates the `OpsgenieAlertLink` table and the `Organization.opsgenieWebhookSecretHash` column
   (migration `0029_opsgenie_alert_link`).
2. `pnpm nx serve core-api`. **It listens on `3001`**, not 3000 — `main.ts` is `PORT ?? 3001` and
   nothing in `.env.example` or the `serve` target sets `PORT`. (`PUBLIC_BASE_URL` in
   `.env.example` says `:3000`, which is the web app's origin, not the API's.) Export `PORT=3000`
   first if you want the URLs below verbatim.
3. Issue a webhook secret for a test org — `POST /o/:slug/triggers/opsgenie-secret`, owner/admin
   only, mirroring the existing ingest-token issue flow. It answers `200 { "secret": "<64 hex>" }`
   and that is the one and only delivery of the raw value. From scratch:
   ```bash
   API=http://localhost:3001
   TOKEN=$(curl -s -X POST $API/auth/register -H 'Content-Type: application/json' \
     -d '{"email":"you@example.com","password":"<password>","displayName":"You"}' \
     | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')
   curl -s -X POST $API/onboarding/organizations -H "Authorization: Bearer $TOKEN" \
     -H 'Content-Type: application/json' -d '{"name":"Test Org","slug":"test-org"}'
   curl -s -X POST $API/o/test-org/triggers/opsgenie-secret -H "Authorization: Bearer $TOKEN"
   ```
4. Send a synthetic Create payload:
   ```bash
   curl -s -X POST http://localhost:3001/triggers/opsgenie \
     -H "X-Landfall-Opsgenie-Secret: <secret>" \
     -H "Content-Type: application/json" \
     -d '{"action":"Create","alert":{"alertId":"test-1","message":"High latency","priority":"P1","tags":["service:checkout"],"source":"Datadog"}}'
   ```
   Expect `202 { "outcome": "opened", "incidentId": "<uuid>" }`. Confirm the incident exists in the
   org's war room (`GET /o/test-org/incidents`) with `title` mapped from the payload's `message`.

   **Severity is a proposal, not a mapping.** `GET .../incidents` reports `"severity": null` and
   that is correct: the priority arrives as a `severity.proposed` timeline event
   (`{"severity":"sev1","basis":"opsgenie priority=SEV-1"}` for a `P1`), and the incident's own
   `severity` stays null until a human decides it — Principle V, and the behaviour the integration
   suite's "leaves severity a PROPOSAL, not a decision" case pins. Read it with
   `GET /o/test-org/incidents/<id>/events`.
5. Repeat step 4 with the same `alertId` — expect `{ "outcome": "attached", ... }` with the SAME
   `incidentId`, not a second incident.
6. Send an Acknowledge action for `test-1` (`{"action":"Acknowledge","alert":{"alertId":"test-1"}}`)
   — expect `{ "outcome": "recorded", ... }` and a new `opsgenie.alert.acknowledged` timeline event
   on that incident.
7. Send a Close action for `test-1` — expect `{ "outcome": "recorded", ... }`, a new
   `opsgenie.alert.closed` timeline event, and confirm the incident's own Landfall `status` is
   **unchanged** (FR-008 — Opsgenie closing the alert must not auto-resolve the incident).
   `GET /o/test-org/incidents/<id>/state` still reports `"status": "open"` after the Close.
8. Send any payload with a missing/wrong `X-Landfall-Opsgenie-Secret` — expect `401
   {"error":"unauthorized"}`, byte-identical regardless of which check failed. Verified for all
   three causes (header absent, well-formed secret matching no organization, over-long secret):
   same status, same 24-byte body, and the incident count is unchanged afterwards.

## Run the integration suite

Requires Docker (Testcontainers boots its own Postgres and NATS — it does not use the `dev:up`
stack), so it is a separate run from the walkthrough above, not a continuation of it.

```bash
pnpm nx run core-api:test:integration --testPathPattern=opsgenie-ingest
```

59 tests, all green. Note that this suite is `workflow_dispatch`-only in CI on both `dev` and
`main`, which is why running it here is worth the minutes: nothing runs it for you.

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
