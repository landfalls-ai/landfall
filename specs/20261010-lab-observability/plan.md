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

## Applied and verified in production (2026-10-10)

- `envs/demo-lab`: peering `pcx-0648837e1da3b00e0` (accepted), one route to `10.0.1.60/32`, SSM
  `/landfall-lab/observability/private-ip`. `envs/dev`, targeted only: the lab route, the observability security
  group (the lab push rules and, found missing, the app instance's 9090 and 3000 rules), the two
  `INTEGRATIONS_PRIVATE_HTTP_*` parameters, the observability config and its redeploy. The full dev plan still
  wants unrelated drift (local image builds, the app compose parameter, Datadog): not applied. Applying the
  observability config needs `app_private_ip` pinned to a literal for that one apply, because the module reads the
  app instance's output and any target on it drags in `build_push_app`.
- Two things only the apply found: AWS rejects an apostrophe in a security-group description, and SSM rejects `{{`
  in a value (the dashboard is stored base64).
- The observability instance's Loki ingester had been "not ready" since about 2026-09-26 (it was refusing pushes);
  restarting the container fixed it.
- core-api and background-worker rolled through the staged script with the re-rendered `.env` (exactly the two
  new keys changed). Loki and Prometheus connections repointed at `10.0.1.60`; health checks `connected`.
- Live: `lab.sh break schema` opened **Landfall 176** (`LabCheckoutErrorRateHigh`, source alertmanager) about
  three minutes later, in the `landfall` organization. Beacon read Prometheus (found the error-rate jump, built a
  chart) and the lab's MySQL. Its three Loki queries failed with a bare 400: a valid query through Landfall's proxy
  returns the lab's `order not written` lines, and an over-limit one gives only "Loki HTTP 400". The Loki plugin
  now includes Loki's reason for a 4xx.
- An alert-opened room does not start Beacon and is unscoped; `lab.sh watch` scopes it to the four lab sources,
  adds both agents and starts Beacon.

## Rehearsal 2 (2026-10-10): logs now reach Beacon

Room Landfall 177 had no widget from Loki: checkout logs its schema failure and exits at once, and the shop's
CloudWatch logger sent in 3 s batches, so the line that names the cause never left the process. Shop 0.2.2 sends
error-level lines synchronously and creates the log group before the first line. Room Landfall 178 (after
`lab.sh incident schema`): Beacon built an error-rate chart (Prometheus), ready replicas (Kubernetes), **Checkout
API Error Logs (Loki)**, a MySQL error table and the remediation, and concluded at 95% in about 2.5 minutes.
Screenshots in `screenshots/`; the run sheet is `demos/lab/INCIDENT-RUNBOOK.md`.

## Rehearsal 3 (2026-10-10): a hard incident and two real clients

- `lab.sh incident connlimit`: the shop's database user capped at 1 connection (CloudTrail breadcrumb from
  `release-pipeline`), sessions killed, routine redeploy. A cap of 2 left one healthy pod per service (no customer
  impact, no alert), so it is 1. Beacon (room Landfall 179) found the cause (it cited 2, from stale history).
- A CloudTrail ingestion bug found by a real client: the bridge stamped each event with its own time, a few seconds in
  the past, and the collector's poll cursor had moved on, so late events were skipped for good. It now stamps the
  bridging time (original `eventTime` stays in the JSON) and replays the last 30 minutes at start.
- `demos/lab/seats.mjs`: alice (Claude Code 2.1.296 with the mod, in tmux) joined from a share link; Beacon's widgets
  reached her Wall tab, her agent's Loki finding corrected Beacon in the web room, and her chart is an `edge.widget`
  on her dashboard.
- Mistakes worth keeping: copying a CLI login into the seat's profile signed the real CLI out (refresh tokens rotate);
  a read-only `tmux attach` makes every tmux command fail.
- Not done: the Claude desktop seat (macOS permissions and a locked screen), screen recording, the desktop `/landfall`
  menu experiment (`~/lf-live/landfall-overlay`). Instructions: `demos/lab/INCIDENT-RUNBOOK.md`.

## Still open

1. Merge PR #2356 (it carries the Alertmanager attach fix), then break, resolve or archive, and break again to
   confirm a second room opens. Production runs the old lookup until then.
2. The Grafana connection (`http://grafana:3000`) still points at the old host and needs a new service-account
   token from the observability instance's Grafana.
3. Whether an alert's labels should scope the room in the product (second PR), instead of `lab.sh watch`.
4. Rooms 176 and later are real incidents the second brain can learn from: archive rehearsal rooms
   (`landfall.mjs archive <id>`).
