# Contract: Loki Ruler → Existing Alertmanager Triggering

Unlike `contracts/alertmanager-webhook.md` in the prior feature (a new HTTP contract Landfall
itself implements), this is a **configuration-level** contract: no new Landfall endpoint, no new
code under `apps/core-api/src/triggers/`. Research.md R6 is the full rationale; this file records
the resulting interface precisely, since the constitution's "published contracts are authoritative"
principle (VII) applies to a config-shaped integration point the same way it applies to a code one.

## What this feature adds

One config block in Loki's own `runtime`/main config:

```yaml
ruler:
  alertmanager_url: http://alertmanager:9093
  storage:
    type: local
    local:
      directory: /etc/loki/rules
  rule_path: /tmp/loki-rules-wal
  ring:
    kvstore:
      store: inmemory
  enable_api: true
```

And one rule group file (mounted read-only, same pattern as Prometheus's own `prometheus-rules.yml`):

```yaml
groups:
  - name: landfall-log-alerts
    rules:
      - alert: CoreApiElevatedErrorLogRate
        expr: |
          sum(rate({container="landfall-core-api-1"} | json | level="error" [5m])) > 0.5
        for: 5m
        labels:
          severity: critical
          service: core-api
        annotations:
          summary: 'core-api error-level log rate exceeds 0.5/s over 5 minutes'
```

## What Landfall's side does NOT need

- No new controller/guard/service under `apps/core-api/src/triggers/`.
- No new `TriggerSourceSchema` member — the delivering system is still `alertmanager`, unchanged.
- No new Prisma migration, no new secret — the existing `alertmanagerWebhookSecretHash` and its
  `SECURITY DEFINER` resolver are reused verbatim; Loki never talks to Landfall directly, only to
  Alertmanager.
- No new docs-site triggering page — `apps/docs/src/pages/triggering/Alertmanager.tsx` gets a short
  addition (not a fork) noting Loki's ruler as a second caller into the same Alertmanager, per
  constitution item 4's "update the shared page, don't fork it."

## The one behavioral consequence worth stating plainly (research.md R6)

A Loki-rule-sourced incident's provenance badge reads **"Alertmanager"**, identical to a
Prometheus-rule-sourced one — because Alertmanager is the actual, authenticated caller of
Landfall's webhook in both cases. The rule's own `service`/`job` label and its `summary`
annotation are what actually distinguish "this came from a log pattern" from "this came from a
metric threshold" — visible in the incident's title/entity/summary, not in a separate provenance
value. This is existing, live-verified behavior (the real `OtelCollectorDown` incident from the
prior feature already shows this for a Prometheus-sourced rule), not something this feature
changes or needs to change.

## FR-008a (public-domain requirement) — inherited, not re-verified

The ruler's outbound call is Alertmanager's own call, already live-verified against
`https://api-dev.landfalls.ai/triggers/alertmanager` in the prior feature (its quickstart.md AWS
step 0). Loki's ruler introduces no new outbound network path — it calls Alertmanager
(`http://alertmanager:9093`, container-to-container, which is correctly internal: Alertmanager is
not itself customer-facing, only its *own* outbound call to Landfall is) — so there is nothing new
for this feature's quickstart to re-verify on that front.
