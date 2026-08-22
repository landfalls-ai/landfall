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
6. Add the local `deploy/observability/loki-rules.yml` rule group, mounted at the tenant-scoped
   path (`fake/rules.yml`, not the directory root — research.md R10), and configure
   `ruler.alertmanager_url: http://alertmanager:9093` + `ruler.enable_alertmanager_v2: true` in the
   local Loki config. Generate enough matching log lines to trip the rule, and confirm the same
   three checkpoints as the AWS pass (contracts/loki-ruler-triggering.md): rule loaded, alert
   reached Alertmanager, incident opened — attributed to Alertmanager (research.md R6), not a new
   "Loki" provenance value. Re-trigger and confirm it attaches rather than duplicating.
7. Add Loki as a Grafana datasource in `deploy/observability/grafana/provisioning/datasources/datasources.yaml`
   (5-line addition, mirrors the existing Prometheus/Tempo entries) so local exploration in
   Grafana's own Explore view works too — a small, low-cost completeness win, not a requirement of
   any FR.

## Dev AWS environment

> **Corrected by the senior design review (research.md R8/R9).** This feature's `user_data.sh.tftpl`
> change sits inside `aws_instance.app`'s `user_data_replace_on_change = true` — unlike the
> targeted, no-replacement rollout the prior feature used, **this apply replaces the dev app
> instance**. The original step 1 below ("confirm the plan does not touch `aws_instance.app`") was
> self-contradictory and is rewritten. Plan for it explicitly rather than being surprised by it.

0. `git fetch && git log --oneline HEAD..origin/dev` — confirm the local checkout isn't behind
   (CLAUDE.md's standing guardrail: stale `app_source_revision` triggers an unwanted local
   Docker build/push on almost any apply once this is true).
1. `terraform plan` (full, not `-target=...` this time — an instance replacement isn't a targetable
   operation the way the prior feature's config-only rollout was). Read the plan output and confirm
   it shows exactly `aws_instance.app` (replace, due to `user_data`) plus the new/changed SSM
   parameters and `module.logging`'s new log groups — **not** `null_resource.build_push_app`
   (still the standing guardrail: that would mean `app_source_revision` drifted, not this
   feature's own changes).
2. Before applying, confirm the cost of replacement is understood and acceptable (research.md R9):
   **lost** — every docker named volume on the root disk (`prometheus-data`, `alertmanager-data`,
   `nats-data`, the new `loki-data`); **survives** — the RDS database, ElastiCache cache, and
   Caddy's ACME material (on the separate `aws_ebs_volume.caddy_data`). This environment's storage
   posture is already declared ephemeral, so this is expected, not alarming — but confirm it, don't
   assume it.
3. Apply. The instance replacement itself re-runs `user_data.sh.tftpl` (first-boot fetch of every
   SSM parameter, including the new ones) — there is no separate `redeploy_compose` step needed
   for *this* rollout, since a fresh instance boot already does what that target does.
4. Confirm `module.logging`'s new log groups (`loki`, `promtail`) exist **before** the instance
   finishes booting, or the containers crash-loop on start (research.md R9 —
   `awslogs-create-group: "false"` means a container whose log group isn't already
   Terraform-managed never starts, and this fails silently as "the container won't come up" with
   no Loki-specific error).
   `docker stats --no-stream loki promtail` should show figures in the same range as research.md
   R3's live measurement (≈40-75MB Loki, ≈40-50MB Promtail) — a large deviation here is worth
   investigating before moving on, not assumed away.
6. Confirm real production log content is queryable the same way research.md R2 already proved on
   a throwaway container: query Loki for `{container="landfall-core-api-1"}` and confirm recent,
   real log lines return.
7. Free -h check: confirm `available` memory hasn't materially regressed from the pre-feature
   baseline (research.md R3: ≈243-325Mi) — a large regression means the live measurement didn't
   hold under this environment's real, sustained load and is worth investigating before declaring
   done, not silently accepted.
8. Configure the Loki connection for the real `landfall` organization (base URL
   `http://loki:3100`, compose-internal — same reachability shape as the existing Prometheus
   connection) through the real integrations wizard. Confirm test-connection succeeds (against
   `/loki/api/v1/labels`, not `/ready` — research.md R11) and the integration shows Configured.
   **Screenshot this** (`connect-panel.jpg`, `test-connection-ok.jpg`,
   `integrations-list-configured.jpg` — same three-shot pattern as `OtelPrometheus.tsx`) for the
   docs page, real from the outset (FR-006/research.md R7).
9. Ask Beacon (or run a real/simulated incident) to pull core-api logs for a specific time window
   and confirm the response contains real log lines with correct provenance/citation, the same
   verification pattern used for Prometheus in the prior feature.
10. Configure the ruler + rule group in the AWS deployment's own Loki config
    (`ruler.enable_alertmanager_v2: true`; rule file at `/etc/loki/rules/fake/rules.yml` — research.md
    R10, contracts/loki-ruler-triggering.md), generate a real matching condition (e.g. deliberately
    trigger a burst of core-api error-level logs), and confirm the three checkpoints in order
    (contracts/loki-ruler-triggering.md's "Verification checkpoints"): (a) `GET
    <loki>/loki/api/v1/rules` lists the rule group, (b) `GET <alertmanager>/api/v2/alerts` shows the
    alert arriving, (c) a real Landfall incident opens, attributed to Alertmanager, with the rule's
    own `service`/`summary` distinguishing it as a log-origin alert. Re-fire and confirm
    attach-not-duplicate. **Screenshot the resulting incident** in the incidents list, same pattern
    as the existing `Alertmanager.tsx` screenshot.
11. After ~24h of real running, check `landfall-dev-log-ingest-daily`'s alarm state (research.md
    R12 — this environment's CloudWatch ingest budget has been tripped once before by a different
    service's log verbosity; RAM was the constraint spec.md FR-010 named, but log ingest is the
    constraint this environment has actually breached historically). Confirm Promtail's
    self-discovery drop rule and both containers' `log_level: warn` are actually in effect — not
    only present in the committed config.
12. Update `apps/docs/src/pages/integrations/Loki.tsx` (new setup page) and the existing
    `apps/docs/src/pages/triggering/Alertmanager.tsx` (short addition, not forked — constitution
    item 4) with the real screenshots from steps 8 and 10. Update
    `apps/docs/src/pages/architecture/Integrations.tsx` to describe Loki's place in the pipeline.
