# Quickstart: Self-Hosted Loki Log Aggregation

Manual end-to-end verification once this feature is implemented — covers both local dev
(constitution v1.4.0's local-runnability requirement) and the real dev AWS environment. Several
steps here were already run once, live, during research.md (R1-R3) against real test containers on
the real dev instance — this quickstart re-runs them against the feature's actual shipped
config/compose services, not throwaway ones, and takes real screenshots along the way (FR-006 — no
placeholder state at any point).

## Local dev

1. `docker compose -f deploy/docker/docker-compose.yml --profile observability up -d` — starts
   `loki` and `promtail` alongside the existing Collector/Prometheus/Alertmanager/Tempo/Grafana
   containers behind the same `observability` profile.
2. Make a handful of real requests against the local app so core-api emits some log lines.
3. Confirm Promtail discovered core-api's container:
   `curl -s 'http://localhost:3100/loki/api/v1/label/container/values'` should include core-api's
   local container name.
4. Confirm real log content is queryable:
   `curl -sG 'http://localhost:3100/loki/api/v1/query_range' --data-urlencode 'query={container="<core-api container name>"}' --data-urlencode 'limit=5'`
   returns real, current log lines.
5. Configure a Loki connection for the local organization through the integrations wizard (base
   URL `http://loki:3100` from inside compose, or `http://localhost:3100` when core-api runs on
   the host — matching the existing Prometheus local-dev split). Confirm it appears in that
   organization's capability listing, and run a real or simulated incident to confirm Beacon
   reaches it via `query_metric` with `source: 'loki'` and `discover_log_groups` with
   `source: 'loki'`.
6. (If User Story 3 ships) Add the local `deploy/observability/loki-rules.yml` rule group,
   configure `ruler.alertmanager_url: http://alertmanager:9093` in the local Loki config, generate
   enough matching log lines to trip the rule, and confirm a local incident opens through the
   already-existing Alertmanager trigger path — attributed to Alertmanager (contracts/loki-ruler-
   triggering.md), not a new "Loki" provenance value. Re-trigger and confirm it attaches rather
   than duplicating.
7. Add Loki as a Grafana datasource in `deploy/observability/grafana/provisioning/datasources/datasources.yaml`
   (5-line addition, mirrors the existing Prometheus/Tempo entries) so local exploration in
   Grafana's own Explore view works too — a small, low-cost completeness win, not a requirement of
   any FR.

## Dev AWS environment

1. `terraform plan -target=...` scoped to `module.app_instance`'s new SSM parameters
   (`loki.yaml`, `promtail-config.yaml`, and — if User Story 3 ships — `loki-rules.yml`) plus the
   compose-file/user-data changes that reference them; confirm the plan does **not** touch
   `aws_instance.app`/`null_resource.build_push_app` (CLAUDE.md's standing guardrail against an
   implicit local Docker build/push).
2. Apply, then redeploy via `terraform apply -target='module.app_instance.null_resource.redeploy_compose'`
   (re-renders `.env`/configs from SSM and restarts the compose stack over SSM Run Command — no
   local Docker build).
3. Over SSM, confirm both new containers are up and within the measured footprint:
   `docker stats --no-stream loki promtail` should show figures in the same range as research.md
   R3's live measurement (≈40-75MB Loki, ≈40-50MB Promtail) — a large deviation here is worth
   investigating before moving on, not assumed away.
4. Confirm real production log content is queryable the same way research.md R2 already proved on
   a throwaway container: query Loki for `{container="landfall-core-api-1"}` and confirm recent,
   real log lines return.
5. Free -h check: confirm `available` memory hasn't materially regressed from the pre-feature
   baseline (research.md R3: ≈243-325Mi) — a large regression means the live measurement didn't
   hold under this environment's real, sustained load and is worth investigating before declaring
   done, not silently accepted.
6. Configure the Loki connection for the real `landfall` organization (base URL
   `http://loki:3100`, compose-internal — same reachability shape as the existing Prometheus
   connection) through the real integrations wizard. Confirm test-connection succeeds and the
   integration shows Configured. **Screenshot this** (`connect-panel.jpg`,
   `test-connection-ok.jpg`, `integrations-list-configured.jpg` — same three-shot pattern as
   `OtelPrometheus.tsx`) for the docs page, real from the outset (FR-006/research.md R7).
7. Ask Beacon (or run a real/simulated incident) to pull core-api logs for a specific time window
   and confirm the response contains real log lines with correct provenance/citation, the same
   verification pattern used for Prometheus in the prior feature.
8. (If User Story 3 ships) Configure the ruler + rule group in the AWS deployment's own Loki
   config, generate a real matching condition (e.g. deliberately trigger a burst of core-api
   error-level logs), and confirm a real incident opens end to end: Loki ruler → the existing,
   already-verified Alertmanager → the existing `/triggers/alertmanager` webhook → a new incident,
   attributed to Alertmanager, with the rule's own `service`/`summary` distinguishing it as a
   log-origin alert. Re-fire and confirm attach-not-duplicate. **Screenshot the resulting incident**
   in the incidents list, same pattern as the existing `Alertmanager.tsx` screenshot.
9. Update `apps/docs/src/pages/integrations/Loki.tsx` (new setup page) and the existing
   `apps/docs/src/pages/triggering/Alertmanager.tsx` (short addition, not forked — constitution
   item 4) with the real screenshots from steps 6 and 8. Update
   `apps/docs/src/pages/architecture/Integrations.tsx` to describe Loki's place in the pipeline.
