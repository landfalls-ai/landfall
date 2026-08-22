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
   about standing the container up for the first time.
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
   alert rule with `service:`/`severity:` labels set. Trip it and confirm a local incident opens
   through the already-existing Alertmanager trigger path — attributed to Alertmanager, not a new
   "Grafana" provenance value. Re-trigger and confirm it attaches rather than duplicating.

## Dev AWS environment

1. `terraform plan` scoped to the new Grafana SSM parameters/service block; confirm it does not
   force an `aws_instance.app` replacement unless a `user_data.sh.tftpl` change is genuinely needed
   (unlike the Loki feature, this one should not need first-boot fetch lines if Grafana's
   provisioning files are delivered the same way as the four existing config files, which are
   fetched by `redeploy_compose` on every apply, not only at first boot).
2. Apply, then over SSM confirm: the new container is `Up`, within the measured footprint
   (research.md R6: ≈89MB local ballpark; confirm the real figure on the actual instance, don't
   just carry over the laptop number), and that the pre-existing OTel Collector/Prometheus/
   Alertmanager/Loki/Promtail containers are all still `Up` and healthy (the FR-008 regression
   check every prior feature in this sequence has run).
3. Confirm Grafana's own datasource provisioning loaded correctly (`GET /api/datasources` through
   the same SSM-mediated access pattern used throughout this session — Grafana publishes no host
   port, so reaching it requires the same temporary-tunnel technique already used for Prometheus/
   Alertmanager's own UI screenshots) — Prometheus and Loki only, **not** Tempo (research.md R7).
4. Create a real service-account token against the real deployed Grafana. **Screenshot the
   token-creation screen, then immediately redact the token value** (a solid black rectangle over
   the token text, applied to the image file before it is saved anywhere durable) — this is the
   one screenshot in this entire sequence that shows a real, live, unmasked secret at capture time,
   and the redaction step is mandatory before the file exists anywhere outside memory.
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
8. Update `apps/docs/src/pages/integrations/Grafana.tsx` (new setup page) and the existing
   `apps/docs/src/pages/triggering/Alertmanager.tsx` (short addition, not forked — constitution
   item 4) with the real screenshots from steps 4-7. Update
   `apps/docs/src/pages/architecture/Integrations.tsx` to describe Grafana's place in the pipeline.
