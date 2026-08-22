# Contract: Grafana Unified Alerting → Existing Alertmanager Triggering

Like the Loki feature's own `contracts/loki-ruler-triggering.md`, this is a **configuration-level**
contract: no new Landfall endpoint, no new code under `apps/core-api/src/triggers/`. Research.md R4
is the full rationale; this file records the resulting interface precisely.

> **Senior design review (2026-08-22): the "no new Landfall code" claim was re-verified file by
> file and HOLDS.** `alertmanager-webhook.guard.ts` authenticates on a per-org secret header and a
> `SECURITY DEFINER` hash resolver, with no notion of what produced the alert.
> `alertmanager-webhook.controller.ts` reads only `version`, `status`, `groupKey`, `externalURL`
> and `alerts[0].fingerprint`. `normalizeAlertmanager` reads only `commonLabels`/`groupLabels`/
> `commonAnnotations`/`alerts[0]`. `resolve.ts`'s `alertmanager` arm delegates to
> `alertmanagerSeverity`. `alertmanager.yml.tftpl`'s route is `receiver: landfall` with **no
> matchers** — a genuine catch-all, so a Grafana-pushed alert routes exactly as a Prometheus- or
> Loki-pushed one does. Every field consumed is produced by **Alertmanager itself** at notification
> time, not by the pushing system. **One real defect was found in this file's own worked example,
> and is corrected below**: the alert rule's *title* collides with an existing Prometheus rule, and
> that collision silently converts "opened" into "attached" forever.

## What this feature adds

One contact point in Grafana's own Unified Alerting config, of Grafana's own `prometheus-alertmanager`
type (research.md R4 — the real, verified mechanism, not the unrelated `[remote.alertmanager]`
config section that would replace Grafana's internal alerting engine wholesale):

```yaml
# Grafana provisioning: alerting/contactpoints.yaml (or one consolidated alerting.yaml —
# research.md R12: Grafana accepts contactPoints:/policies:/groups: in a single file, and each
# extra AWS file costs an SSM parameter + two fetch lines + a trigger + a depends_on)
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
# Grafana provisioning: rules.yaml — or the `groups:` key of the consolidated alerting.yaml
# (worked example)
apiVersion: 1
groups:
  - orgId: 1
    name: landfall-application
    folder: Landfall
    interval: 1m
    rules:
      # THE TITLE IS LOAD-BEARING — see "The alertname collision" below. It must NOT be
      # `CoreApiElevatedErrorRate`, which prometheus-rules.yml.tftpl already uses.
      - title: GrafanaCoreApiElevatedErrorRate
        condition: A
        data: [ ... ]  # a Prometheus-datasource query. Prefer a condition the Prometheus
                        # rule_file does NOT already express (e.g. a per-route error rate, or a
                        # Loki-datasource log-pattern condition) — two rules alerting on one signal
                        # from two engines is redundancy, not a demonstration.
        labels:
          service: core-api
          severity: critical
        annotations:
          summary: 'core-api 5xx rate exceeds 5% over 5 minutes (via Grafana Unified Alerting)'
```

> **A provisioned notification policy REPLACES Grafana's own default root policy** for that org.
> Grafana's default root `group_by` is `['grafana_folder', 'alertname']`; keep both unless there
> is a stated reason to drop them, since narrowing it changes how Grafana batches before it ever
> reaches Alertmanager.

## The `alertname` collision — the one way this reuse actually breaks (research.md R4)

Verified against live source during the senior design review, and the reason the worked example's
title above is not cosmetic:

- `alertmanager.yml.tftpl` sets `group_by: ['alertname']`, so the `groupKey` Alertmanager hands the
  webhook is derived from the alert name.
- `TriggersService.findAlertmanagerIncidentByGroupKey` (`triggers.service.ts:407-426`) matches on
  `(tenant_id, externalRef.system='alertmanager', externalRef.id=groupKey)` with **no open/closed
  predicate and no time bound**.

So a Grafana rule sharing a title with an existing Prometheus rule does not open its own incident —
it attaches to the first incident that `groupKey` ever opened, permanently, and quickstart's User
Story 3 check reports `attached` in a way indistinguishable from a dedup bug. Distinct titles per
alerting engine are a requirement, not a style preference.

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
