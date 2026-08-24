# Research: Self-Hosted Loki Log Aggregation

> **Revision note (2026-08-21, mandatory senior design review, constitution v1.3.0).** Every
> reuse/mechanism claim was re-checked against the live source in this repo. The Landfall-side
> claims held up well — R6's central "zero new trigger-pipeline code" finding is **CONFIRMED**
> against `alertmanager-webhook.controller.ts`/`.guard.ts`/`normalize.ts`/`triggers.service.ts`
> (none of them reads a single Prometheus-specific field) — but **eight** claims were wrong or
> incomplete and are corrected in place, with R9–R14 added. The corrections that change *work*,
> not just wording:
> 1. **`deploy/aws/envs/dev/main.tf` DOES need a change** (R9). `module "logging"`'s `services`
>    list must gain `loki` and `promtail`, because the compose file's `awslogs-create-group:
>    "false"` means a container whose log group does not already exist as a Terraform-managed
>    group **never starts at all**. The plan's "No new variables expected" was wrong in the one
>    way that produces a dead deployment rather than a cosmetic gap.
> 2. **Loki's ruler as configured would silently deliver nothing** (R10). `enable_alertmanager_v2`
>    defaults to `false` (Loki posts to Alertmanager's **v1** API), and Alertmanager removed the
>    v1 API in v0.27.0 — this deployment pins `prom/alertmanager:v0.28.1`. Also, local ruler
>    storage requires rules under `<directory>/<tenant>/`, i.e. `/etc/loki/rules/fake/` when
>    `auth_enabled: false`; a rule file at the directory root loads zero rules, silently.
> 3. **`auth_enabled` / `X-Scope-OrgID` was never considered** (R11). Loki's own default is
>    multi-tenant; Landfall's own instance must set `auth_enabled: false` explicitly, and a
>    *customer's* Loki (spec.md FR-005/US2) usually will not have — so the plugin and the wizard
>    config schema both need an optional tenant-id field. Without it FR-005 is unshippable for
>    most real Loki deployments.
> 4. **`verify()` calling `/ready` cannot detect the failure FR-005 exists to prevent** (R11).
>    `/ready` answers before any tenant/auth check, so a Loki that 401s every real query verifies
>    as "connected" — precisely the "configured but unverified" outcome spec.md US2 acceptance
>    scenario 2 forbids. Use `/loki/api/v1/labels` instead (Prometheus's own `verify()` likewise
>    calls a real API endpoint, not `/-/ready`).
> 5. **R4's retention decision does not actually bound anything** (R4, corrected).
>    `limits_config.retention_period` is inert unless `compactor.retention_enabled: true` — the
>    compactor runs by default doing index compaction only. FR-003 would have shipped unmet.
> 6. **R2's "harmless log noise" is not harmless here** (R12). Every container on this instance
>    ships to CloudWatch, and this environment has a live 34 MB/day ingest alarm that OpenFGA's
>    verbosity already tripped once (issue #1099). Promtail also discovers *itself and Loki*,
>    which turns Loki's own push-rejection logging into a feedback loop.
> 7. **The Docker-socket mount is the most privileged thing on this box and the Constitution
>    Check did not mention it** (R13). `:ro` on the bind does not make the Docker API read-only.
> 8. **`describeLogGroups`'s param name is wrong in the contract** (R5, corrected). The
>    `discover_log_groups` shortcut sends `{ logGroupNamePrefix }`, not `{ label }`.
>
> Two claims were checked and **confirmed with a measurement** rather than left as assertions: the
> compose file's remaining SSM headroom (R8, ~3.6 KB of the 8192-char ceiling free after
> comment-stripping — two more service blocks fit comfortably) and the Collector's independence
> from Loki (R14 — the Collector config has no `logs:` pipeline at all, so nothing needs wiring
> into it).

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
   `reject_old_samples_max_age: 168h`, i.e. 7 days). `limits_config.reject_old_samples_max_age` is
   left at its default; no reason to widen it for a dev-scale, short-retention deployment.

   **CORRECTED by the senior design review**: the original text called this "expected, harmless
   log noise." It is expected; it is **not** harmless on *this* instance, for two compounding
   reasons that R12 develops in full — (a) every container here ships its own stdout to a metered
   CloudWatch log group behind a live 34 MB/day alarm, and (b) Promtail's Docker SD discovers
   **all** containers, itself and Loki included, so Loki's per-rejection log line is itself
   shipped back into Loki, whose rejection is logged again. The mitigations in R12 (drop
   `loki`/`promtail` from Promtail's own discovery via a relabel rule; `log_level: warn` on both)
   are not optional polish.

**Decision**: Promtail + `docker_sd_configs` targeting `/var/run/docker.sock` (bind-mounted) is
the shipping mechanism, confirmed against the real target container, not a synthetic stand-in.
Note the mount is written `:ro`, but that flag constrains only the socket **file**, not the Docker
API reachable through it — see R13 for the security posture this actually implies, which the
original draft's Constitution Check did not account for.

**Not recorded, and it should have been**: this live test ran Loki with `-config.file=<path>`, but
the research never captured *what that config contained*. That matters, because R11 shows the
run's success is only explicable if the config set `auth_enabled: false` — the single setting that
decides whether every query in this feature needs an `X-Scope-OrgID` header. The config committed
by this feature (`loki-config.yaml.tftpl` / `deploy/observability/loki-config.yaml`) must set it
explicitly rather than inherit it, and the first implementation task should re-run this exact
query against **that** file, not a remembered throwaway one.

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

**Decision (CORRECTED by the senior design review)**: `limits_config.retention_period: 24h` **plus
an explicitly retention-enabled compactor**:

```yaml
compactor:
  working_directory: /loki/compactor
  retention_enabled: true          # ← WITHOUT THIS, NOTHING IS EVER DELETED
  delete_request_store: filesystem
limits_config:
  retention_period: 24h
```

The original draft said "plus the `compactor` (bundled in Loki's single-binary mode, confirmed
running in the live test — `"this instance has been chosen to run the compactor"`) to actually
enforce it." **That inference does not hold.** The compactor runs by default performing *index
compaction only*; retention enforcement is a separate opt-in (`retention_enabled`), and
`delete_request_store` must be set or the compactor refuses to start with retention enabled. A
config carrying only `limits_config.retention_period` produces a Loki that reports a retention
period, logs the compactor line quoted above, and **never deletes a chunk** — i.e. spec.md FR-003
("MUST bound Loki's on-disk retention ... so log volume cannot silently exhaust the instance's
storage") would have shipped unmet, in exactly the silent way FR-003 exists to prevent. The
quickstart's AWS pass must verify a real deletion cycle or, at minimum, that the compactor logs
retention as enabled — not merely that the setting is present in the file.

24h — shorter than Prometheus's own retention window in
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
`instantQuery`/`rangeQuery`/`listAlerts` already do (verified against `tools.mjs`'s `query_metric`
input schema: `operation: z.string()`, gated only by `guards.mjs`'s `pairedCapability`, which
checks the name against the *plugin's own* advertised list — there is no fixed allow-list anywhere).

**CORRECTED by the senior design review — the shortcut tool's parameter name.** The original
contract gave `describeLogGroups` a `{ label?: string }` parameter. `discover_log_groups` does not
send that. Its callback is literally:

```js
callback: (i) => discover(i.source, 'describeLogGroups', { logGroupNamePrefix: i.prefix }),
```

so the only param that ever arrives via the shortcut tool is **`logGroupNamePrefix`**. Two
consequences the plugin must honor:
- `describeLogGroups` MUST read `logGroupNamePrefix` and use it to filter the returned label
  values by prefix. Otherwise the agent's prefix filter is silently ignored — the same latent
  defect `PrometheusPlugin.listMetrics` already carries (it reads `params['match']` while
  `discover_metrics` sends `{ Namespace }`), which is a precedent for the *shape* but not a reason
  to reproduce the bug.
- A `label` param may still be accepted (defaulting to `container`) for callers coming in through
  the generic `query_metric` tool, but it is not the shortcut path's vocabulary and must not be
  the only one.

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

### R6 verification (senior design review) — the Landfall side is CONFIRMED

This is the plan's highest-leverage claim, so it was checked line by line rather than by analogy.
Every file on Landfall's side of that webhook was read for a Prometheus-specific assumption that
would not hold for a Loki-originated alert. **There is none.**

| File | What it actually reads | Prometheus-specific? |
|---|---|---|
| `alertmanager-webhook.guard.ts` | the `X-Landfall-Alertmanager-Secret` header → SHA-256 → migration 0047's `SECURITY DEFINER` org resolver | No. Sees only the header; the body is never inspected. |
| `alertmanager-webhook.controller.ts` | `version` (`'4'`), `status` (`'firing'`), `groupKey`, `externalURL`, `alerts[].fingerprint` | No. All are Alertmanager's own envelope fields, emitted by Alertmanager regardless of which ruler fed it. |
| `normalize.ts` → `normalizeAlertmanager` | `commonLabels`/`groupLabels`/`commonAnnotations`, `alerts[0].labels`/`.annotations`/`.startsAt`; picks `alertname`, then `service` → `job`, `severity`, `summary`/`description` | No. Reads only labels/annotations, which come from the *rule*, not from the rule engine. |
| `triggers.service.ts` → `findAlertmanagerIncidentByGroupKey` | `payload->'externalRef'->>'system' = 'alertmanager'` AND `->>'id' = groupKey` | No. Dedup keys purely on `groupKey`. |
| `resolve.ts` + `libs/triggers/src/alertmanager.ts` | the raw `severity` label string → SEV bucket | No, but see the caveat below. |
| `alertmanager.yml(.tftpl)` route | `receiver: landfall`, `group_by: ['alertname']`, **no matchers** | No. It is a catch-all — a Loki-originated alert reaches the Landfall receiver with no config change, and gets its own group because its `alertname` differs. |

**Two label caveats that are load-bearing for the Loki rule, not for Landfall's code:**
1. `normalizeAlertmanager` derives the incident's entity hint from `service`, falling back to
   `job`. Prometheus attaches `job` to every alert automatically (it comes from the scrape
   target); **a Loki ruler alert has no `job` label unless the rule puts one there**, and a LogQL
   `sum(rate(...))` with no `by()` clause carries *no* result labels at all. The rule MUST set
   `service:` explicitly (the contract's example does) or the incident opens with an empty
   `entityHints`.
2. `alertmanagerSeverity` buckets the raw `severity` label; absent, it floors to SEV-3. The rule
   MUST set `severity:` from the same `critical`/`warning` vocabulary
   `prometheus-rules.yml.tftpl` uses (the contract's example does).

**What is NOT confirmed is the Loki side of the same path** — see R10. "Zero new Landfall code" is
true; "therefore nothing can go wrong" is not, and the two must not be collapsed.

## R7: Docs-site screenshot plan (constitution v1.2.0 item 1, spec.md FR-006)

Unlike the prior feature (which shipped placeholders and only retroactively added real
screenshots), this feature's docs page is written with real screenshots captured during
`quickstart.md`'s live-execution pass, before the page is considered done — no placeholder state
is committed at any point. Same pattern as `OtelPrometheus.tsx`: Settings → Integrations →
connect-panel, test-connection-ok, integrations-list-configured. The triggering side reuses the
existing `Alertmanager.tsx` triggering doc (R6 — no new triggering page needed, since the caller
is unchanged) with a short addition noting Loki's ruler as a second thing that can call the same
webhook, plus a real incidents-list screenshot showing a Loki-rule-sourced incident (User Story 3
ships — R6/R10), following the exact pattern already used there for the Prometheus-sourced one.

## R8: SSM parameter delivery for Loki/Promtail's config files

Same mechanism the prior feature established (research.md R8 there): comment-stripped config
rendered into a dedicated SSM `Advanced`-tier parameter per file, fetched by both
`user_data.sh.tftpl` (first boot) and `null_resource.redeploy_compose`'s SSM command (steady
state), each under the existing 8192-character ceiling. Loki's own config is small (well under the
limit even with the ruler's `alertmanager_url` and one rule group); Promtail's is smaller still.
No new delivery mechanism needed, only new parameters following the established shape.

**Verified against the live template, not assumed (senior design review).** The mechanism is
exactly as described — `main.tf`'s `docker_compose_rendered` strips whole-line comments with
`replace(..., "/(?m)^[ \\t]*#.*\\n/", "")`, each config file gets its own `aws_ssm_parameter` with
`tier = "Advanced"`, `null_resource.redeploy_compose` carries a `sha256(...)` trigger and a
`depends_on` entry per parameter plus one `aws ssm get-parameter ... > <file>` line in
`redeploy_commands`, and `user_data.sh.tftpl` carries the matching first-boot fetch. Two things the
original draft did not quantify or notice:

- **Headroom is real but finite.** Rendering the compose template with dev's actual flags
  (`containerized_db=false`, `use_managed_cache=true`, `deploy_keycloak=false`,
  `deploy_sandbox=true`) and applying the same comment-stripping regex gives ≈4.5 KB against the
  8192-char ceiling — **≈3.6 KB free**. Two ~400-char service blocks plus a `loki-data:` volume
  entry fit comfortably. Recorded as a measurement so a future feature has a number to budget
  against rather than the template's own now-stale "already close to the ceiling" comment.
- **`user_data.sh.tftpl` is inside the instance replace hash.** `aws_instance.app` sets
  `user_data_replace_on_change = true` (main.tf:277). Adding the two first-boot fetch lines
  therefore **destroys and recreates the dev app instance** — this is not avoidable while the
  fetch list is per-parameter-name, and it directly contradicts the quickstart's original step-1
  instruction to "confirm the plan does not touch `aws_instance.app`". See R9 for the sequencing
  this forces.

---

*R9–R14 were added by the mandatory senior design review (constitution v1.3.0, 2026-08-21). Each
records something the original Phase 0 pass either got wrong or never asked.*

## R9: What `deploy/aws/envs/dev/main.tf` actually needs — the plan's "no new variables" claim is wrong

**The original claim**: "`deploy/aws/envs/dev/main.tf` — No new variables expected — this feature
adds no new secret."

**Finding [LIVE — source read directly]**: The premise is right (no new secret) and the conclusion
is wrong. `envs/dev/main.tf` needs two changes, one of which is the difference between a working
deployment and a dead one.

1. **`module "logging"`'s `services` list MUST gain `"loki"` and `"promtail"` (blocking).** The
   compose template's shared `x-logopts` anchor sets `awslogs-create-group: "false"`, and the
   logging module's own comment states the consequence explicitly:

   > "the awslogs driver's `awslogs-create-group: "false"` means these MUST already exist as
   > Terraform-managed groups before the containers can start at all — an omission here is not
   > cosmetic, it is a container that never comes up."

   That comment exists precisely *because* the prior feature had to add `otel-collector`,
   `prometheus`, `alertmanager` there. Loki and Promtail are in exactly the same position. Without
   this, the two containers crash-loop on startup and the whole feature is inert — and it will
   look like a Loki configuration problem, not a Terraform one.

2. **`retention_days` SHOULD gain `loki = 3` and `promtail = 3`**, matching the "volume, not value"
   tier `caddy`/`nats`/`otel-collector`/`prometheus`/`alertmanager` already sit in. Omitting them
   is not fatal (they fall through to `default = 7`) but it doubles their CloudWatch retention
   cost for logs that are, by definition, telemetry about telemetry. R12 explains why these two in
   particular should not be given the benefit of the doubt.

**Sequencing consequence (from R8's `user_data_replace_on_change` finding).** Because
`user_data.sh.tftpl` must also change, the AWS rollout is **not** the targeted, no-replacement
`terraform apply -target=...redeploy_compose` the quickstart originally described. It is a real
instance replacement. What that costs, explicitly:

- **Lost**: every docker *named volume* on the root disk — `prometheus-data`, `alertmanager-data`,
  `nats-data`, and the new `loki-data`. Prometheus's 3d of metrics and Alertmanager's silence
  state go with it. Acceptable (this environment's whole storage posture is already declared
  ephemeral), but it must be a decision, not a surprise.
- **Survives**: the dev database (RDS — `containerized_db = false` for dev), the cache
  (ElastiCache — `use_managed_cache = true`), and Caddy's ACME material (bind-mounted from the
  separate `aws_ebs_volume.caddy_data`, which is why that volume exists).
- **Guardrail still applies**: CLAUDE.md's rule about `app_source_revision` drift triggering a
  local `docker build` + ECR push is *more* relevant here, not less. `git fetch && git log
  --oneline HEAD..origin/dev` before the apply, and read the plan output before confirming.

**Alternative considered and deferred, not rejected**: replacing `user_data.sh.tftpl`'s
per-parameter-name fetch list with a single `aws ssm get-parameters-by-path
/landfall-compose/${environment}/` loop that writes one file per parameter. That would make every
*future* config-file addition replacement-free — a genuinely better design, and this is the second
feature in a row to pay the replacement toll. It is deferred because it is a change to the boot
path of the only dev instance, and bundling a boot-path refactor into a feature that already
forces one replacement doubles the blast radius of a bad apply. Recorded in plan.md's "Deferred,
with reason" so the third feature to hit this has the argument already written.

## R10: Does Loki's ruler actually deliver to `prom/alertmanager:v0.28.1` as configured?

**Question the original draft never asked.** R6 established that Loki's ruler speaks "the exact
same Prometheus-compatible alerting API." True — but *which version* of that API, and does the
pinned Alertmanager still serve it?

**Finding**: The ruler config in `contracts/loki-ruler-triggering.md` as originally written would
have delivered **nothing**, silently, for two independent reasons.

1. **`enable_alertmanager_v2` defaults to `false`.** Loki's ruler (inherited from Cortex) posts to
   Alertmanager's **v1** endpoint `/api/v1/alerts` unless this is set. Alertmanager **removed the
   v1 API in v0.27.0**; this deployment pins `prom/alertmanager:v0.28.1` in both
   `docker-compose.yml.tftpl` and `deploy/docker/docker-compose.yml` — a pin the *prior* feature
   was forced to raise from v0.27.0 to v0.28.1 for the `http_headers` field, so there is no
   version of this stack where the v1 API is available. The failure mode is the worst kind: the
   rule evaluates, the ruler reports it firing, and the notification 404s into a log line nobody
   reads. **`ruler.enable_alertmanager_v2: true` is mandatory**, not optional hardening.
2. **Local rule storage is tenant-scoped on disk.** With `ruler.storage.type: local`, Loki expects
   rules at `<local.directory>/<tenant id>/<file>.yml`. With `auth_enabled: false` (R11) the
   tenant id is the literal `fake`, so the rule group must be mounted at
   **`/etc/loki/rules/fake/rules.yml`**, not `/etc/loki/rules/rules.yml`. A file at the directory
   root loads **zero** rule groups and logs nothing alarming.

**Decision**: R6's architectural conclusion stands unchanged and is confirmed — Loki's ruler →
the existing Alertmanager → the existing, unchanged `/triggers/alertmanager` webhook, with zero
new Landfall code. But the ruler block must carry `enable_alertmanager_v2: true` and the rule file
must land under the `fake/` tenant directory. Both are verified as part of the quickstart's US3
step by checking Loki's `/loki/api/v1/rules` (which must list the group) and Alertmanager's own
`/api/v2/alerts` (which must show the alert arriving) **before** looking for a Landfall incident —
three checkpoints, so a failure localizes instead of presenting as "triggering doesn't work."

## R11: `auth_enabled`, `X-Scope-OrgID`, and why `verify()` must not call `/ready`

**Question the original draft never asked.** Loki is multi-tenant by default. Which tenancy mode
does this run in, and what does a *customer's* Loki (spec.md FR-005 / User Story 2) run in?

**Finding**: Three connected consequences.

1. **Landfall's own instance must set `auth_enabled: false` explicitly.** Loki's own default is
   the multi-tenant mode, in which every `/loki/api/v1/*` request without an `X-Scope-OrgID`
   header is rejected. R2's live test succeeded, which means its throwaway config set this — but
   the research never recorded the config (see R2's correction), so it must be set deliberately in
   the committed file rather than inherited by luck.
2. **A customer's Loki frequently will NOT have it false**, and Grafana Cloud's Loki requires a
   tenant id outright. So `LokiPluginConfig` and `LokiIntegrationConfig` both need an optional
   **`tenantId`** field, sent as the `X-Scope-OrgID` header on every request when present. Without
   it, FR-005 ("an organization admin MUST be able to connect their own Loki") is unshippable for
   most real-world Loki deployments — and it fails at *query* time, long after the wizard said
   "Configured." This is a one-field addition now and a schema migration later.
3. **`verify()` must call `/loki/api/v1/labels`, not `/ready`.** `/ready` is answered by Loki's
   server before any tenancy or auth handling, so a multi-tenant Loki with no tenant id configured
   returns a healthy `/ready` and then rejects every real query. That is precisely the outcome
   spec.md US2 acceptance scenario 2 forbids ("the save is refused with a clear reason rather than
   silently stored as 'configured but unverified'"). `/loki/api/v1/labels` is equally cheap and
   read-only, and it exercises the same code path — base URL + auth headers + tenant header — that
   the plugin's real queries will. It also matches the precedent properly: `PrometheusIntegration
   Adapter.verify()` calls `/api/v1/status/buildinfo`, a real API endpoint, **not** `/-/ready`.
   The original draft's "`/ready` (cheap, unauthenticated-by-Loki-itself, read-only)" read the
   "unauthenticated" property as a feature; it is the defect.

## R12: Log-volume blowback — Promtail on an instance whose every container ships to CloudWatch

**Question the original draft never asked.** What happens to this environment's *existing*
CloudWatch bill and alarm when two new containers join, one of which tails every other container?

**Finding [LIVE — source read directly]**: `deploy/aws/envs/dev/main.tf` sets
`daily_ingest_alarm_bytes = 35651584` (34 MB/day, a 1 GB/month allocation) on
`landfall-dev-log-ingest-daily`, which sums `AWS/Logs IncomingBytes` across every group in this
environment. That alarm has already been tripped for real once — issue #1099, where OpenFGA's
per-gRPC-call INFO logging was ~85% of dev's entire daily ingest (29.5 MB of ~35 MB on 2026-08-09)
and had to be turned down to `warn`. Adding Loki and Promtail introduces three new sources of
exactly that failure mode:

1. **Loki logs a line per rejected push.** R2 already observed `400 entry ... has timestamp too
   old` at volume on first start, and that recurs on every container restart that replays the
   dual-logging backfill.
2. **Promtail discovers itself and Loki.** `docker_sd_configs` enumerated *all 10* running
   containers in R2's test with zero per-container configuration — which necessarily includes
   `promtail` and `loki`. So Loki's rejection line is shipped to Loki, and Promtail's own report
   of shipping it is shipped too. This is a feedback loop, bounded only by rate limits.
3. **Both containers' own stdout goes to CloudWatch** via the `x-logopts` anchor, like every other
   service on the box.

**Decision** — three mitigations, all cheap, none optional:
- Promtail's `relabel_configs` **drop** targets whose container name matches `loki` or `promtail`.
  Landfall's own log aggregation has no need to aggregate its own log aggregator, and this breaks
  the loop at its source.
- `server.log_level: warn` on **both** Loki and Promtail, the same lever and the same reasoning
  applied to OpenFGA in #1099. Loki's default `info` narrates every push and query.
- `retention_days` of 3 for both groups (R9), the tier the rest of the observability stack uses.

The quickstart's AWS pass must check `landfall-dev-log-ingest-daily`'s state after 24h of real
running — not only the RAM figure. RAM was the constraint spec.md FR-010 named; log ingest is the
constraint this environment has actually breached before.

## R13: The Docker socket is the most privileged thing on this instance

**Question the original draft under-asked.** The plan's Project Structure noted Promtail is "the
ONLY container on this instance needing that access; scope it narrowly," but the Constitution
Check called this feature a "net simplification" on Principle II (Security & Multi-Tenant
Isolation) without mentioning the socket at all.

**Finding**: Mounting `/var/run/docker.sock` grants the container full control of the Docker
daemon — creating privileged containers, mounting the host filesystem, reading every other
container's environment (which on this box includes the whole `.env`). **The `:ro` flag does not
mitigate this.** It marks the socket *file* read-only; the Docker API reached through it is a
request/response protocol, and every write operation is a `POST` the daemon serves regardless. A
`:ro` Docker socket mount is functionally root on the host. Writing `:ro` and treating the risk as
addressed is the specific error worth naming here.

**Decision**: Accept the mount, with the reasoning recorded rather than implied:
- There is no alternative that satisfies FR-002 + FR-009 together. The `filelog` receiver needs a
  file the `awslogs` driver never writes (R1); switching to `json-file` is the CloudWatch
  regression FR-009 forbids; running both drivers is not something Docker supports.
- The blast radius is bounded by what Promtail *is*: a stock upstream image, no `ports:`, no
  inbound network path, no user-supplied configuration, on an instance that already runs
  `docker compose` as root via SSM Run Command. It adds no *new* trust boundary — it extends an
  existing one to a new upstream image.
- **The mitigation that exists and is deferred**: a `tecnativa/docker-socket-proxy` sidecar
  restricted to `CONTAINERS=1`/`GET`-only, with Promtail pointed at the proxy instead of the
  socket. That genuinely does make the access read-only. It is a third container (~10 MB) and a
  fourth config file, and it is deferred rather than dismissed — recorded in plan.md's "Deferred,
  with reason" as the thing to do if a second socket consumer ever appears, or if this instance
  ever stops being a single-tenant dev box.

Principle II's honest verdict is therefore **PASS with a recorded, bounded exception** — not the
unqualified "net simplification" the original Constitution Check claimed.

## R14: Loki does NOT need to be wired into the OTel Collector's pipeline

**Question (spec.md floated "the OTel Collector's own filelog/loki exporter" as an alternative, and
someone reading that could reasonably assume Loki must appear in the Collector's config).**

**Finding [LIVE — source read directly]**: `deploy/observability/otel-collector-config.yaml`
declares exactly two pipelines, `traces` and `metrics`. There is **no `logs:` pipeline**, no
`filelog` receiver, and no log-shaped exporter. Loki is entirely independent of the Collector:
Promtail writes to Loki's own push API directly, and nothing in the Collector's config needs to
change. Confirmed — the original plan's implicit assumption is correct, and it is now explicit.

Two adjacent notes so they are not rediscovered later:
- The Collector image *is* `otel/opentelemetry-collector-contrib`, which does ship a `filelog`
  receiver, so the alternative was technically available — R1's rejection stands on the missing
  file, not on a missing component.
- One alternative R1 did not list: core-api emitting OTLP **logs** from its own SDK to the
  Collector, with the Collector exporting to Loki's native OTLP endpoint (`/otlp/v1/logs`, present
  in Loki 3.x). This is a real and arguably cleaner architecture, and it is rejected for a
  specific reason rather than overlooked: it requires changing how core-api logs, which spec.md
  FR-002 explicitly forbids ("without requiring any change to how core-api itself logs today").
  Worth revisiting only if that constraint is ever relaxed.
- Prometheus has no scrape job for Loki's own `/metrics`. Not required by any FR, and deliberately
  not added here — Loki's operational metrics are a separate, small follow-up, and adding a scrape
  target is not free against R12's ingest budget.
