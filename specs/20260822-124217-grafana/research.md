# Research: Self-Hosted Grafana Integration

> **Revision note (2026-08-22, mandatory senior design review, constitution v1.3.0).** Every
> reuse/mechanism claim was re-checked against the live source in this repo. The plan's two
> highest-leverage claims split: the **triggering** claim holds, the **infrastructure-delivery**
> claim does not.
>
> **CONFIRMED (checked file by file, not by analogy):**
> - **Zero new Landfall-facing trigger code (R4).** `alertmanager-webhook.guard.ts`,
>   `alertmanager-webhook.controller.ts`, `normalize.ts`'s `normalizeAlertmanager`,
>   `resolve.ts`'s `alertmanager` arm, `triggers.service.ts`'s `ingestAlertmanager` and its
>   `groupKey` dedup query, and `alertmanager.yml.tftpl`'s route
>   (`route: receiver: landfall`, **no matchers** — a genuine catch-all) contain **no**
>   Prometheus- or Loki-specific assumption. Every field the chain reads (`version`, `status`,
>   `groupKey`, `commonLabels`, `commonAnnotations`, `alerts[0].startsAt`,
>   `alerts[0].fingerprint`, `externalURL`) is produced by **Alertmanager itself** when it
>   notifies the `landfall` receiver, not by whatever pushed the alert into it.
> - **The six signals wiring points (R5, contracts/grafana-signal-plugin.md)** match
>   `plugin.ts`/`plugins/index.ts`/`proxy.ts`/`tenant-credential-resolver.ts`/`types.ts`/
>   `integrations.service.ts` exactly; `configSchema`'s `'url'`/`'secret'`/`'text'` vocabulary is
>   real (`libs/integrations/src/types.ts:13`); `VERIFY_BEFORE_SAVE` is a real `Set`
>   (`integrations.service.ts:81`); `sourceMeta.ts:42` really does have the graceful unknown-id
>   fallback the plan calls optional.
> - **Zero agent-side special-casing (R5).** `query_metric`'s `operation` is `z.string()`
>   (`tools.mjs:100`) — fully generic; the two shortcut tools hardcode `'listMetrics'` and
>   `'describeLogGroups'` (`tools.mjs:75/87`), so neither Grafana operation can collide with
>   them; `opening-context.ts:116` grants `${source}/query` by construction; `live-data.ts:288-295`
>   routes any configured source generically.
>
> **WRONG — six corrections that change *work*, not wording:**
> 1. **`user_data.sh.tftpl` DOES need Grafana's fetch lines, and that DOES force an instance
>    replacement (R9, new).** The plan asserted the four existing OTel/Prometheus/Alertmanager
>    config files "never needed first-boot-only delivery either." They all have first-boot fetch
>    lines — `user_data.sh.tftpl:115-122` and `:137-138`. Every config file in this stack is
>    fetched in **both** places. Omitting Grafana's leaves a real, silent first-boot gap plus a
>    compounding hard failure (see R9).
> 2. **The worked-example alert rule as drafted would ATTACH, never OPEN (R4, corrected).** It
>    reused `CoreApiElevatedErrorRate` — byte-identical to `prometheus-rules.yml.tftpl`'s existing
>    rule name — while Alertmanager groups on `group_by: ['alertname']` and
>    `findAlertmanagerIncidentByGroupKey` matches on `groupKey` **with no open/closed predicate**.
>    The Grafana-sourced alert would land on the Prometheus-sourced incident forever. The rule
>    needs a distinct title.
> 3. **`deploy/docker/docker-compose.yml` is missing from the plan's file list (R10, new).** The
>    local Grafana service mounts only `provisioning/datasources` and `provisioning/dashboards`
>    (lines 282-285) — **not** `provisioning/alerting`. Without a new mount, the local-dev
>    contact point/policy/rule files the plan adds are never read, and constitution item 5's
>    local runnability for User Story 3 is unmet. The same block also sets
>    `GF_AUTH_ANONYMOUS_ENABLED=true` / `GF_AUTH_ANONYMOUS_ORG_ROLE=Admin`, which must **not**
>    carry over to AWS — the plan warned only about the `3300:3000` port mapping.
> 4. **The Summary's screenshot claim is false (R8, corrected).** Third-party
>    credential-creation screenshots already exist and ship today —
>    `public/images/coralogix/create-key-reveal.jpg`, `pagerduty/create-api-key-readonly.jpg`,
>    `datadog/api-keys.jpg`, `github/app-general-settings.jpg`. Coralogix's was **retroactively
>    masked** in commit `2ff7ef9`. That is a precedent to follow (and a lesson: mask before the
>    first commit), not a gap this feature invents the answer to.
> 5. **`module.logging` needs a retention entry, not just a services entry (R9).** Every other
>    observability container carries `retention_days = 3`; the 7-day default plus a live
>    34 MB/day ingest alarm is why.
> 6. **Grafana's admin credential delivery needed one more detail (R11, new).** The
>    `/landfall/${environment}/*` fetch is a **wildcard** recursive read (`render-env.sh.tftpl:52`,
>    `user_data.sh.tftpl:59`), so no new fetch line is needed anywhere — but the parameter must be
>    added to `envs/dev`'s `module.secrets`, and the compose block must use
>    `$${GRAFANA_ADMIN_PASSWORD}` interpolation, **not** `env_file: [.env]`, which would hand every
>    Landfall secret to the Grafana container.
>
> Two claims were checked and **confirmed with a measurement** rather than left as assertions: the
> compose file's remaining SSM headroom (R12 — 3,580 of 8,192 chars free on the dev render, so a
> Grafana service block fits with room to spare) and the isolation-by-absence posture (R12 — no
> `ports:` and no `Caddyfile.tftpl` route exists for otel-collector/prometheus/alertmanager/loki/
> promtail; the Caddyfile mentions none of them at all).
>
> **"Deferred, with reason" is no longer empty in plan.md.** The original "None identified" did not
> survive R9.

All findings below marked **[LIVE]** were verified against real, throwaway containers run locally
during planning (`grafana/grafana:11.4.0`, `prom/prometheus:v3.0.1`, `prom/alertmanager:v0.28.1` —
the exact same versions/tags already pinned elsewhere in this repo), not guessed or inferred from
documentation. This mirrors the discipline the Loki feature's own research applied, and it
resolved the single highest-risk unknown in this feature (R4 below) definitively rather than
leaving it to be discovered during the live-AWS execution pass.

## R1: What's the real, working API shape for proxying a query through Grafana?

**Question**: Grafana's own docs describe both a legacy `/api/datasources/proxy/:id/...` path and a
newer `/api/ds/query` path. Which one does a real Grafana 11.4.0 actually serve, and what does the
response look like — is it the underlying datasource's own native format, or something Grafana-specific?

**Finding [LIVE]**: `POST /api/ds/query` is real and works, authenticated with a Grafana service
account token. A real query against a real Prometheus datasource proxied through Grafana:

```json
{
  "queries": [{ "refId": "A", "datasource": {"uid": "<uid>", "type": "prometheus"}, "expr": "up", "instant": true }],
  "from": "now-5m", "to": "now"
}
```

returns Grafana's own **Data Frame** format — `{"results":{"A":{"frames":[{"schema":{...},"data":{"values":[[...]]}}]}}}`
— **not** Prometheus's native `{"status":"success","data":{...}}` shape. This is a real, structural
difference from every other plugin in `libs/signals/src/plugins/` (Prometheus, Loki, Coralogix, …),
all of which pass through the underlying provider's own native response verbatim. A Grafana plugin's
"RAW passthrough" is still raw — it's just raw **Grafana**, not raw whatever-datasource-Grafana-is-
proxying-to. Documented explicitly rather than silently treated as equivalent to Prometheus's own
shape, since an agent reading the two would need to parse them differently.

**Decision**: The plugin's `queryDatasource` operation returns Grafana's Data Frame JSON verbatim,
with its own description making the shape explicit so the agent isn't surprised by it.

## R2: What does `verify()` actually need to call — and does `/api/health` make the same mistake research.md already found twice?

**Question**: Following the exact pattern that broke twice before (Prometheus's own precedent set
correctly; Loki's `verify()` originally drafted against `/ready` was wrong — research.md R11 in the
Loki feature) — does Grafana have an equivalent trap?

**Finding [LIVE]**: Yes, the identical trap exists. `GET /api/health` returns `200 {"database":"ok",...}`
**with no Authorization header at all**, and **still returns 200 with a garbage/invalid token** —
confirmed directly:

```text
$ curl -H "Authorization: Bearer glsa_badtoken123" http://localhost:13300/api/health
200 {"database": "ok", "version": "11.4.0", ...}
```

By contrast, `GET /api/datasources` (list) correctly returns `401` for the same bad token, and `200`
with the real datasource list for a valid one. This is exactly the class of defect the Loki feature's
senior design review caught for `/ready` — `verify()` **must not** use `/api/health`, or a wrong/
revoked token would verify as "connected" and then fail on every real query, which is precisely the
"configured but unverified" outcome spec.md US2 acceptance scenario 2 forbids.

**Decision**: `verify()` calls `GET /api/datasources` — cheap, read-only, and (unlike `/api/health`)
actually exercises the supplied token.

## R3: Is a Grafana service account token genuinely read-only-enforceable, independent of what Landfall itself calls?

**Question**: spec.md FR-004 requires the connection to only ever call read-only endpoints — but is
that enforced by Grafana's own permission model (defense in depth) or purely by Landfall's own
self-restraint (a single bug away from a write)?

**Finding [LIVE]**: Grafana enforces it independently. A service account created with role
`Viewer` can list/query (`GET /api/datasources` → 200, `POST /api/ds/query` → 200 with real data),
but is rejected outright by Grafana itself when attempting a write:

```text
$ curl -H "Authorization: Bearer <viewer-token>" -X POST http://localhost:13300/api/datasources -d '{...}'
403
```

**Decision**: Document the `Viewer` role as the recommended/expected token scope in the docs page —
real defense-in-depth exists on Grafana's own side, not just Landfall's discipline about which
endpoints it calls.

## R4: Does Grafana's own Unified Alerting actually reuse the existing self-hosted Alertmanager, or does it need new Landfall-facing trigger code?

**Question**: The single highest-leverage claim in this spec (FR-007) is that User Story 3 can reuse
the existing trigger pipeline the way Loki's ruler already does. Loki's own ruler speaks the
Prometheus-compatible alerting API directly; does Grafana's alerting engine have an equivalent path,
or does "Alertmanager" mean something different in Grafana's own vocabulary (e.g. its **internal**
Alertmanager-compatible engine, which is a separate thing from the self-hosted Alertmanager
container this stack already runs)?

**Finding [LIVE — the decisive test of this whole feature]**: Grafana ships a contact-point
integration literally named **"Alertmanager"** (`type: "prometheus-alertmanager"` in its own API),
distinct from `[remote.alertmanager]` (a config section that would *replace* Grafana's internal
alerting engine wholesale — the wrong mechanism, not used here). Creating one:

```bash
POST /api/v1/provisioning/contact-points
{"name": "landfall-alertmanager", "type": "prometheus-alertmanager", "settings": {"url": "http://alertmanager:9093"}}
```

A real alert rule (`condition: 1 == 1`, always-firing) routed to this contact point was confirmed,
live, to:

1. Have Grafana push the raw alert (`[{labels, annotations, startsAt, endsAt, generatorURL, ...}]`
   — **not** the full Alertmanager webhook envelope; see the note below) directly into Alertmanager's
   own alert-**ingestion** API — the same API Prometheus itself uses to hand alerts to Alertmanager.
2. Succeed against a **real** `prom/alertmanager:v0.28.1` container (the exact version this stack
   pins) with **zero extra configuration** on Grafana's side — no `enable_alertmanager_v2`-equivalent
   flag was needed. Confirmed by direct comparison: `POST /api/v1/alerts` on this Alertmanager
   version returns `410 Gone` (the same v1-API removal the Loki feature's research documented),
   while `POST /api/v2/alerts` returns `200`. Since Grafana's delivery succeeded, its
   `prometheus-alertmanager` notifier already speaks v2 — this is Grafana's own client behaving
   correctly out of the box, not something this feature has to configure around.
3. Land in Alertmanager as a real, active alert (`GET /api/v2/alerts` on the real Alertmanager
   showed it, `status.state: "active"`), from which point Alertmanager does its own routing —
   completely independent of Grafana — and notifies whichever receiver its own config routes to.

**This confirms the exact same architecture Loki's ruler already established**: point Grafana's
"Alertmanager" contact point at the **same, already-running Alertmanager**
(`http://alertmanager:9093`), and the existing, unchanged `landfall` receiver
(`webhook_configs` → `/triggers/alertmanager`) picks it up from there — **zero new Landfall-facing
trigger code**, exactly like Loki. FR-007a (public-domain requirement) is inherited automatically
the same way it was for Loki: the only outbound call to Landfall's actual public API is
Alertmanager's own, already-verified call, unchanged by this feature.

**One correction to the spec's own Key Entities section, discovered by this live test**: what
Grafana calls its "Alertmanager" integration is a **push-to-ingestion-API** relationship, not a
webhook-notification relationship — Grafana is acting as a second Prometheus-shaped alert source
feeding the same Alertmanager, not a second caller into Landfall's webhook the way one might assume
from the word "webhook" appearing elsewhere in Grafana's contact-point terminology (the settings
UI groups all contact point types, including this one, under a general "Webhook-shaped"
category — a real, documented-here-explicitly point of confusion since the actual wire format is
Alertmanager's native ingestion shape, not a generic webhook body).

**Label requirements for a Grafana alert rule, same as Loki's rule needed (research.md R6 in that
feature)**: once Alertmanager re-notifies via the existing `landfall` receiver, `normalizeAlertmanager`
reads `commonLabels.service`/`.job` and `commonLabels.severity` — a Grafana alert rule MUST set
`service:` and `severity:` labels explicitly, or the incident opens with an empty entity hint /
floors to `sev3`.

> **Precision correction (senior design review).** The original wording — "nothing resembling
> `service`/`severity` unless the rule author adds them" — overstates it slightly, in a way worth
> being exact about because it changes what "explicitly" buys you. `normalizeAlertmanager`
> (`normalize.ts:461-471`) reads, in order: `commonLabels.service` → `groupLabels.service` →
> `commonLabels.job` → `groupLabels.job` → `firstAlertLabels.job`. Grafana's own reserved labels
> are `alertname` (the rule title) and `grafana_folder`; it adds no `service`/`severity`. But a
> Grafana rule querying a **Prometheus-type datasource** propagates the result series' own labels
> onto each alert instance, and this stack's scrape targets all carry `job` — so a rule may
> accidentally acquire a `job` label and produce an entity hint the rule author never chose.
> Setting `service:` explicitly is what makes the hint deterministic rather than
> series-shape-dependent; it is not merely the difference between "a hint" and "no hint".
> `severity:` genuinely has no fallback — `alertmanagerSeverity('')` returns
> `SEV-3 / "alertmanager severity=unknown"` (`libs/triggers/src/alertmanager.ts:33-36`).

**The alert rule's TITLE is load-bearing too — a naming collision silently converts "opened" into
"attached", permanently [source read directly, senior design review]**: Alertmanager's route
groups on `group_by: ['alertname']` (`alertmanager.yml.tftpl`), so the `groupKey` it hands the
webhook is derived from the alert name. `TriggersService.findAlertmanagerIncidentByGroupKey`
(`triggers.service.ts:407-426`) then matches on `(tenant_id, externalRef.system='alertmanager',
externalRef.id=groupKey)` with **no open/closed predicate and no time bound** — an ever-firing
`groupKey` attaches to the first incident it ever opened, forever. A Grafana worked-example rule
titled `CoreApiElevatedErrorRate` — the name `prometheus-rules.yml.tftpl`'s existing rule already
uses — would therefore never open its own incident, and quickstart's User Story 3 check would
report `attached` in a way indistinguishable from a dedup bug. **The Grafana worked-example rule
MUST use a distinct title** (`GrafanaCoreApiElevatedErrorRate`), and it should express a
*different* condition than the Prometheus rule so the two are not redundant alerts on one signal.

**Alternatives considered**: A generic `webhook` contact point pointed directly at a new
Landfall-facing endpoint — rejected for the same reason a dedicated Loki endpoint was rejected: it
would duplicate the entire guard/controller/service/migration surface the Alertmanager integration
already built, for no benefit over the "Alertmanager" contact point type that already exists and
already works against this exact Alertmanager version.

## R5: What does the signals plugin's discovery operation actually need to be named?

**Question**: Prometheus's `listMetrics` and Loki's `describeLogGroups` were both deliberately named
to match the agent's hardcoded shortcut tools (`discover_metrics`/`discover_log_groups` in
`libs/diagnosis-agent/src/tools.mjs`). Does a Grafana discovery operation fit either shortcut?

**Finding [source read directly]**: No — and forcing a fit would misrepresent what's being
discovered. Both shortcuts assume the *result* of discovery is either a metric-name list or a
CloudWatch-shaped log-group list. Grafana's own discovery primitive is neither: it's a
**datasource** list (name, type, UID) — a customer's Grafana might have Prometheus, Loki, Tempo,
MySQL, and CloudWatch datasources all at once, and "discovering" here means finding which one to
query next, not what metric names or log groups exist within one. This is structurally the same
situation Coralogix's own plugin is already in (its `discover` operation isn't reachable through
either shortcut either — confirmed in the Loki feature's own research.md R5) — a real, existing,
accepted asymmetry in this codebase, not a new problem this feature introduces.

**Decision**: Name the discovery operation `listDatasources` (`GET /api/datasources`), reachable
only through the fully generic `query_metric` tool (`source: 'grafana'`, `operation:
'listDatasources'`) — the same path Coralogix's `discover` already uses. The main read operation,
`queryDatasource` (`POST /api/ds/query`), is likewise reached through `query_metric`, not a
hardcoded shortcut.

## R6: Real memory footprint, and does it fit alongside the existing five containers?

**Finding [LIVE, local ballpark — a real AWS-instance measurement is Phase 2's own task, matching
every prior feature's precedent]**: A real `grafana/grafana:11.4.0` container, idle, immediately
after startup: **~89MB RSS**. This is comparable to Loki's own idle footprint (research.md R3 in the
Loki feature: Loki ≈41-75MB, Promtail ≈40-50MB) and well inside the several-hundred-MB headroom
that feature's own live measurement found on the real `t4g.small` instance (available memory stayed
in the 150-440Mi range even after Loki+Promtail joined the other five containers). Grafana adding
one more container in the same range is not expected to require the second-EC2-instance escape
hatch, but this feature's own Phase 2 implementation must re-confirm this on the real instance
before treating it as settled, not merely infer it from a laptop measurement.

> **Note added by the senior design review — the headroom figure above is probably pessimistic, and
> that is a reason to re-measure, not to relax.** The 150-440Mi range was measured on 2026-08-21,
> the *same day* `envs/dev/main.tf:569-570` flipped `containerized_db` to `false` and
> `use_managed_cache` to `true` for the RDS/ElastiCache cutover. Whether that measurement was taken
> before or after `postgres` and `redis` stopped running as containers on this box is not recorded
> in either feature's research, so the real current headroom is unknown in the direction of "more,
> possibly much more." (`envs/dev/main.tf:585`'s "roughly 426 MB free across ten containers"
> comment is itself pre-cutover and now stale.) The Phase 2 live re-measurement is therefore
> establishing a number nobody currently has, not confirming one — and it should record the
> container count alongside the figure so the next feature in this position is not left guessing
> the same way.

**Image architecture**: `grafana/grafana:11.4.0` publishes a `linux/arm64` manifest, confirmed via
`docker image inspect --format '{{.Architecture}}'` — matches this instance's Graviton/t4g
architecture, the same check already applied to every other image in this stack.

## R7: What does an AWS deployment's Grafana actually have to point at?

**Question**: The local-dev Grafana container already provisions Prometheus, Tempo, and (added by
the Loki feature) Loki datasources. Does the AWS-deployed Grafana get the same three?

**Finding [source read directly]**: No — Tempo does not exist in the AWS deployment. The OTel
Collector feature's own research (that feature's research.md, referenced again in the Loki
feature's spec.md Assumptions) established that no trace store runs in AWS at all; trace data only
survives there via the `spanmetrics` connector's derived RED metrics in Prometheus. An AWS-deployed
Grafana's datasource provisioning must therefore list **Prometheus and Loki only** — provisioning a
Tempo datasource pointing at a URL nothing serves would be a real, if minor, defect (a broken
datasource tile in Grafana's own UI), not a harmless copy-paste from local dev.

**Decision**: A separate, AWS-specific datasource-provisioning file (mirroring the existing
per-environment config-file split every prior feature in this sequence already uses), listing only
Prometheus and Loki.

## R8: SSM parameter delivery, isolation posture, and docs/screenshot plan

Same established mechanisms as every prior feature in this sequence — recorded briefly since none
of them need re-litigating:

- **SSM delivery**: Grafana's provisioning YAML follows the same per-file `aws_ssm_parameter` +
  `redeploy_compose` **and** `user_data.sh.tftpl` fetch-line pattern every config file in this
  stack uses. **Both**, not one — see R9, which corrects the plan's original claim that the
  `user_data.sh.tftpl` half was optional here.
- **Isolation**: no `ports:` mapping, no Caddy route — the same absence-based isolation every other
  container on this instance already uses. (Local dev's own Grafana publishes `3300:3000` for
  contributor convenience; the AWS template must not carry that mapping over — nor its
  `GF_AUTH_ANONYMOUS_ENABLED=true` / `GF_AUTH_ANONYMOUS_ORG_ROLE=Admin` pair, see R10.)
- **Docs/screenshots (constitution v1.2.0 item 1, spec.md FR-005)**: real screenshots from the
  outset, matching the Loki feature's own commitment (research.md R7 there) — including an actual
  **third-party credential-creation** screenshot (creating the Grafana service account token).
  **The token value itself MUST be redacted in the saved image file** (a black-box overlay applied
  to the token region before the screenshot is ever written to disk or committed) — Grafana's own
  UI shows a freshly-created token in plaintext exactly once, by design, and that one-time display
  is the real secret value, not a placeholder Grafana itself masks the way Alertmanager's status
  page masks its own config.

  **Correction (senior design review): this is not the first third-party credential screenshot in
  the docs site, and the redaction technique is not novel.** Four already ship —
  `apps/docs/public/images/coralogix/create-key-reveal.jpg` (a Coralogix API key at its one-time
  reveal), `pagerduty/create-api-key-readonly.jpg`, `datadog/api-keys.jpg`, and
  `github/app-general-settings.jpg`. Coralogix's is the direct precedent for the redaction, and it
  carries the real lesson: it shipped **unmasked** and was fixed only afterwards, in commit
  `2ff7ef9` ("docs(coralogix): mask plaintext API key in create-key screenshot"). What is
  genuinely true is narrower and still worth stating: within *this observability sequence*
  (Prometheus/Alertmanager/Loki) no such screenshot exists, because those three are self-hosted and
  have no third-party credential UI to photograph — Grafana is the first in the sequence that
  does. The requirement for this feature is therefore "mask before the file is first written,
  following Coralogix's corrected state", not "invent the pattern."
- **Image conventions**: `.jpg`, under `apps/docs/public/images/<integration>/`, referenced as
  `/images/grafana/<name>.jpg` — the shape every existing page uses
  (`apps/docs/src/pages/integrations/Loki.tsx:93-136`).

## R9: Does Grafana's config delivery really avoid an `aws_instance.app` replacement?

**Question (the plan's second-highest-leverage claim)**: the plan asserted this feature "SHOULD NOT
need a `user_data.sh.tftpl` change (Grafana provisioning files are fetched by `redeploy_compose` on
every apply, the same as the four existing OTel/Prometheus/Alertmanager config files, **none of
which needed first-boot-only delivery either**)."

**Finding [source read directly] — the parenthetical is false, and the conclusion does not
survive it.** Every one of those four config files is fetched in **two** places:

| File | Steady-state fetch | First-boot fetch |
|---|---|---|
| `otel-collector-config.yaml` | `main.tf:448` | `user_data.sh.tftpl:115` |
| `prometheus.yml` | `main.tf:449` | `user_data.sh.tftpl:118` |
| `prometheus-rules.yml` | `main.tf:450` | `user_data.sh.tftpl:121` |
| `alertmanager.yml` | `main.tf:451` | `user_data.sh.tftpl:137` |
| `loki-config.yaml` / `promtail-config.yaml` / `loki-rules.yml` | `main.tf:453-455` | `user_data.sh.tftpl:128-135` |

There is no precedent for a redeploy-only config file. The half of the plan's claim that *is*
right: adding only the `redeploy_compose` fetch lines really does deliver the files to the
**already-running** instance with no replacement — `render-env.sh.tftpl`'s own header documents
exactly this asymmetry ("adding a line HERE ONLY reaches an already-running instance immediately …
adding the SAME line to `user_data.sh.tftpl` … `user_data_replace_on_change = true` turns [it] into
a forced instance replacement"). But omitting the `user_data` half is not free:

1. **Silent first-boot gap.** On the next instance replacement (AMI bump, instance-type change,
   any other `user_data` edit), first boot's `docker compose up -d` runs with the Grafana
   provisioning files absent. Docker creates **directories** at those bind-mount paths, and Grafana
   starts with no datasources and no alerting — User Stories 1 and 3 both silently dead, with a
   healthy-looking `Up` container.
2. **A compounding hard failure.** The next `redeploy_compose` then runs
   `aws ssm get-parameter … > grafana-datasources.yaml` against a path that is now a directory. The
   shell redirect fails, and `redeploy_commands` begins with `set -e` (`main.tf:441`) — so the
   entire redeploy aborts, taking every unrelated config refresh with it.

**Decision**: add the fetch lines to **both** `main.tf`'s `redeploy_commands` and
`user_data.sh.tftpl`, and accept that this apply replaces the dev app instance — exactly as the
Loki feature did (its plan.md revision note, and its "Deferred, with reason" entry on the SSM
boot-path refactor, which explicitly says it was "recorded here so the **third** feature to hit
this cost has the argument already written." This is that third feature). Two things make the cost
materially lower than it was for Loki: `envs/dev/main.tf:569-570` now sets
`containerized_db = false` / `use_managed_cache = true` (the 2026-08-21 RDS/ElastiCache cutover), so
a replacement no longer destroys the dev database or cache; and `aws_ebs_volume.caddy_data` already
survives replacement, so no fresh Let's Encrypt issuance is triggered. It is disruptive, not
destructive. The alternative — defer the `user_data` half to a replacement that is happening
anyway — is recorded in plan.md's "Deferred, with reason" **only** as a rejected option, because
failure mode 2 above makes the interim state actively worse than the status quo rather than merely
incomplete.

**`module.logging` (`envs/dev/main.tf:420-451`) needs TWO entries, not one.** `"grafana"` in
`services` is non-negotiable — `awslogs-create-group: "false"` in the compose file's `x-logopts`
anchor means a container whose log group does not already exist as a Terraform-managed group never
starts at all (the exact defect the Loki feature found the hard way, its R9). Beyond what the plan
listed: `grafana = 3` also belongs in `retention_days`, matching every other observability
container there (`otel-collector`/`prometheus`/`alertmanager`/`loki`/`promtail` are all 3). The
default is 7, and this environment carries a live 34 MB/day ingest alarm
(`daily_ingest_alarm_bytes = 35651584`) that OpenFGA's verbosity already tripped once (issue #1099)
— the same "volume, not value" reasoning that file's own comments record.

**`envs/prod/main.tf`'s `module.logging` (line 129) lists none of the observability services** —
not otel-collector, prometheus, alertmanager, loki, or promtail. This is a pre-existing, inherited
condition (no prod AWS environment is deployed today, per CLAUDE.md), not something this feature
introduces; recorded so it is not mistaken for a Grafana-specific omission if prod is ever stood up.

## R10: What does local dev actually need? (the file the plan's list is missing)

**Finding [source read directly]**: `deploy/docker/docker-compose.yml`'s existing `grafana` service
(lines 274-291) mounts exactly two provisioning directories:

```yaml
    volumes:
      - ../observability/grafana/provisioning/datasources:/etc/grafana/provisioning/datasources:ro
      - ../observability/grafana/provisioning/dashboards:/etc/grafana/provisioning/dashboards:ro
      - grafana-data:/var/lib/grafana
```

There is **no** `provisioning/alerting` mount, and `find deploy/observability -type f` confirms no
`grafana/provisioning/alerting/` directory exists. So the three local-dev alerting files the plan
adds (`contactpoints.yaml`, `policies.yaml`, `rules.yaml`) would be written and then never read.
`deploy/docker/docker-compose.yml` is therefore a **required** edit and was missing from the plan's
Project Structure entirely — and without it constitution item 5 (local runnability, v1.4.0) is unmet
for User Story 3 specifically, which is the one story that most needs a local exercise path since
its AWS verification depends on a real firing condition.

**Two more properties of that local block that must NOT be copied into the AWS template**, only one
of which the plan flagged:

- `ports: ["3300:3000"]` — the plan flagged this correctly.
- `GF_AUTH_ANONYMOUS_ENABLED: "true"` + `GF_AUTH_ANONYMOUS_ORG_ROLE: Admin` — the plan did **not**.
  Carried over, this would give any process that can reach the container **admin** on Grafana with
  no credential at all, which would quietly negate the whole read-only/`Viewer`-token posture
  R3 establishes. Isolation-by-absence (no `ports:`, no Caddy route) is the *only* thing that would
  stand between that and the rest of the compose network.

**Local datasource provisioning needs no change**: `datasources.yaml` already has Prometheus, Loki
(added by the Loki feature, T012), and Tempo — the plan's claim here is correct as written.

## R11: Grafana's admin credential — how it actually reaches the container

**Finding [source read directly]**: the `/landfall/${environment}/*` fetch is a **wildcard,
recursive** read in both places that build `.env` (`render-env.sh.tftpl:52-56` and
`user_data.sh.tftpl:59`), turning every parameter under that path into one `KEY=VALUE` line. So a
new Grafana admin password needs **no new fetch line anywhere** — unlike the config files in R9.
Two details the plan's one-line summary left out, both of which matter:

1. **The parameter still has to be created.** It belongs in `envs/dev`'s `module.secrets`, whose
   `parameter_versions` output already feeds `env_config_version` (`envs/dev/main.tf`), so adding it
   automatically re-triggers `redeploy_compose` — the mechanism is genuinely reused, but the entry
   is not free.
2. **The compose block must interpolate, not `env_file`.** Use
   `environment: { GF_SECURITY_ADMIN_PASSWORD: $${GRAFANA_ADMIN_PASSWORD} }`, the same shape
   `postgres` already uses for `$${POSTGRES_PASSWORD}` (docker-compose.yml.tftpl:50) — compose
   resolves it from `/opt/landfall/.env` at render time. **Not** `env_file: [.env]`, which is what
   `core-api`/`sandbox-worker`/`openfga` use and which would inject *every* Landfall secret
   (database URLs, Bedrock config, the Alertmanager webhook secret, GitHub App private key) into a
   third-party container that has no business seeing any of them.

## R12: Two measurements, so they are not left as assertions

- **Compose SSM headroom**: the dev render of `docker-compose.yml.tftpl` (comment-stripped as
  `main.tf:65` does, with dev's own flags — `containerized_db=false`, `use_managed_cache=true`,
  `deploy_keycloak=false`, `deploy_sandbox=true`) is **4,612 chars against the 8,192 ceiling —
  3,580 free**. A Grafana service block with its logging stanza and bind mounts is ≈600 chars
  comment-stripped, so it fits with roughly 3 KB to spare. No `x-logopts`-style restructuring is
  needed, and no config needs to be folded into an existing parameter to make room.
- **Isolation by absence**: `Caddyfile.tftpl` contains no occurrence of `otel-collector`,
  `prometheus`, `alertmanager`, `loki`, `grafana`, or `observability` — not a commented-out route,
  not a disabled block. Combined with `docker-compose.yml.tftpl` (only `caddy` declares `ports:`),
  the isolation claim is verified by direct absence in both files, and extends unchanged to a new
  Grafana service.

**A consolidation applied to plan.md's Project Structure by this review (a simplification, not a
defect fix):** Grafana's alerting provisioning accepts `contactPoints:`, `policies:`, and `groups:`
in a **single** file. The plan originally split the AWS side into three
(`grafana-contactpoints.yaml.tftpl` / `grafana-notification-policy.yaml.tftpl` /
`grafana-rules.yaml.tftpl`), which — given R9 — costs three `aws_ssm_parameter` resources, three
`redeploy_commands` fetch lines, three `user_data.sh.tftpl` fetch lines, three `sha256` triggers and
three `depends_on` entries, versus one of each. Plan.md now names a single
`grafana-alerting.yaml.tftpl`, with `grafana-datasources.yaml.tftpl` left separate (it targets a
different provisioning directory and must stay its own file). Two AWS config parameters, not four.
The **local-dev** side keeps three separate files under
`deploy/observability/grafana/provisioning/alerting/` — they are plain bind mounts with no SSM cost,
and the split reads better there. Splitting the AWS side back out is acceptable if a task author
prefers it, but must be done knowing the per-file cost.
