# Quickstart — 053 Diagnosis Scope & Query Routing Follow Configured Sources

## 1. Build and check

```bash
pnpm install
pnpm nx run-many -t typecheck
pnpm nx run-many -t test
node --test libs/diagnosis-agent/test/guards.test.mjs libs/diagnosis-agent/test/tools.test.mjs
```

No migration — this feature changes no persisted schema.

## 2. Configure a Datadog connection, no AWS connection

```bash
pnpm dev:up
curl -X POST localhost:3000/o/acme/integrations/datadog/connections \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"label":"default","config":{"apiKey":"…","appKey":"…"}}'
```

Confirm it is live:

```bash
curl localhost:3000/o/acme/plugins -H "Cookie: $SESSION"
# → { "plugins": [ { "source": "datadog", "operations": [...] } ] }   (no "cloudwatch")
```

## 3. Start a live-mode investigation

```bash
DIAGNOSIS_DATA_SOURCE=live pnpm nx serve core-api
```

```bash
curl -X POST localhost:3000/o/acme/incidents/$ID/diagnosis/start -H "Cookie: $SESSION"
```

## 4. What to look for

| | expected |
|---|---|
| org with Datadog configured, no AWS | the run's scope includes `datadog`; `discover_metrics`/`discover_log_groups` against `source: "datadog"` return Datadog's raw response; a `query_metric` call against a Datadog resource actually calls the Datadog plugin (assert on the mocked `signals.invoke` call args in the unit test, not just the response shape) |
| same org, agent asks for `source: "cloudwatch"` | denied as out-of-scope — never attempted against any provider (FR-006) |
| org with neither configured | every discovery/query attempt is denied; the agent's run scope has an empty `sources` list |
| org with only AWS configured | unchanged: `apps/core-api/test/integration/dashboard-live-demo.integration-spec.ts` passes without modification (FR-011/SC-003) |
| org with both AWS and Datadog configured | scope includes both simultaneously; a query for a canonical CloudFront key still resolves through CloudWatch, a Datadog-only resource resolves through Datadog |
| widget built from Datadog data | renders through the existing sandboxed dashboard-engine path with no new normalization code (FR-008) |
| a future plugin (e.g. once #277 lands Coralogix) is configured | reachable by the agent with zero changes to diagnosis-agent scope/routing code (SC-004 — verified by the structural test, not by hand) |

## 5. What a human must still do

Nothing environment-specific. This feature reads existing configured-connection state
(feature 046) and requires no new credential, SSM parameter, or migration. Live-mode
verification against a real Datadog connection (rather than a mocked `signals.invoke`)
is optional and not required to merge — the acceptance criteria are satisfied by the unit
and structural tests plus the unmodified `dashboard-live-demo` integration test.
