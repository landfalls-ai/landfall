# Quickstart: SLO & Error-Budget Engine (Slice A + B)

## Run the pure calculator tests (no DB/services needed)

```bash
pnpm nx test slo
```

Covers: fast-burn, slow-burn, no-burn, indeterminate-window, and determinism/reproducibility
scenarios directly off the spec's Acceptance Scenarios (User Story 2).

## Run the SLO module integration test (Testcontainers)

```bash
pnpm nx run core-api:test:integration --testPathPattern=slo
```

Verifies: an SLO Definition created under one org is never visible to another org (SC-002, RLS), and
the evaluator produces a `BurnRateResult` retrievable via `GET /o/:slug/slo/:id/burn-rate`.

## Manual smoke test (dev env)

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Create an org + a discovered signal (or use the LocalStack simulation harness's CloudFront 5xx
   scenario per PRODUCT_PLAN §13, which already produces a signal with a usable error/total shape).
3. `POST /o/:slug/slo` with a definition pointing at that signal + a `totalCountPath`/`badCountPath`
   into its raw response shape. To get a genuinely *live*, multi-window evaluation (rather than one
   static read reused for fast/slow/full-window), also declare `startParamKey`/`endParamKey` (+
   `timeParamEncoding`, default `iso`) naming the two `params` keys that carry the read's time bounds
   — e.g. `{ "startParamKey": "StartTime", "endParamKey": "EndTime" }` for a CloudWatch
   `getMetricStatistics` definition, or `{ "startParamKey": "from", "endParamKey": "to",
   "timeParamEncoding": "epoch_s" }` for a Datadog metrics query. Omitting these keeps the pre-fix
   static-read behavior (fine for a point-in-time operation like `describeTargetHealth`, not fine for
   a genuinely time-series one).
4. Wait one evaluator tick (or trigger it manually in a dev-only hook if provided).
5. `GET /o/:slug/slo/:id/burn-rate` — confirm remaining budget / burn multiple / projected breach are
   populated and change as the simulated signal's error rate is varied across fast-burn / slow-burn /
   healthy scenarios.
6. Load the war room / dashboard and confirm the `w-error-budget` widget renders the same numbers and
   shows a "stale" badge when the signal source is made to fail.

## What this slice deliberately does NOT do

No incident opens, no severity changes, no page fires as a result of any burn-rate value in this
slice (Slice C is separate, future work) — this quickstart never expects to see a new war room appear
just because a burn multiple crossed 1x.
