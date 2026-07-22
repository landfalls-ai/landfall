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
