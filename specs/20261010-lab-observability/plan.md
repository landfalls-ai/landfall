# Lab observability: MiniStack CloudWatch and CloudTrail through OpenTelemetry to Grafana, alerting into Landfall

Operator ask (2026-10-10): the demo lab's MiniStack, with its CloudWatch and CloudTrail, should feed Loki
and Prometheus through OpenTelemetry, shown in Grafana; alerts from that stack open an incident room in the
`landfall` organization; the stack lives on an instance in the same VPC as core-api, so Beacon can query it.

## Decisions (operator, in order)

1. **Data comes from the real shop.** The shop publishes CloudWatch metrics and logs into MiniStack; the
   lab's break and fix steps also leave CloudTrail events a responder would find (the release pipeline
   changing a parameter). No synthetic generator.
2. **Beacon queries it**, so the stack must be inside the production VPC, not the lab's.
3. **VPC peering** lab to production, routed to the observability instance's single address.
4. **Reuse the existing observability instance** (`modules/observability`), not a new one. Lab data shares
   Loki, Prometheus and Grafana with Landfall's own telemetry, kept apart by labels
   (`service_namespace="lab"`, `deployment_environment_name="demo-lab"`) and a `Lab` Grafana folder.

## Data path

```
shop pods ──CloudWatch Logs / PutMetricData──▶ MiniStack (lab box)
release_event / break / fix ──CloudTrail──────▶ MiniStack
                                                   │
        ministack-bridge ◀── LookupEvents ────────┤  CloudTrail → CloudWatch Logs group /lab/cloudtrail
        ministack-bridge :5000/metrics ◀── GetMetricStatistics
                                                   │
        otelcol (awscloudwatch autodiscover /lab/ + prometheus scrape of the bridge)
              │ OTLP logs → Loki :3100/otlp          │ remote write → Prometheus :9090/api/v1/write
              ▼        VPC peering 10.77.1.0/24 → 10.0.1.60       ▼
        Loki ───────── Grafana (Lab folder: dashboard + rule LabCheckoutErrorRateHigh)
                                  │ prometheus-alertmanager contact point (existing root policy)
                                  ▼
                       Alertmanager → POST /triggers/alertmanager → room in the organization
```

## What changed

- `demos/lab/shop/cloudwatch.go`, `main.go`: logs and checkout counts to CloudWatch, only when
  `AWS_ENDPOINT_URL` is set. Image `landfall-lab-shop:0.2.0`.
- `demos/lab/box/observability/`: collector config, `ministack_bridge.py`, a compose file for the local
  rehearsal (`compose.local.yaml`, profile `local` adds Loki, Prometheus, Alertmanager, a webhook sink and
  Grafana), and the Grafana dashboard (single source, also provisioned in production).
- `demos/lab/box/box.sh`, `lab.sh`: `observe`, CloudTrail recording on at `up`, the shop's AWS config,
  `release_event` on break, fix and reset.
- `deploy/aws/modules/network`, `demo_lab`, `observability`, `envs/dev`, `envs/demo-lab`: the peering, the
  two routes, the two security-group rules (3100 and 9090 from the lab subnet), Prometheus' remote-write
  receiver, the dashboard and the alert rule. All of it off unless the peering exists.
- `apps/core-api/src/triggers/triggers.service.ts`: **the Alertmanager attach lookup now ignores rooms that
  are resolved, closed or archived**, the rule every other automated source already follows
  (`decideForExternalRef`; `specs/20260904-090804-alert-dedup-recovery`: a resolved situation recurring is a
  new situation). Without it the first room an alert ever opened absorbed every later firing forever, so a
  second demo run would never have opened a room. Behaviour change for every Alertmanager alert, including
  Landfall's own Prometheus and Loki rules.

## Findings that shaped it

- MiniStack's CloudTrail records nothing unless `CLOUDTRAIL_RECORDING=1` (or the runtime config call), keeps
  it in memory, and delivers nowhere: a bridge writes LookupEvents into CloudWatch Logs.
- **MiniStack's `GetMetricData` ignores StartTime, EndTime and ScanBy** and returns every datapoint since
  the start, oldest first. YACE reads the first value as the newest, so it exported numbers hours old
  (0 and 38 while CloudWatch held 100). `cloudwatch_exporter` ignores `AWS_ENDPOINT_URL`. `GetMetricStatistics`
  does honor its window, so the bridge reads that. Against a real AWS account YACE is the right exporter.
- The collector has no pull receiver for CloudWatch metrics in 0.115.1 or 0.162.0 (only logs).
- Naming log groups in the receiver errors on every poll until the group exists; `autodiscover` with prefix
  `/lab/` does not.
- A Grafana webhook to `/triggers/grafana` would need the organization's ingest token, which is shown once at
  issue and is in use by the live Datadog webhook, so it cannot be read or rotated. The alert therefore takes
  the Alertmanager path that is already deployed.
- Editing the observability instance's `user_data` replaces it. Nothing here touches it; the new config files
  roll out through the existing redeploy step, which runs again if the instance is ever replaced.

## Verified locally (2026-10-10)

MiniStack 1.5.21 on this Mac, the real shop binary and an emitter: CloudWatch metrics reach Prometheus
(newest value, 15 s scrape), logs and CloudTrail reach Loki with `service_name` labels, the dashboard renders,
and with the error rate at about 100% the Grafana rule fires after about two minutes and Alertmanager posts the
webhook (`alertname=LabCheckoutErrorRateHigh`, `service=checkout-api`, `severity=warning` which is SEV-2).
`pnpm exec jest` on the alertmanager suites: 49 passed, including the new attach test. Typecheck and lint clean.

## Not yet done (needs production)

1. `terraform apply` in `envs/demo-lab` (peering, lab route, SSM parameter), then `enable_lab_peering = true`
   and a targeted apply in `envs/dev` (routes, security group, observability config). Targeted, never the full
   apply (see CLAUDE.md on `app_source_revision`).
2. Push `landfall-lab-shop:0.2.0` to ECR Public; `lab.sh up` then `lab.sh shop` and `lab.sh observe`.
3. In Landfall: point the organization's `default` Loki, Prometheus and Grafana connections at the
   observability instance (they still say `http://loki:3100`, `http://prometheus:9090`, `http://grafana:3000`,
   the compose names from when the stack lived on the app instance, which is why every read fails) with
   `allowPlainHttpPrivate`, and set `INTEGRATIONS_PRIVATE_HTTP_ORG_IDS` / `_CIDRS` on core-api (added to
   `envs/dev/main.tf`: this organization, `10.0.1.60/32`), rolled out by the targeted-SSM recipe, because the
   opt-in is refused until the deployment lists both. Grafana's connection also needs a new service-account
   token: the instance's Grafana database is not the one the old token came from.
4. A room opened by an alert has no scope, so Beacon reads the organization's whole catalog (including the
   production AWS account's CloudTrail, which shows the lab's own plumbing). `lab.sh alert` scoped its room
   by hand. Decide whether an alert's labels should scope the room, or the demo scopes it right after it opens.
5. Live check: break, wait for the room to open, resolve it, break again and confirm a second room opens.
