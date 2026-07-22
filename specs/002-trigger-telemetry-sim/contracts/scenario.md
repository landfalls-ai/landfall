# Contract: Scenario Definition & Runner (feature 002)

**Requirement**: FR-012–FR-019. Deterministic, replayable scenarios drive LocalStack (+ the mock Datadog endpoint) through baseline → fault → recovery, and double as evals.

## Scenario definition (`@landfall/simulation`)

A scenario is a typed, versioned, code-defined object (not a DB row):

```ts
interface Scenario {
  key: string;                     // e.g. 'cloudfront-5xx'
  entity: EntityRef;               // the thing the story is about (E123 → origin ALB → web-edge)
  phases: ScenarioPhase[];         // ordered: baseline, fault, recovery
  expectations: EvalExpectation[]; // asserted by the eval
}

interface ScenarioPhase {
  name: 'baseline' | 'fault' | 'recovery';
  durationMs: number;
  metrics: MetricSeriesSpec[];     // series to publish (CloudWatch PutMetricData shapes)
  logs?: LogSeedSpec[];            // log lines to seed (CloudWatch Logs)
  targetHealth?: TargetHealthSpec; // ALB target group healthy/total (e.g. 2/6)
  changes?: ChangeSeedSpec[];      // e.g. the '14:32 deploy' CloudTrail/synthetic change
  fireTrigger?: TriggerSpec;       // if set, fire the real trigger gateway (FR-016)
}
```

## Canonical scenario — `cloudfront-5xx` (from PRODUCT_PLAN §13)

- **baseline**: 5xx ≈ 0.2%, cache-hit ≈ 92%, origin p99 ≈ 40 ms; ALB 6/6 healthy.
- **fault (t=0)**: seed a "14:32 deploy" change; ALB target group → **2/6 healthy**; origin p99 → ~4× (≈160 ms); 5xx ramps to ~**6%**; CloudFront/WAF logs seeded with the matching error pattern concentrated in **eu-west-1**; `fireTrigger` sends a CloudWatch-alarm-shaped payload through `POST /triggers`.
- **recovery**: series return to baseline; ALB back to healthy.

## Runner

```ts
interface ScenarioRunner {
  run(scenario: Scenario, opts?: { seed?: number; clock?: Clock }): Promise<ScenarioRunResult>;
  advanceTo(phase: string): Promise<void>;   // step control for tests/demo
}
```

- **Deterministic**: timestamps come from an injected `clock`; any randomness from `seed`. No wall-clock / `Math.random` in scenario logic → same inputs yield identical observable telemetry (SC-008).
- **Real trigger path**: `fireTrigger` calls the actual trigger gateway (not a shortcut) so war-room creation is exercised (FR-016).
- The simulator writes to the **mock (LocalStack)** only — this is the test double, so it is exempt from the product read-only guardrail (which governs the adapters).

## Eval

```ts
interface EvalExpectation {
  description: string;
  assert(signals: SignalsService, incident: IncidentRef): Promise<{ ok: boolean; detail?: string }>;
}
```

Golden `cloudfront-5xx` expectations (FR-018): the trigger produced an incident with the correct entity + proposed severity; in the fault window the root-cause signals are present (ALB 2/6 since the deploy, 5xx/latency elevated in eu-west); recovery returns signals to baseline. A regression that breaks trigger normalization, an adapter, or the signal model makes an expectation fail with a clear `detail` (FR-019). Runs in the `test:integration` CI job via the Testcontainers LocalStack module.
