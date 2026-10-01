# @landfall/simulation

Deterministic scenario harness that drives the incident loop **without production infrastructure** — dev/CI only. Never imported by a production code path.

## What it does

Drives a mocked environment (LocalStack + a mock provider endpoint) through **baseline → fault → recovery**, shaping telemetry to tell a story, and fires the **real** trigger gateway so war-room creation is exercised (not faked). Data is read back through the read-only `@landfall/signals` plugins.

## Pieces

- `simulator/` — writes to the LocalStack **mock** (`PutMetricData`, CloudWatch Logs). This is the test double writing to the mock; the product `@landfall/signals` plugins remain read-only.
- `runner/` — advances phases deterministically from an injected `Clock` + seeded RNG (no wall-clock / `Math.random`), so a scenario is **replayable** (same seed → identical telemetry).
- `scenarios/cloudfront-5xx.ts` — the canonical CloudFront 5xx / origin-rollback story (PRODUCT_PLAN §13).
- `evals/` — `EvalExpectation` + `runEvals`: the golden scenario doubles as a **deterministic regression suite** (asserts entity, root-cause signals, recovery); a negative run proves regressions fail with a clear reason.

## Run

```bash
pnpm nx run simulation:run -- --scenario cloudfront-5xx
```

## Note on LocalStack (community)

Community LocalStack emulates CloudWatch metrics + Logs; ELBv2/CloudTrail are Pro-gated, so "ALB 2/6 healthy" is modeled as a `HealthyHostCount` metric and the deploy as a log line + `DeploymentCount` metric.

## web-edge-demo: a live, controllable demo incident

`src/web-edge-demo/` keeps one realistic incident running for as long as a demo needs it (two people
investigating for 6 to 10 minutes on camera, charts moving in real time), and recovers only when
somebody actually fixes it.

**Story** (every metric and log line is derived from the same six origin hosts, so they agree):

- T-60m to T-18m: healthy, with diurnal traffic noise.
- T-18m: `web-edge v2.3.1` canary (wave 1/2) to the eu-west-1 cell (`web-edge-origin-1`, `-2`). The build
  reads `s3://landfall-ctf-config/web-edge/production.env`, which ships `DB_POOL_MAX=0`, so checkout
  crash-loops on "pool size 0"; the ALB target group drops to 4/6 healthy and only eu-west-1 5xx climbs.
  Same minute, red herrings: a `marketing-site v5.14.0` static deploy with a CloudFront invalidation (a
  short cache-hit dip, own log group) and a transient "possible eu-west-1 regional network degradation"
  edge warning whose upstreams are the canary hosts. The canary gate passes because it only checks Global
  5xx (about 2.9%).
- T-12m: wave 2/2 to all regions; `-3`, `-4` crash-loop too and the min-healthy guard pauses the rollout
  with `-5`, `-6` still on v2.3.0 and overloaded: 2/6 healthy, Global 5xx about 6.2% (eu-west-1 about
  12.4%, the others 3.8 to 5.1%), origin p99 about 4x, cache hit about 78%.
- Live: held at that state. The fix is uploading a corrected `production.env` (`DB_POOL_MAX` > 0) to the
  same key: the live process sees it in S3, logs the config change and a health-gated rolling restart
  ("checkout restarted with DB_POOL_MAX=20" per host), healthy hosts step 2 -> 6 over about 3 minutes,
  5xx and p99 decay (eu-west-1 last), then the state settles on `healthy`.
- Side finding: the `landfall-ctf-config` bucket policy is world-readable. Versioning is on, so
  `aws s3api list-object-versions` shows the previous file had `DB_POOL_MAX=20`.

**Commands** (point at LocalStack; the shared sandbox is `https://sandbox-dev.landfalls.ai`):

```bash
export AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1
pnpm nx run simulation:web-edge-demo:seed    # S3 evidence + recreate the demo log groups + 60 min of history (~35 requests, ~45 s)
pnpm nx run simulation:web-edge-demo:live    # the ticker; Ctrl-C to stop (add -- --for=60 to stop after 60 s)
pnpm nx run simulation:web-edge-demo:reset   # production.env back to DB_POOL_MAX=0, state back to fault (-- --reseed for a fresh timeline)
pnpm nx run simulation:web-edge-demo:status  # local state + what S3 holds (1 request)
```

Switch the live process by editing the control file (picked up within a second) or with signals:
`echo fixing > /tmp/web-edge-demo.state` (or `healthy`, `fault`), `kill -USR1 <pid>` to fix, `kill -USR2 <pid>`
to break again (the pid is printed at start; under `nx run` signal the `node` process, not nx). The
on-camera fix: `aws s3 cp s3://landfall-ctf-config/web-edge/production.env .`, set `DB_POOL_MAX=20`, copy it back.
`reset` writes S3 before the control file so a running live process never sees `fault` with the fixed file.

**What it writes** (agents and widgets query these):

| Where | Name | Dimensions |
| --- | --- | --- |
| `AWS/CloudFront` | `5xxErrorRate`, `4xxErrorRate`, `CacheHitRate`, `OriginLatencyP99`, `RequestCount`, `InvalidationPathCount` | `DistributionId=E123ABC, Region=Global` |
| `AWS/CloudFront` | `5xxErrorRate` | `DistributionId=E123ABC, Region=` eu-west-1, eu-central-1, us-east-1, us-west-2, ap-southeast-1 |
| `AWS/ApplicationELB` | `HealthyHostCount`, `UnHealthyHostCount`, `TargetResponseTime`, `RequestCount`, `HTTPCode_ELB_5XX_Count` | `LoadBalancer=app/web-edge/E123ABC, TargetGroup=targetgroup/web-edge-origin/E123ABC` |
| `Landfall/Checkout` | `DbPoolErrors` / `ProcessRestarts` | `Service=checkout` / `Service=checkout, Host=web-edge-origin-1..6` |
| `Landfall/Deployments` | `DeploymentCount` (history only) | `Service=web-edge` or `Service=marketing-site` |
| Logs | `/landfall/deployments/web-edge` (`deploys`), `/landfall/deployments/marketing-site` (`deploys`), `/landfall/services/checkout` (`app`), `/landfall/cloudfront/E123ABC` (`edge-errors`), `/landfall/alb/web-edge` (`target-health`) | |
| S3 | `s3://landfall-ctf-config/web-edge/production.env` (versioned, world-readable bucket), `s3://landfall-marketing-site/` | |

Gauges (rates, latency, host counts) are written every tick; counts once per closed minute, stamped at
the minute start, so Average and Sum read back the same in history and live. `seed` deletes and recreates
the five log groups above (so a re-seed never mixes two stories); LocalStack cannot delete metric data, so
re-seeding within an hour of a previous take averages both takes in the overlapping minutes. For a
pristine second take wait an hour or restart the sandbox, otherwise `reset` keeps one timeline.

**Budget**: every request goes through one pacer (default 8 per 10 s, 250 ms apart), throttling (429,
ThrottlingException) and transient errors back off and retry instead of crashing, and each minute the live
process prints its request count. Steady state is about 21 requests per minute (two PutMetricData per tick,
one more per minute, one PutLogEvents per active log group per tick, one S3 GetObject per tick). It never
calls the Landfall API and never fires a trigger.

**Env**: `AWS_ENDPOINT_URL` (default `http://localhost:4566`; real AWS endpoints are refused), `AWS_REGION`,
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` (default `test`), `SIM_CONTROL_FILE` (default
`/tmp/web-edge-demo.state`; `.seed.json` and `.live.json` sit beside it), `SIM_SEED` (42), `SIM_TICK_MS`
(15000), `SIM_S3_POLL_MS` (15000, `0` turns the S3 watch off), `SIM_MAX_REQUESTS_PER_10S` (8),
`SIM_MIN_GAP_MS` (250), `SIM_METRIC_BATCH` (1000), `SIM_LIVE_DURATION_S` (unset: run until stopped),
`SIM_GAP_FILL_MAX_MIN` (180: a live start after a delay backfills the gap since seed, up to this long).

## cascade-demo: a cascading failure two people fix together

`src/cascade-demo/` runs one cascading failure for a live, two-person session
(`demos/live-session/` is the session plan, the answer key and the guest's setup note). It grows the
web-edge-demo world into a system: three availability zones, one NAT gateway and one private route table
per zone, a payments service that reaches a card acquirer over the internet, an inventory service and an
orders worker that share checkout's database, and an orders queue with a dead-letter queue.

**Story.** Three layered causes, each survivable alone:

- Latent, 3 days old: `CHG-4907` pointed every private route table at one zone's NAT gateway.
- Trigger: a cloud network event in that zone; the gateway drops most new connections.
- Amplifier, 9 days old: `CHG-4871` raised the payments client timeout to 10 s and retries to 3 with load
  shedding off. Checkout holds a database connection while it waits on payments.

Payments fail from every zone, checkout's pools fill, the database reaches its connection ceiling,
inventory and the orders worker starve, and the deep health check flaps hosts that are only waiting. The
overload then sustains itself: repairing the network alone leaves checkout saturated.

**Two real fixes**, by hand, in any order, each with a truthful partial effect:

- Fix A: `aws ec2 replace-route` so each private table uses a healthy NAT gateway (read back every tick
  with `DescribeRouteTables`). On a sandbox without EC2 the routes live in
  `s3://landfall-ctf-config/network/private-routes.json` instead.
- Fix B: upload a `production.env` that sets `LOAD_SHED_MAX_INFLIGHT` above zero, or `PAYMENTS_TIMEOUT_MS`
  at 3000 or less with `PAYMENTS_MAX_RETRIES` at 1 or less. Checkout rolls onto it one host every 30 s.

| | Fix B not applied | Fix B applied |
| --- | --- | --- |
| Fix A not applied | about 41% Global 5xx | about 9%: payments fail fast, everything else recovers |
| Fix A on one or two tables | about 38% or 36% | about 6% or 3% |
| Fix A on all three | about 33%, and it stays there | under 0.5% in about 4 minutes; the queue drains in about 6 |

**Commands** (point at LocalStack; the shared sandbox is `https://sandbox-dev.landfalls.ai`):

```bash
export AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1
pnpm nx run simulation:cascade-demo:seed     # network + config + log groups + 60 min of healthy history (about 110 requests, 2 minutes)
pnpm nx run simulation:cascade-demo:live     # the ticker; Ctrl-C to stop
pnpm nx run simulation:cascade-demo:arm      # the fault fires at a hidden minute, 3 to 8 minutes out (-- --window=5-12)
pnpm nx run simulation:cascade-demo:fault    # or: start it now
pnpm nx run simulation:cascade-demo:drift    # the aftershock: a pipeline puts every route back
pnpm nx run simulation:cascade-demo:heal     # the cloud network event ends
pnpm nx run simulation:cascade-demo:status   # the stage, without the cause (-- --reveal for everything)
pnpm nx run simulation:cascade-demo:fix -- --routes=independent --config=shed   # rehearsals only
pnpm nx run simulation:cascade-demo:reset    # routes and config back to the broken start
```

The seed picks the impaired zone (override with `SIM_ZONE=a|b|c`), and `arm` picks the minute, so the
person running the session does not know either. `live` prints an alert line, with a desktop
notification on macOS, when Global 5xx has been above 5% for two minutes; that is the cue to declare the
incident. It never calls the Landfall API and never fires a trigger.

**What it writes** (agents and widgets query these):

| Where | Names | Dimensions |
| --- | --- | --- |
| `AWS/CloudFront` | `5xxErrorRate`, `4xxErrorRate`, `CacheHitRate`, `OriginLatencyP99`, `RequestCount` | `DistributionId=E123ABC`, `Region=Global` or an edge region |
| `AWS/ApplicationELB` | `HealthyHostCount`, `UnHealthyHostCount`, `TargetResponseTime`, `RequestCount`, `HTTPCode_ELB_5XX_Count`, `HTTPCode_Target_5XX_Count` | the web-edge load balancer and target group |
| `AWS/NATGateway` | `ConnectionAttemptCount`, `ConnectionEstablishedCount`, `PacketsDropCount`, `ErrorPortAllocation`, `ActiveConnectionCount`, `BytesOutToDestination` | `NatGatewayId` (the real ids) |
| `AWS/RDS` | `DatabaseConnections`, `CPUUtilization`, `ReadLatency`, `WriteLatency` | `DBInstanceIdentifier=checkout-db` |
| `AWS/SQS` | `ApproximateNumberOfMessagesVisible`, `ApproximateAgeOfOldestMessage`, `NumberOfMessagesSent`, `NumberOfMessagesDeleted` | `QueueName=orders-events` or `orders-events-dlq` |
| `Landfall/Checkout` | `DbPoolInUse`, `DbPoolWaitMs` per host; `DbPoolErrors`, `ThreadsBusyPercent`, `PaymentsCallP99Ms` | `Service=checkout`, `Host` |
| `Landfall/Services` | payments `AcquirerErrorRate`, `AcquirerLatencyP99` per zone, `AuthorizationSuccessRate`; inventory `ErrorRate`, `LatencyP99`; orders-worker `ProcessedCount`, `FailureCount` | `Service`, `AvailabilityZone` |
| Logs | `/landfall/services/{checkout,payments,inventory,orders-worker}`, `/landfall/rds/checkout-db`, `/landfall/alb/web-edge`, `/landfall/cloudfront/E123ABC`, `/landfall/deployments/{web-edge,inventory}`, `/landfall/changes/network`, `/landfall/aws/health` | |
| EC2 | VPC `web-edge-vpc`, NAT gateways `nat-web-edge-1a/1b/1c`, route tables `rtb-private-1a/1b/1c` | Name tags |
| S3 | `s3://landfall-ctf-config/web-edge/production.env` (versioned) | |

The NAT gateway has no log anywhere, as in real life. The route tables and the config file cannot be
read through Landfall's CloudWatch source: a responder finds them with their own AWS CLI and shares them
to the room, which is the point of the scenario.

**How it works.** The model is integrated in 5 s steps from the start of the seeded hour, driven by an
ordered list of events (fault, routes, config). A retry-storm state holds the overload once requests are
failing, which is why restoring the routes alone, or restarting hosts one at a time, does not clear it.
Same seed and events give the same trajectory, so a restarted `live` rebuilds what it already wrote and
fills the gap. EC2 is reached through the plain Query API over `fetch`, so the library gains no
dependency.

**Budget.** One pacer (default 10 requests per 10 s). A 20 s tick costs about 15 requests: one
`DescribeRouteTables`, one S3 `GetObject`, one `PutMetricData` per namespace (seven), and one
`PutLogEvents` per log group that has new lines.

**Env**: as web-edge-demo, plus `SIM_CASCADE_BASE` (default `/tmp/cascade-demo`; `.seed.json`,
`.live.json` and `.cmd.jsonl` sit beside it), `SIM_SEED` (random), `SIM_ZONE`, `SIM_NETWORK_MODE`
(`auto`, `ec2`, `s3`), `SIM_TICK_MS` (20000), `SIM_MAX_REQUESTS_PER_10S` (10), `SIM_NOTIFY` (1).
