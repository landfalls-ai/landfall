# Real recorded telemetry — capture log

Read-only captures against the real `app.landfalls.ai` dev AWS account (692539599137,
`landfall-dev-app` EC2 instance, `i-0041cd4435a2889c0`) and the real Datadog org
(`datadoghq.com`, org 2008334), taken 2026-08-19. No write calls were made to either
system; nothing was triggered, created, or modified.

## What's in here

- `all-metrics.json` — every CloudWatch metric/dimension combination visible to this AWS
  account (1172 total). Real namespaces present: the standard `AWS/*` set, plus one real
  custom namespace — `Landfall/SelfMonitoring` (matches `SelfMonReconcileService` in
  `apps/core-api`), currently exposing one metric (`SnsDeliveryFailures`).
- `cloudwatch-list-metrics.json` — metrics scoped to `landfall-dev-app` specifically
  (EC2 + its EBS volume).
- `cloudwatch-ec2-cpu-landfall-dev-app.json` — real 7-day hourly `AWS/EC2 CPUUtilization`
  series for `landfall-dev-app` (168 datapoints, Average+Maximum). Useful as a real
  baseline/noise-floor reference for any scenario's "baseline" phase.
- `cloudwatch-selfmon-sns-failures.json` — real (empty — no failures in the window,
  which is itself useful signal) query against the one custom app metric.
- `cloudtrail-sample.json` — 20 real recent CloudTrail management events. Dominated by
  the real Datadog↔AWS integration's own polling (`DescribeInstances`,
  `DescribeLoadBalancers`, `DescribeTargetGroups`, `ListClusters`, `UpdateInstanceInformation`
  from SSM) — confirms the Datadog AWS integration is genuinely live and polling this
  account roughly once a minute. Real event shape/field reference for any CloudTrail-based
  scenario.
- `datadog-monitors.json` — **8 real monitor definitions**, the most directly useful find:
  - `[core-api] Log volume above expected on dev` — a real log-volume alert scoped to
    `@aws.awslogs.logGroup:/landfall/dev/core-api`. This is the **real production log
    group name** — use it verbatim in any CloudWatch-Logs-shaped scenario fixture instead
    of inventing one.
  - 7 standard host-level monitors (CPU idle, disk latency/usage, system load, network
    in/out, memory) — standard Datadog Agent monitor queries (`avg:system.cpu.idle{*}`
    etc.), useful as real query-syntax reference even though (see below) no host is
    currently reporting them.
- `datadog-incidents.json` — real incidents list: **0 currently open**. Confirms there
  was nothing to disturb, and gives the real (empty) response envelope shape for the
  incidents API.
- `datadog-metrics-sample.json` — real query against `avg:system.cpu.idle{*}` over the
  last 6h: **empty series**. No host is currently reporting Datadog Agent host metrics
  (the AWS-integration polling seen in CloudTrail is cloud-integration only, not an
  installed host agent) — so Datadog host-level scenario data can't be captured live
  right now; the 7 monitor *queries* above are still a valid schema/syntax reference for
  hand-authoring structurally-faithful fixtures.
- `datadog-logs-sample.json` — **empty; logs search failed** with `403 Flex is not
  available for the organization` — this Datadog org's plan tier doesn't have Logs
  enabled. Real logs cannot be captured from this org at all; any Datadog-logs-shaped
  scenario content has to be schema-faithful (from public Datadog Logs API docs), not
  recorded.

## What this settles for `../PLAN.md` Phase 1/2

- CloudWatch/CloudTrail: real capture works end-to-end; `landfall-dev-app`'s real
  `CPUUtilization` series is a legitimate baseline-noise reference today, and the account
  has real custom-namespace precedent (`Landfall/SelfMonitoring`) worth mirroring in the
  local LocalStack materializer.
- Datadog: real *monitor definitions* captured (highest value: the real log-group name),
  but real *metric/log data* is not currently capturable from this org (no host agent
  reporting, Logs plan tier not enabled) — Phase 2's Datadog-mock scenario should be
  built schema-faithful from the monitor queries + public API docs, not from a live pull,
  and that's fine; it was always going to be mockserver-stubbed, not literally replayed.
- No real incidents existed to accidentally reference or collide with.
