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
