// Scenario model (feature 002, US3). See contracts/scenario.md + PRODUCT_PLAN §13.
//
// A scenario is a typed, versioned, CODE-defined object (never a DB row). It
// drives an environment through ordered phases (baseline → fault → recovery),
// each phase being a fully-specified set of metric series / logs / target-health
// / change records the telemetry simulator materialises against LocalStack, plus
// an optional real-trigger fire. All shapes are pure data so a run is a pure
// function of (scenario, seed, clock).

import type { EntityRef } from '@landfall/signals';

/** The ordered phases every scenario progresses through (data-model.md). */
export type ScenarioPhaseName = 'baseline' | 'fault' | 'recovery';

/** A CloudWatch metric dimension (`{ Name, Value }`). */
export interface MetricDimension {
  Name: string;
  Value: string;
}

/**
 * One metric series to publish for a phase. The simulator writes `count`
 * datapoints spaced `intervalMs` apart across the phase, each at
 * `phaseStart + i*intervalMs` with value `value ± seeded jitter`. Timestamps are
 * clock-derived and values are seed-derived, so the series is replayable.
 */
export interface MetricSeriesSpec {
  namespace: string;
  metricName: string;
  /** CloudWatch StandardUnit string, e.g. `Percent` | `Milliseconds` | `Count`. */
  unit: string;
  dimensions: MetricDimension[];
  /** Baseline value the series centres on. */
  value: number;
  /** ± jitter amplitude, applied deterministically from the seeded RNG. */
  jitter?: number;
  /** Datapoint spacing (default 60_000ms → one point/minute). */
  intervalMs?: number;
}

/** A single seeded log line, offset from the phase start. */
export interface LogLineSpec {
  offsetMs: number;
  message: string;
  /** Region tag emitted into the line (e.g. `eu-west-1`) — searchable in the raw text. */
  region?: string;
}

/** A group/stream of log lines to seed into CloudWatch Logs for a phase. */
export interface LogSeedSpec {
  logGroupName: string;
  logStreamName: string;
  lines: LogLineSpec[];
}

/**
 * ALB target-group health for a phase. Native ELBv2 `DescribeTargetHealth` is
 * Pro-gated on community LocalStack, so this is materialised as CloudWatch
 * `HealthyHostCount` / `UnHealthyHostCount` metrics under `AWS/ApplicationELB`.
 */
export interface TargetHealthSpec {
  namespace: string;
  dimensions: MetricDimension[];
  healthy: number;
  total: number;
  /** Datapoint spacing (default 60_000ms). */
  intervalMs?: number;
}

/**
 * A synthetic change record (e.g. the "14:32 deploy"). Native CloudTrail
 * `LookupEvents` is Pro-gated on community LocalStack, so a change is seeded as a
 * deploy log line plus a `DeploymentCount` metric annotation.
 */
export interface ChangeSeedSpec {
  kind: string;
  message: string;
  region?: string;
  logGroupName: string;
  logStreamName: string;
  /** Namespace for the `DeploymentCount` annotation metric. */
  metricNamespace: string;
  metricDimensions: MetricDimension[];
  /** Offset from the phase start (default 0 → at t=0 of the phase). */
  offsetMs?: number;
}

/**
 * If set on a phase, the runner fires this CloudWatch-alarm-shaped payload at the
 * **real** trigger gateway (`POST /triggers`) with the tenant ingest token —
 * war-room creation is exercised, never faked (FR-016).
 */
export interface TriggerSpec {
  payload: Record<string, unknown>;
}

/** One fully-specified scenario phase. */
export interface PhaseSpec {
  name: ScenarioPhaseName;
  durationMs: number;
  metrics: MetricSeriesSpec[];
  logs?: LogSeedSpec[];
  targetHealth?: TargetHealthSpec;
  changes?: ChangeSeedSpec[];
  fireTrigger?: TriggerSpec;
}

/** A typed, code-defined scenario (contracts/scenario.md). */
export interface Scenario {
  key: string;
  entity: EntityRef;
  phases: PhaseSpec[];
  /** The scenario's known-true cause (feature 119, data-model.md). Used by the local
   * investigation harness to assert Beacon's hypothesis is substantively correct, not
   * merely present — a scenario author states the ground truth once, here, rather than
   * the harness re-deriving it from the phase data. */
  rootCause?: string;
  /** The widget kinds (e.g. 'chart', 'stat', 'timeline', 'logView') the local
   * investigation harness expects an investigation of this scenario to produce (feature
   * 119, FR-006). Optional — a scenario without this opts out of the widget-shape check,
   * it doesn't fail it. */
  expectedWidgetKinds?: string[];
}

/** The resolved time window a phase occupied during a run. */
export interface PhaseWindow {
  startMs: number;
  endMs: number;
  from: string;
  to: string;
}

/** The `POST /triggers` response shape the runner captures from `fireTrigger`. */
export interface TriggerFireResult {
  incidentId: string;
  tenantId: string;
  entity: { kind: string; id: string };
  proposedSeverity: string;
  workspaceUrl: string;
}

/** The result of a completed scenario run. */
export interface ScenarioRunResult {
  scenarioKey: string;
  seed: number;
  entity: EntityRef;
  /** The exact time window each phase occupied (for querying telemetry back). */
  windows: Record<ScenarioPhaseName, PhaseWindow>;
  /** Present when a phase fired the real trigger. */
  incident?: TriggerFireResult;
}
