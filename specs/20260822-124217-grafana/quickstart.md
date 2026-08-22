# Quickstart: Self-Hosted Grafana Integration

Manual end-to-end verification once this feature is implemented. Several steps here were already
run once, live, during research.md (R1-R4) against real throwaway containers — this quickstart
re-runs them against the feature's actual shipped config, not throwaway ones, and takes real
screenshots along the way (FR-005 — no placeholder state at any point, including the token-creation
screenshot, redacted before it's ever saved).

## Local dev

1. `docker compose -f deploy/docker/docker-compose.yml --profile observability up -d` — Grafana
   already exists here (with Prometheus/Tempo/Loki datasources provisioned); this feature's local
   changes are about making it a documented, agent-reachable, trigger-capable integration, not
   about standing the container up for the first time. **Confirm the new
   `provisioning/alerting` bind mount is present in `deploy/docker/docker-compose.yml` before
   step 4** — the existing block mounts only `datasources` and `dashboards`, so without it the
   local alerting files are silently never read (research.md R10), and User Story 3 cannot be
   exercised locally at all.
2. Create a service account + token via Grafana's own UI (`http://localhost:3300`, `admin`/`admin`
   in local dev) — `Administration → Service accounts → Add service account`, role `Viewer`, then
   `Add service account token`.
3. Configure a Grafana connection for the local organization through the integrations wizard
   (`http://grafana:3000` from inside compose, or `http://localhost:3300` when core-api runs on the
   host). Confirm it appears in that organization's capability listing, and run a real or simulated
   incident to confirm Beacon reaches it via `query_metric` with `source: 'grafana'`,
   `operation: 'listDatasources'` then `'queryDatasource'`.
4. (User Story 3) Add a `landfall-alertmanager` contact point (contracts/grafana-alertmanager-
   triggering.md's provisioning shape) pointing at the local Alertmanager, plus a worked-example
   alert rule with `service:`/`severity:` labels set **and a title that does not collide with any
   Prometheus/Loki rule name** (spec.md FR-007b — `GrafanaCoreApiElevatedErrorRate`, not
   `CoreApiElevatedErrorRate`). Trip it and confirm a local incident **opens** through the
   already-existing Alertmanager trigger path — attributed to Alertmanager, not a new "Grafana"
   provenance value. Re-trigger and confirm the *second* firing attaches rather than duplicating.
   An `attached` on the *first* firing means a title collision, not working dedup.

## Dev AWS environment

0. **Expect an instance replacement, and plan the apply around it** (research.md R9 — this step
   replaces the original quickstart's inverted check, which told you to confirm the *opposite*).
   Grafana's provisioning files need fetch lines in `user_data.sh.tftpl` as well as in
   `redeploy_compose`, and that file sits inside `user_data_replace_on_change = true`, so
   `terraform plan` **will** show `aws_instance.app` being replaced. That is correct and expected,
   not a signal to back out. Before applying, confirm the plan shows *only* the expected
   replacement plus the new SSM parameters, and re-read CLAUDE.md's warning about
   `app_source_revision` drift (`git fetch && git log --oneline HEAD..origin/dev`) so the apply does
   not also kick off a local Docker image build. Replacement is disruptive but no longer
   destructive: `envs/dev/main.tf:569-570` moved Postgres to RDS and Redis to ElastiCache on
   2026-08-21, and Caddy's TLS cache lives on `aws_ebs_volume.caddy_data`, which survives.
   **Do not** try to land only the `redeploy_compose` half to avoid the replacement — plan.md's
   "Deferred, with reason" records why that interim state is worse than the status quo, not better.
1. Apply. Then over SSM confirm every Grafana config path under `/opt/landfall/` (two files if the
   alerting provisioning is consolidated per research.md R12, four if it is split) is a real
   **file**, not a directory — a directory there is the first-boot-gap failure mode R9 describes,
   and it will abort the next `redeploy_compose` under `set -e`.
2. Over SSM confirm: the new container is `Up`, within the measured footprint (research.md R6:
   ≈89MB local ballpark; **record the real figure and the running-container count** on the actual
   instance — the inherited 150-440Mi headroom number predates the RDS/ElastiCache cutover and is
   of unknown accuracy today, so this measurement establishes a number rather than confirming one),
   and that the pre-existing OTel Collector/Prometheus/Alertmanager/Loki/Promtail containers are all
   still `Up` and healthy (the FR-008 regression check every prior feature in this sequence has run).
   Also confirm the deployed Grafana does **not** accept an unauthenticated request as Admin —
   local dev's `GF_AUTH_ANONYMOUS_ENABLED`/`GF_AUTH_ANONYMOUS_ORG_ROLE: Admin` pair must not have
   been copied into the AWS template (research.md R10).
3. Confirm Grafana's own datasource provisioning loaded correctly (`GET /api/datasources` through
   the same SSM-mediated access pattern used throughout this session — Grafana publishes no host
   port, so reaching it requires the same temporary-tunnel technique already used for Prometheus/
   Alertmanager's own UI screenshots) — Prometheus and Loki only, **not** Tempo (research.md R7).
4. Create a real service-account token against the real deployed Grafana. **Screenshot the
   token-creation screen, then immediately redact the token value** (a solid black rectangle over
   the token text, applied to the image file before it is saved anywhere durable) — this is the
   only screenshot in *this observability sequence* that shows a real, live, unmasked secret at
   capture time, and the redaction step is mandatory before the file exists anywhere outside memory.
   The docs site already has this exact shape elsewhere —
   `apps/docs/public/images/coralogix/create-key-reveal.jpg` — and it is the cautionary precedent
   as much as the stylistic one: it shipped unmasked and had to be fixed retroactively in commit
   `2ff7ef9`. Save as `apps/docs/public/images/grafana/<name>.jpg`.
5. Configure the connection for the real `landfall` organization through the real integrations
   wizard. Confirm test-connection succeeds (against `/api/datasources`, not `/api/health` —
   research.md R2) and the integration shows Configured. **Screenshot this** (connect-panel,
   test-connection-ok, integrations-list-configured — the same three-shot pattern as every prior
   feature) alongside the redacted token-creation shot from step 4.
6. Ask Beacon (or run a real/simulated incident) to list Grafana's datasources and query through
   one of them, confirming the response contains real data with correct provenance/citation.
7. Configure the `landfall-alertmanager` contact point and a real alert rule in the AWS
   deployment's own Grafana, generate a real matching condition, and confirm a real incident opens
   end to end: Grafana Unified Alerting → the existing, already-verified Alertmanager → the
   existing `/triggers/alertmanager` webhook → a new incident, attributed to Alertmanager, with the
   rule's own `service`/`summary` distinguishing it as a Grafana-authored rule. Re-fire and confirm
   attach-not-duplicate. **Screenshot the resulting incident** in the incidents list, matching the
   pattern already established for the Prometheus- and Loki-sourced incidents on the same page.

   **The pass condition on the first firing is `outcome: "opened"`, and an `"attached"` here is a
   real failure, not a quirk** — it means the rule's title collides with an existing
   Prometheus/Loki rule name, so Alertmanager produced a `groupKey` that already has an incident
   (contracts/grafana-alertmanager-triggering.md, research.md R4). Verify the rule title is
   distinct *before* firing rather than diagnosing it afterwards; the dedup query has no time bound,
   so a collision is permanent once the first incident exists.
8. Update `apps/docs/src/pages/integrations/Grafana.tsx` (new setup page) and the existing
   `apps/docs/src/pages/triggering/Alertmanager.tsx` (short addition, not forked — constitution
   item 4) with the real screenshots from steps 4-7. Update
   `apps/docs/src/pages/architecture/Integrations.tsx` to describe Grafana's place in the pipeline.
