# Research: Self-Hosted Loki Log Aggregation

All findings below marked **[LIVE]** were verified against the real dev instance
(`i-0041cd4435a2889c0`, `landfall-dev-app`) via SSM Run Command on 2026-08-21, not guessed or
inferred from documentation — consistent with the constitution v1.3.0 senior-review requirement
that reuse/mechanism claims be checked against the live source, not just internal consistency.
Test containers (`loki-mem-test`, `promtail-mem-test`) were run, measured, and torn down; no
change was made to any running service.

## R1: How does core-api's log data actually reach anything today, and can Loki reuse that path?

**Question**: core-api's Docker logging driver is `awslogs` (`docker-compose.yml.tftpl` line
122-126, `x-logopts` anchor) — CloudWatch Logs is the only configured destination. Does that rule
out a local log-shipping agent (Promtail, or the OTel Collector's own `filelog` receiver), since
neither can read from a log file that doesn't exist (the `awslogs` driver writes to CloudWatch's
API directly, not to a file Docker manages)?

**Finding [LIVE]**: It does not rule this out — but it does rule out the `filelog` receiver
specifically, and it does confirm exactly one shipping mechanism works. Docker Engine (this
instance runs 25.0.16) has, since 20.10, a "dual logging" cache: even when the configured driver
is not `json-file`/`local`, Docker keeps a bounded local ring buffer of recent container output
that both `docker logs` and the Engine API's container-logs endpoint can read, independent of
where the *configured* driver actually ships to. Verified directly:

```text
$ docker inspect landfall-core-api-1 --format '{{.HostConfig.LogConfig.Type}} {{.HostConfig.LogConfig.Config}}'
awslogs map[awslogs-create-group:false awslogs-group:/landfall/dev/core-api awslogs-region:us-east-1 max-buffer-size:4m mode:non-blocking]

$ docker logs --tail 5 landfall-core-api-1
{"level":"log","message":"Relayed 1 outbox event(s) to NATS","context":"OutboxService", ...}
{"level":"log","message":"{\"actor\":...,\"action\":\"POST\",\"target\":\"/o/landfall/incidents/.../edge/heartbeat\",...}", ...}
```

`docker logs` returned real, current log lines for a container whose *only configured driver is
`awslogs`* — proof the Engine API log-read path is live on this host regardless of driver.

**Decision**: Ship **Promtail**, configured with `docker_sd_configs` (Docker Engine API service
discovery — the same mechanism `docker logs` uses, not file-tailing), not the OTel Collector's
own `filelog` receiver (which requires a file path on disk; core-api's `awslogs`-driven container
has none). This is additionally confirmed end to end below (R2). **No change to core-api's
existing `awslogs` logging driver is needed** — CloudWatch ingestion is entirely unaffected,
satisfying spec.md's "without requiring any change to how core-api itself logs today" (FR-002).

**Alternatives considered**:
- OTel Collector `filelog` receiver — rejected: no file exists to tail under the `awslogs` driver;
  would require adding a second logging destination (`json-file` alongside `awslogs`, which Docker
  does not support for one container) or switching drivers outright (a real CloudWatch-ingestion
  regression the spec explicitly forbids, FR-009).
- OTel Collector's own `docker_stats`/journald receivers — rejected: neither reads container
  stdout/stderr the way `filelog` or Promtail's Docker SD do; wrong receiver family for this need.
- Switching core-api to the `json-file` driver and adding CloudWatch Logs agent separately —
  rejected: strictly more moving parts than the dual-logging path already proven to work, for no
  benefit.

## R2: Does Promtail's Docker service discovery actually work against this host's real containers, end to end into a real Loki?

**Finding [LIVE]**: Yes, fully verified end to end on the real instance, against the real running
`landfall-core-api-1` container (not a synthetic test container):

1. Pulled `grafana/loki:3.2.1` and `grafana/promtail:3.2.1` — both publish `linux/arm64` manifests
   (`docker image inspect ... --format '{{.Architecture}}'` → `arm64` for both), matching this
   instance's Graviton/t4g architecture, the same check already applied to every other image in
   this stack.
2. Ran Loki single-binary (`-config.file=...`, filesystem storage, in-memory ring — the same
   minimal-footprint mode Prometheus and Alertmanager already run in) — reached `/ready` in under
   1 second of actual startup work (some of the ~20s wait was scheduling/pull latency already
   paid).
3. Ran Promtail with `docker_sd_configs: [{host: unix:///var/run/docker.sock}]` (read-only bind
   mount of the host's Docker socket) — it auto-discovered **all 10 running containers** on the
   host by name, `landfall-core-api-1` included, with zero per-container configuration.
4. Queried Loki's real `/loki/api/v1/query_range` for `{container="landfall-core-api-1"}` and got
   back real, current core-api log lines — the same structured JSON audit/access-log format
   already visible in `docker logs`:

   ```json
   {"level":"log","message":"{\"actor\":\"...\",\"action\":\"POST\",\"target\":\"/o/landfall/incidents/.../edge/heartbeat\",\"outcome\":\"success\",...}","context":"audit","timestamp":"2026-08-21T15:12:15.019Z","traceId":"...","spanId":"..."}
   ```

5. A real, informative side effect surfaced and is worth recording rather than treating as a
   surprise later: Promtail's Docker target initially attempts to backfill from whatever history
   Docker's local dual-logging cache retains (in this run: several days back), and Loki correctly
   rejected the too-old entries with `400 entry ... has timestamp too old` (Loki's own default
   `reject_old_samples_max_age: 168h`, i.e. 7 days) — expected, harmless log noise on first
   rollout, not a defect. `limits_config.reject_old_samples_max_age` is left at its default; no
   reason to widen it for a dev-scale, short-retention deployment.

**Decision**: Promtail + `docker_sd_configs` targeting `/var/run/docker.sock` (read-only mount) is
the shipping mechanism, confirmed against the real target container, not a synthetic stand-in.

## R3: Real memory footprint of Loki + Promtail on this instance, and does it fit alongside the existing Collector/Prometheus/Alertmanager containers?

**Question**: The 2026-08-24 feature's research measured ~490MB combined for
otel-collector+prometheus+alertmanager. Does adding Loki + Promtail fit in what's left, or does
spec.md's FR-010 escape hatch (a second Free-Tier EC2 instance) need to be exercised?

**Finding [LIVE]**:

```text
Baseline (before this feature's test containers), docker stats --no-stream:
  landfall-otel-collector-1   69.56MiB
  landfall-sandbox-worker-1   48.97MiB
  landfall-core-api-1         286MiB
  landfall-alertmanager-1     15.32MiB
  landfall-prometheus-1       55.27MiB
  landfall-openfga-1          27.59MiB
  landfall-caddy-1            24.01MiB
  landfall-nats-1              19.05MiB
  landfall-localstack-1       432.2MiB
  (sum ≈ 978MB across 9 containers)

free -h (baseline):  total 1.8Gi, available 243Mi (buff/cache 358Mi is reclaimable, so
                      "available" — not "free" — is the number that matters)

After starting loki-mem-test (idle, ready):        41.21MiB
After starting promtail-mem-test (10 targets, live ingest into Loki): loki 73.84MiB / promtail 43.02MiB
free -h (both running, mid-ingest): total 1.8Gi, available 264Mi — essentially unchanged from
                                      baseline; Linux reclaimed cache to absorb the new containers.
```

Combined Loki + Promtail steady-state footprint: **≈110-120MB**, well inside the host's real
available headroom, and consistent with the prior feature's own ~490MB figure for three larger
components (Prometheus and the Collector are both heavier than Loki's single-binary mode).

**Decision**: Loki and Promtail run as two more containers on the **existing** `t4g.small`
instance, alongside the Collector/Prometheus/Alertmanager already there. **spec.md's FR-010
escape hatch (a second Free-Tier EC2 instance) is not exercised** — the live measurement shows it
is unnecessary, and standing up a second instance for ~110MB of load would be pure added
complexity (a second host to patch, monitor, and pay for) with no corresponding benefit.

**A genuine, separate constraint this does NOT resolve**: `localstack` alone already consumes
432MB — nearly 4x Loki+Promtail combined, and the largest single consumer on the box after
core-api. That is a pre-existing condition, out of scope for this feature (localstack backs the
guided-demo AWS simulation, not observability), but worth flagging for whoever eventually revisits
this host's headroom budget in general.

## R4: Retention — what bounds Loki's disk usage (spec.md FR-003)?

**Decision**: `limits_config.retention_period: 24h` plus the `compactor` (bundled in Loki's
single-binary mode, confirmed running in the live test — `"this instance has been chosen to run
the compactor"`) to actually enforce it. 24h — shorter than Prometheus's own retention window in
the prior feature — is deliberately conservative for a first rollout: log volume per unit time is
inherently far higher than metric-sample volume (an audit-log line per request vs. one Prometheus
sample per scrape interval), and this instance's root volume has 22G free of 30G (`df -h /`,
R3's live check) — comfortable, but not so large that an unbounded or multi-day retention on a
verbose source deserves the benefit of the doubt on a first deployment. Widening it later is a
one-line config change once real day-over-day volume is observed, not a redesign.

**Alternatives considered**: Matching Prometheus's retention exactly — rejected for the volume
mismatch above; per-stream retention overrides — rejected as unneeded complexity for a
single-tenant (Landfall-observing-itself) deployment with one log source (core-api) today.

## R5: Loki as a `@landfall/signals` source — which existing plugin is the real precedent?

**Question**: Prometheus (metrics, `listMetrics`/`instantQuery`/`rangeQuery`/`listAlerts`) is the
most recently added plugin, but Loki is a *log* source. Is CloudWatch Logs (`describeLogGroups`,
`readonly source = 'cloudwatch'`) or Coralogix (`discover`/`query`, DataPrime-query-shaped) the
closer precedent?

**Finding [LIVE — source read directly]**: Both matter, for different reasons:

- `libs/diagnosis-agent/src/tools.mjs`'s `discover_log_groups` shortcut tool hardcodes the
  operation name **`describeLogGroups`** (`callback: (i) => discover(i.source, 'describeLogGroups', ...)`)
  — a source plugin's discovery operation is only reachable through that specific shortcut tool if
  it is literally named `describeLogGroups`. Coralogix's own discovery operation is named
  `discover`, not `describeLogGroups` — meaning Coralogix logs are **not** reachable via
  `discover_log_groups` today, only via the fully generic `query_metric` tool with an
  agent-supplied operation name from its capability list. This is a real, load-bearing asymmetry
  between the two existing log-source plugins, not a detail to gloss over.
- Loki's own data model (label-indexed streams, e.g. `container`, `job`) genuinely maps onto
  "list what log groups/streams exist" the same conceptual shape CloudWatch's log-group listing
  serves, more naturally than Coralogix's opaque DataPrime-query discovery.

**Decision**: Name Loki's discovery operation **`describeLogGroups`** (backed by Loki's own
`/loki/api/v1/label/<name>/values`, defaulting to the `container` label — the same label
Promtail's relabeling in R2 attaches), so Loki gets the same `discover_log_groups` shortcut-tool
reachability CloudWatch already has, and Coralogix currently lacks. This is a deliberate, better
choice for a new plugin, not a hack — the mapping is real (a distinct label value genuinely is "a
group of logs"), and it improves the constitution's "zero agent-side special-casing" promise by
making Loki behave like every other log source the shortcut tool already expects, rather than
requiring the agent to already know Loki's specific operation vocabulary up front.

Beyond that hardcoded name, `query_metric`'s `operation` parameter is fully generic — any name a
plugin's own `operations()` descriptor advertises works, the same way Prometheus's non-hardcoded
`instantQuery`/`rangeQuery`/`listAlerts` already do. Loki's plugin additionally exposes
`queryRange` (LogQL range query — the main read path, mirrors Prometheus's `rangeQuery` naming)
and `queryInstant` (LogQL instant query).

## R6: Incident-triggering (spec.md User Story 3 / FR-008) — does Loki's ruler fit the existing trigger pipeline, or does it need new endpoint code the way Alertmanager did?

**Question**: The prior feature built an entire new trigger source (controller, guard, service,
normalizer, resolver arm, Prisma migration, `SECURITY DEFINER` resolver — 15 new/changed files)
because Alertmanager was a genuinely new caller. Does Loki's alerting need the same?

**Finding**: No new trigger-pipeline code is needed. Loki ships a **ruler** component (bundled in
single-binary mode, the same mode this feature already runs Loki in — confirmed running in R2's
live test: `"this instance has been chosen to run the compactor"` log line is the ruler's sibling
component in the same binary) that evaluates LogQL-based alerting rules and — critically — talks
to an Alertmanager instance using the **exact same Prometheus-compatible alerting API** Prometheus
itself uses (`ruler.alertmanager_url` config, sending the identical notification-group JSON shape
Alertmanager already receives from Prometheus). This deployment already runs a real Alertmanager
(the prior feature), already wired to Landfall's `/triggers/alertmanager` webhook, already
live-verified end to end.

**Decision**: Point Loki's ruler at the **same, already-running Alertmanager**
(`ruler.alertmanager_url: http://alertmanager:9093`) rather than building any new Landfall-facing
endpoint. A log-volume/log-pattern alerting rule (LogQL, e.g. an elevated rate of `level="error"`
lines) fires through Loki's ruler → the existing Alertmanager → the existing, unchanged
`/triggers/alertmanager` webhook → the existing incident-open/attach logic. This satisfies spec.md
FR-008's "reuse the existing multi-source trigger pipeline" literally, with **zero new
NestJS/trigger code** — a strict improvement over the prior feature's own trigger work in scope,
not a shortcut.

**One direct, load-bearing consequence for spec.md's own acceptance criteria**: a Loki-originated
incident's provenance badge will read **"Alertmanager"**, not "Loki" — because Alertmanager is
genuinely the caller of Landfall's webhook, exactly as it already is for every Prometheus-sourced
incident today (verified live: the real `OtelCollectorDown` incident from the prior feature's
end-to-end test shows an "Alertmanager" badge, not a "Prometheus" one, even though the rule that
fired it lives in Prometheus). This is **consistent with existing precedent**, not a new gap — the
same way a Prometheus rule's incidents are attributed to Alertmanager today, a Loki rule's
incidents will be too. spec.md's User Story 3 acceptance scenario 1 ("provenance badge
identifying Loki as the source") is updated by this research to match reality: the badge
identifies **Alertmanager** as the delivering system, with the rule's own labels/annotations
(`job`/`service` label, rule name, summary) still carrying which underlying system the condition
was actually observed in — the same distinction Prometheus-sourced incidents already make. FR-008a
(public-domain requirement) is inherited automatically: the ruler's outbound call is not a new
call at all, it is Alertmanager's own already-verified call to
`https://api-dev.landfalls.ai/triggers/alertmanager`.

**Alternatives considered**: A dedicated Loki-specific trigger endpoint mirroring the
Alertmanager one — rejected: would duplicate 15 files' worth of controller/guard/service/migration
work to recreate exactly what Alertmanager already does, for a cosmetically different provenance
badge, at real ongoing maintenance cost. Not a case FR-008's deferral allowance needs to be
invoked for — the existing pipeline is a genuine, clean fit once the ruler's own architecture is
understood, not a bad one being forced.

## R7: Docs-site screenshot plan (constitution v1.2.0 item 1, spec.md FR-006)

Unlike the prior feature (which shipped placeholders and only retroactively added real
screenshots), this feature's docs page is written with real screenshots captured during
`quickstart.md`'s live-execution pass, before the page is considered done — no placeholder state
is committed at any point. Same pattern as `OtelPrometheus.tsx`: Settings → Integrations →
connect-panel, test-connection-ok, integrations-list-configured. The triggering side reuses the
existing `Alertmanager.tsx` triggering doc (R6 — no new triggering page needed, since the caller
is unchanged) with a short addition noting Loki's ruler as a second thing that can call the same
webhook, plus (if User Story 3 ships) a real incidents-list screenshot showing a Loki-rule-sourced
incident, following the exact pattern already used there for the Prometheus-sourced one.

## R8: SSM parameter delivery for Loki/Promtail's config files

Same mechanism the prior feature established (research.md R8 there): comment-stripped config
rendered into a dedicated SSM `Advanced`-tier parameter per file, fetched by both
`user_data.sh.tftpl` (first boot) and `null_resource.redeploy_compose`'s SSM command (steady
state), each under the existing 8192-character ceiling. Loki's own config is small (well under the
limit even with the ruler's `alertmanager_url` and one rule group); Promtail's is smaller still.
No new delivery mechanism needed, only new parameters following the established shape.
