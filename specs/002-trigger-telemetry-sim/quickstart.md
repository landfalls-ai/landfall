# Quickstart — Feature 002: Trigger + Telemetry & Simulation Harness

**Audience**: platform engineers. Shows the intended dev flow; exact commands finalized during `/speckit-implement`. Builds on feature 001's running platform.

## Prerequisites
- Feature 001 dev stack (`pnpm install`, `pnpm dev:up`, Prisma client) — see root `README.md`.
- Docker (for the added **LocalStack** container + mock Datadog endpoint).

## 1. Start the harness

```bash
pnpm dev:up                     # base deps + adds localstack + mock-datadog
pnpm nx run persistence:db:generate
pnpm nx serve core-api
```

LocalStack is reachable at `http://localhost:4566` (AWS endpoint override); the mock Datadog endpoint is configured via `DATADOG_API_BASE`. No production AWS credentials are used (dummy creds locally).

## 2. Run the CloudFront 5xx scenario (baseline → fault → recovery)

```bash
pnpm nx run simulation:run -- --scenario cloudfront-5xx
```

This seeds LocalStack (CloudWatch series, logs, ALB target health 2/6, a "14:32 deploy" change) on a timeline and, at the fault phase, fires a CloudWatch-alarm-shaped payload through the **real** trigger gateway.

## 3. Verify the loop

```bash
# an incident was created from the trigger, seeded on its timeline
curl localhost:3001/o/<slug>/incidents            # find the triggered incident

# list connected plugins + their read operations
curl "localhost:3001/o/<slug>/plugins" -H "authorization: Bearer <SESSION>"
# fetch RAW provider data via a plugin (no normalization — the response's `raw` is the provider's native payload)
curl -XPOST "localhost:3001/o/<slug>/incidents/<id>/plugins/cloudwatch/invoke" -H "authorization: Bearer <SESSION>" \
  -H 'content-type: application/json' \
  -d '{"operation":"getMetricStatistics","params":{"namespace":"landfall/cloudfront","metricName":"5xxErrorRate","dimensions":[{"Name":"DistributionId","Value":"E123ABC"}],"startTime":"...","endTime":"...","period":60,"statistics":["Average","Maximum"]}}'
curl -XPOST "localhost:3001/o/<slug>/incidents/<id>/plugins/cloudwatch/invoke" -H "authorization: Bearer <SESSION>" \
  -H 'content-type: application/json' -d '{"operation":"filterLogEvents","params":{"logGroupName":"...","startTime":...,"endTime":...}}'
```

Expect (fault window): 5xx ≈ 6%, origin p99 ≈ 4× baseline, ALB target group 2/6 healthy, errors concentrated in eu-west-1, and a correlated "14:32 deploy" change.

## 4. Fire a trigger directly (without the scenario)

```bash
# automated (per-tenant ingest token)
curl -XPOST localhost:3001/triggers -H "authorization: Bearer <INGEST_TOKEN>" \
  -H 'content-type: application/json' -d '{"AlarmName":"cf-5xx","NewStateValue":"ALARM", ...}'
# manual (user session)
curl -XPOST localhost:3001/o/<slug>/triggers -H "authorization: Bearer <SESSION>" \
  -d '{"title":"CloudFront 5xx spike","entityHint":"E123","severity":"sev2"}'
```

## 5. Run the scenario as an eval

```bash
pnpm nx run-many -t test:integration        # includes cloudfront-5xx.eval-spec (LocalStack via Testcontainers)
```

The eval asserts the trigger produced an incident with the correct entity + severity, the root-cause signals are present in the fault window, and recovery returns to baseline; a deliberate regression fails it with a clear reason.

## What "done" looks like (traceability)

| Try this | Proves |
|---|---|
| Fire an alarm payload → incident with trigger as first timeline event | US1, SC-001/002, FR-001..004 |
| Query metric/logs/changes via one interface, both adapters | US2, SC-003, FR-005..007 |
| Confirm no write op + no caller-held creds | SC-004/005, FR-007/008/022 |
| Run scenario; fault-window facts match §13; no prod AWS | US3, SC-006/007, FR-012..017 |
| Same scenario twice → identical telemetry | SC-008, FR-017 |
| Eval passes; break something → eval fails clearly | US4, SC-009, FR-018/019 |
| Threshold/change events on timeline reach a realtime client | US5, SC-010, FR-020/021 |
