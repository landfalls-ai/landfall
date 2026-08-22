# Research: Self-Hosted Grafana Integration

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
`service:` and `severity:` labels explicitly (Grafana attaches its own `grafana_folder`/
`__alert_rule_uid__` labels automatically, but nothing resembling `service`/`severity` unless the
rule author adds them), or the incident opens with an empty entity hint / floors to `sev3`.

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

- **SSM delivery**: Grafana's provisioning YAML (datasources + a minimal dashboards-provisioning
  stanza, or none at all if no dashboard ships) follows the same per-file `aws_ssm_parameter` +
  `redeploy_compose`/`user_data.sh.tftpl` fetch-line pattern every config file in this stack uses.
  Grafana's own admin credentials (`GF_SECURITY_ADMIN_USER`/`GF_SECURITY_ADMIN_PASSWORD`) are
  environment variables on the compose service, not a config file — delivered the same way every
  other service's secrets already are, through the existing `/landfall/${environment}/*` SSM
  namespace and `.env` render, not a new mechanism.
- **Isolation**: no `ports:` mapping, no Caddy route — the same absence-based isolation every other
  container on this instance already uses. (Local dev's own Grafana publishes `3300:3000` for
  contributor convenience; the AWS template must not carry that mapping over.)
- **Docs/screenshots (constitution v1.2.0 item 1, spec.md FR-005)**: real screenshots from the
  outset, matching the Loki feature's own commitment (research.md R7 there) — including, for the
  first time in this sequence, an actual **third-party credential-creation** screenshot (creating
  the Grafana service account token), which the operator specifically asked be added retroactively
  to the Prometheus/Alertmanager/Loki pages and which this feature can do correctly from the start.
  **The token value itself MUST be redacted in the saved image file** (a black-box overlay applied
  to the token region before the screenshot is ever written to disk or committed) — Grafana's own
  UI shows a freshly-created token in plaintext exactly once, by design, and that one-time display
  is the real secret value, not a placeholder Grafana itself masks the way Alertmanager's status
  page masks its own config. This is a real difference from every other screenshot taken in this
  sequence so far, and the redaction step is mandatory, not optional polish.
