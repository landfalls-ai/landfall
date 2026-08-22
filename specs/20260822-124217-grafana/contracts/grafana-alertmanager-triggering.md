# Contract: Grafana Unified Alerting → Existing Alertmanager Triggering

Like the Loki feature's own `contracts/loki-ruler-triggering.md`, this is a **configuration-level**
contract: no new Landfall endpoint, no new code under `apps/core-api/src/triggers/`. Research.md R4
is the full rationale; this file records the resulting interface precisely.

## What this feature adds

One contact point in Grafana's own Unified Alerting config, of Grafana's own `prometheus-alertmanager`
type (research.md R4 — the real, verified mechanism, not the unrelated `[remote.alertmanager]`
config section that would replace Grafana's internal alerting engine wholesale):

```yaml
# Grafana provisioning: contactpoints.yaml
apiVersion: 1
contactPoints:
  - orgId: 1
    name: landfall-alertmanager
    receivers:
      - uid: landfall-alertmanager-1
        type: prometheus-alertmanager
        settings:
          url: http://alertmanager:9093
```

And a notification policy routing to it (or a per-rule override), plus at least one worked-example
alert rule setting `service:`/`severity:` labels explicitly (research.md R4's label requirements):

```yaml
# Grafana provisioning: rules.yaml (worked example)
apiVersion: 1
groups:
  - orgId: 1
    name: landfall-application
    folder: Landfall
    interval: 1m
    rules:
      - title: CoreApiElevatedErrorRate
        condition: A
        data: [ ... ]  # a Prometheus-datasource query against traces_spanmetrics_calls_total,
                        # the same condition prometheus-rules.yml.tftpl's own rule already expresses
        labels:
          service: core-api
          severity: critical
        annotations:
          summary: 'core-api 5xx rate exceeds 5% over 5 minutes (via Grafana Unified Alerting)'
```

## What Landfall's side does NOT need

- No new controller/guard/service under `apps/core-api/src/triggers/`.
- No new `TriggerSourceSchema` member — the delivering system is still `alertmanager`, unchanged.
- No new Prisma migration, no new secret — the existing `alertmanagerWebhookSecretHash` and its
  `SECURITY DEFINER` resolver are reused verbatim; Grafana never talks to Landfall directly, only
  to Alertmanager's own alert-ingestion API.
- No new docs-site triggering page — `apps/docs/src/pages/triggering/Alertmanager.tsx` gets a
  short addition (not a fork) noting Grafana's Unified Alerting as a third caller into the same
  Alertmanager, per constitution item 4's "update the shared page, don't fork it."

## The mechanism, precisely (research.md R4)

Grafana's `prometheus-alertmanager` contact point does **not** deliver a webhook call to a URL
Landfall controls — despite Grafana's UI grouping it alongside webhook-shaped integrations, the
real wire behavior (confirmed live) is that Grafana **pushes its fired alerts directly into
Alertmanager's own alert-ingestion API** (`POST /api/v2/alerts` on the target Alertmanager — Grafana
already speaks v2 correctly with no extra flag), the same API Prometheus itself uses to hand alerts
to Alertmanager. Alertmanager then does its own grouping/routing entirely independently of Grafana,
notifying whichever receiver its own config routes to — in this deployment, the already-existing
`landfall` receiver, unchanged since the OTel Collector feature built it.

## The one behavioral consequence worth stating plainly (research.md R4)

A Grafana-rule-sourced incident's provenance badge reads **"Alertmanager"**, identical to a
Prometheus-rule-sourced or Loki-rule-sourced one — because Alertmanager is the actual, authenticated
caller of Landfall's webhook in every case. The rule's own `service`/`summary` are what actually
distinguish "this came from a Grafana-authored rule" from the other two sources — not a separate
provenance value. This is existing, live-verified behavior for the other two sources already; this
feature's own live-AWS execution pass confirms it holds for Grafana too, rather than assuming it by
analogy alone.

## FR-007a (public-domain requirement) — inherited, not re-verified

The only outbound call to Landfall's own public API is Alertmanager's own call
(`https://api-dev.landfalls.ai/triggers/alertmanager`), already live-verified in the OTel Collector
feature and unchanged by this one. Grafana's own outbound call goes to Alertmanager
(`http://alertmanager:9093`, container-to-container — correctly internal: Alertmanager is not
itself customer-facing, only its own outbound call to Landfall is) — so there is nothing new for
this feature's quickstart to re-verify on that front.
