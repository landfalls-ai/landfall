# Quickstart — 096 Route the Multi-Source Normalizers to the Ingest Door

**Prerequisite**: story #320 / spec 095 (TriggerSource vocabulary reconciliation) must be
implemented first — a `coralogix`/`grafana`-sourced trigger cannot be persisted otherwise
(the event-store schema would reject the payload).

## 1. Build and check

```bash
pnpm install
pnpm nx run-many -t typecheck
pnpm nx run-many -t test:integration --projects=core-api
```

No migration.

## 2. Issue an ingest token and POST a real captured payload

```bash
pnpm dev:up
TOKEN=$(curl -s -X POST localhost:3000/o/acme/triggers/ingest-token -H "Cookie: $SESSION" | jq -r .token)

curl -X POST localhost:3000/triggers/coralogix \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d @fixtures/coralogix-real-alert.json
# → 201, { incidentId, entity, proposedSeverity, workspaceUrl }
```

Confirm the incident's timeline:

```bash
curl localhost:3000/o/acme/incidents/$INCIDENT_ID/state -H "Cookie: $SESSION"
# → incident.triggered.source === 'coralogix'
# → severity.proposed.basis names Coralogix's own vocabulary
```

## 3. Confirm the unnamed path is unchanged (SC-002)

```bash
curl -X POST localhost:3000/triggers -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d @fixtures/existing-datadog-webhook.json
```

Compare the response and the resulting timeline against a pre-feature capture — must be
byte-identical.

## 4. Confirm uniform rejection (SC-003)

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/triggers/nonexistent-source \
  -H "Authorization: Bearer $TOKEN" -d '{}'
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/triggers/coralogix \
  -H "Authorization: Bearer $TOKEN" -d 'not json'
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/triggers/coralogix \
  -H "Authorization: Bearer $TOKEN" -d '{}'
```

All three must print the same status; response bodies must be byte-identical.

## 5. Confirm rate limiting (SC-004)

```bash
for i in $(seq 1 50); do
  curl -s -o /dev/null -w '%{http_code} ' -X POST localhost:3000/triggers/coralogix \
    -H "Authorization: Bearer $TOKEN" -d '{}'
done
```

Expect the tail of the sequence to switch to 429.

## 6. What changed vs. what didn't

| Changed | Unchanged |
|---|---|
| New `POST /triggers/:source` route | `POST /triggers` (unnamed) — sniffing, message, success shape |
| New `toMultiSourceTrigger` adapter + `resolveSeverity` arms for `coralogix`/`grafana` | `POST /o/:slug/triggers/:source/normalize` (preview) — still creates nothing |
| New `TriggerIngestThrottlerGuard` | `IngestTokenGuard` — unchanged auth mechanism |
| `libs/contracts/test/trigger-events.spec.ts`, trigger integration suites | Unmodified (regression gate) |

## 7. Out of scope (see epic #319's remaining story)

- Alert-storm dedup (a repeated alert opening a repeated war room) — story #322.
- Surfacing the ingest webhook URL/token in the admin UI — story #323 (already spec-drafted
  separately, per the story-spec-planner search).
