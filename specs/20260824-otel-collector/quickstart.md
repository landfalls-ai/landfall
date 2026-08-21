# Quickstart: OpenTelemetry Collector + Prometheus Integration

Manual end-to-end verification once this feature is implemented — covers both local dev
(constitution v1.4.0's local-runnability requirement) and the real dev AWS environment.

> **Corrected 2026-08-21** (mandatory senior design review): `pnpm dev:up` does **not** start the
> observability stack; core-api's metrics endpoint is `:9464`, not `:3001`; and the AWS section
> gains a step 0 that must pass before Alertmanager is pointed anywhere.

## Local dev

1. `pnpm dev:up` starts the app dependencies only. The observability stack is behind a compose
   profile, so start it explicitly:
   `docker compose -f deploy/docker/docker-compose.yml --profile observability up -d`
   (`otel-collector`, `tempo`, `prometheus`, `grafana` already exist there; `alertmanager` is added
   by this feature. If the profile gate is removed as part of this feature — see plan.md's
   "Deferred, with reason" — `pnpm dev:up` alone suffices and this step collapses into step 1.)
2. `pnpm nx serve core-api` with `OTEL_TRACES_EXPORTER=otlp`,
   `OTEL_METRICS_EXPORTER=otlp,prometheus`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`.
   Confirm it starts at all: an un-widened `libs/config` schema makes `validate()` throw from
   `initTelemetry` and takes the process down, which is the first thing this step is checking.
3. Confirm the direct exporter: `curl localhost:9464/metrics` (**not** `:3001/metrics` — the
   OpenTelemetry `PrometheusExporter` runs its own HTTP server on 9464 by default, configurable
   only via `OTEL_EXPORTER_PROMETHEUS_PORT`/`_HOST`).
4. Make a handful of real requests against the local app.
5. Open Prometheus's UI (`http://localhost:9090`) and confirm:
   - all scrape targets show `up == 1`: `core-api`, `otel-collector` (`:8889`),
     `otel-collector-internal` (`:8888`), `prometheus`;
   - `otelcol_receiver_accepted_metric_points` returns non-zero, growing values;
   - `traces_spanmetrics_calls_total` exists — this is the proof spans are reaching the
     `spanmetrics` connector, which is the only way trace data survives on AWS.
6. Configure a Prometheus connection for the local organization through the integrations wizard
   (base URL `http://prometheus:9090` from inside compose, or `http://localhost:9090` when core-api
   runs on the host). Confirm the source then appears in that organization's capability listing,
   and run a real or simulated incident to confirm Beacon reaches it via `query_metric` with
   `source: 'prometheus'` / `resource: 'prometheus/query'`. (There is no `get_signal_catalog` or
   `query_signals` tool — those names do not exist in this codebase; see research.md R10.)
7. Force an alert (`amtool alert add …` against the local Alertmanager, or stop the local collector
   to trip the pipeline-health rule) and confirm a new incident opens locally through the trigger
   pipeline. Then re-fire the same group and confirm it **attaches** rather than opening a second
   incident.

## Dev AWS environment

**Step 0 — the FR-008a hairpin gate. Do this before Alertmanager is pointed at anything.**
Alertmanager will call `https://api-dev.landfalls.ai` from the very instance that serves it, so the
request leaves through the internet gateway and comes back to the instance's own Elastic IP. Every
element of that path is confirmed permissive (public subnet, `0.0.0.0/0 → igw`, unrestricted
egress, 443 open inbound), but the hairpin itself is assumed, not verified. Over SSM, on the
instance:

```
curl -sS -o /dev/null -w '%{http_code}\n' https://api-dev.landfalls.ai/health
```

A 2xx means FR-008a works as designed. Anything else: apply the recorded fallback — a compose
`extra_hosts` entry pinning `api-dev.landfalls.ai` to the instance's private address, keeping the
URL, the TLS name, the public route and the guard identical. Do **not** substitute
`http://core-api:3001`; that would validate a path no external customer can exercise, which is the
whole point of FR-008a.

1. Apply (targeted, per this repo's AWS-apply guardrails — an untargeted `terraform apply` will
   trigger a local Docker build/ECR push the moment `app_source_revision` drifts; see CLAUDE.md).
   Then SSM in and confirm `docker compose ps` shows `otel-collector`, `prometheus`,
   `alertmanager` all `Up`, none restarting.
2. Confirm the config files actually arrived: each is delivered as its own SSM parameter and
   fetched by `null_resource.redeploy_compose` (steady state) and `user_data.sh.tftpl` (first
   boot). Check the rendered files exist on the box and that none was truncated — the 8192-char
   Advanced-tier ceiling is a hard failure at apply time, but a *missing fetch line* fails silently
   at runtime with a container that will not start.
3. Confirm the isolation is what FR-001 claims: `docker compose ps` shows **no published host
   ports** for the three new containers, and `curl` against the instance's public IP on `9090` /
   `9093` / `8889` from outside times out. The instance's own security group allows 80/443 from
   anywhere, so the absence of a port mapping and a Caddy route is the entire boundary.
4. Re-check the memory measurement from research.md R3 (`free -h`) post-deployment, and
   specifically the Collector's own container memory (`docker stats --no-stream`) — the
   `spanmetrics` connector's per-route histogram state is the component most likely to exceed the
   estimate. This is the concrete go/no-go for whether FR-012's second-instance fallback is needed.
5. Make a real request against `https://api-dev.landfalls.ai` and confirm (via an SSM tunnel to
   Prometheus, matching the "Tunnel to the database" pattern in `deploy/aws/README.md`) that a
   corresponding metric appears within one scrape interval, from **both** paths — a series from
   the `core-api` job and a `traces_spanmetrics_*` series from the `otel-collector` job.
6. Issue the organization's Alertmanager webhook secret, put it in the receiver's `http_config`
   header, and confirm the negative path first: a request with a wrong/absent secret returns
   `401 {"error":"unauthorized"}` and a rejection lands in the audit log.
7. Configure the dev organization's Prometheus connection (base URL `http://prometheus:9090`) and
   repeat local step 6 against the real environment.
8. Deliberately stop the `otel-collector` container via SSM and confirm: (a) the
   `up{job="otel-collector"}` rule fires in Prometheus, (b) Alertmanager's webhook call reaches
   `https://api-dev.landfalls.ai/triggers/alertmanager` — check core-api's own logs, this is the
   FR-008a evidence that the call target is the public domain and not an internal shortcut,
   (c) a new incident opens.
9. Leave it stopped through at least one `repeat_interval` and confirm the repeat notification
   **attaches** to the same incident (same `groupKey`) rather than opening a second one. Then
   restart the collector and confirm the `resolved` batch opens nothing.
