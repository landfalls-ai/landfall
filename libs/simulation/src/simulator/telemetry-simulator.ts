// Telemetry simulator (feature 002, US3, T027).
//
// The dev/CI test double that WRITES the scenario's telemetry into LocalStack so
// the read-only `@landfall/signals` plugins return real-shaped data. It is NOT a
// product path: per contracts/scenario.md §"Real trigger path" the simulator
// writes to the mock only and is exempt from the read-only guardrail that
// governs the product adapters. Writing here never touches production AWS.
//
// Drives LocalStack via AWS **write** SDK clients:
//   - `PutMetricData` for every metric series (5xxErrorRate, OriginLatencyP99,
//     CacheHitRate, HealthyHostCount, …);
//   - `CreateLogGroup` / `CreateLogStream` / `PutLogEvents` for CloudFront/WAF
//     error lines and the deploy change line.
//
// Community-LocalStack limits: native ELBv2 (target health) and CloudTrail
// (change events) are Pro-gated, so "ALB 2/6 healthy" is represented as a
// `HealthyHostCount=2` metric (total 6) and the "14:32 deploy" as a deploy log
// line + a `DeploymentCount` metric annotation.
//
// Determinism: every timestamp comes from the injected phase-start instant and
// every value's jitter comes from the injected seeded RNG, consumed in a fixed
// order — so the same (seed, clock) always writes identical telemetry (SC-008).

import {
  CloudWatchClient,
  PutMetricDataCommand,
  type MetricDatum,
  type StandardUnit,
} from '@aws-sdk/client-cloudwatch';
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
  PutLogEventsCommand,
  type InputLogEvent,
} from '@aws-sdk/client-cloudwatch-logs';

import type { Rng } from '../rng';
import type {
  ChangeSeedSpec,
  LogSeedSpec,
  MetricSeriesSpec,
  PhaseSpec,
  TargetHealthSpec,
} from '../model';

/** Endpoint + region + credentials the write clients are built from (LocalStack). */
export interface SimulatorConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const DEFAULT_INTERVAL_MS = 60_000;

/** Round to 2 decimals so published values are stable/comparable across runs. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** True when an AWS error is a benign "already exists" for log group/stream. */
function isAlreadyExists(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? '';
  return name === 'ResourceAlreadyExistsException';
}

/**
 * Writes a scenario phase's telemetry into LocalStack. Owns its own AWS write
 * clients built from the injected LocalStack config; nothing here is exposed to
 * product code.
 */
export class TelemetrySimulator {
  private readonly cw: CloudWatchClient;
  private readonly logs: CloudWatchLogsClient;
  private readonly ensuredStreams = new Set<string>();

  constructor(config: SimulatorConfig) {
    const clientConfig = {
      endpoint: config.endpoint,
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    };
    this.cw = new CloudWatchClient(clientConfig);
    this.logs = new CloudWatchLogsClient(clientConfig);
  }

  /**
   * Materialise one phase at `startMs`. `rng` is the run-wide seeded generator,
   * consumed in a fixed order (metrics → datapoints) so runs stay identical.
   */
  async applyPhase(phase: PhaseSpec, startMs: number, rng: Rng): Promise<void> {
    for (const spec of phase.metrics) {
      await this.publishMetric(spec, phase.durationMs, startMs, rng);
    }
    if (phase.targetHealth) {
      await this.publishTargetHealth(phase.targetHealth, phase.durationMs, startMs);
    }
    for (const change of phase.changes ?? []) {
      await this.seedChange(change, startMs);
    }
    for (const log of phase.logs ?? []) {
      await this.seedLogs(log, startMs);
    }
  }

  /** Publish one metric series as `count` datapoints across the phase. */
  private async publishMetric(
    spec: MetricSeriesSpec,
    durationMs: number,
    startMs: number,
    rng: Rng,
  ): Promise<void> {
    const interval = spec.intervalMs ?? DEFAULT_INTERVAL_MS;
    const count = Math.max(1, Math.floor(durationMs / interval));
    const data: MetricDatum[] = [];
    for (let i = 0; i < count; i += 1) {
      const jitter = spec.jitter ? (rng.next() * 2 - 1) * spec.jitter : 0;
      data.push({
        MetricName: spec.metricName,
        Timestamp: new Date(startMs + i * interval),
        Value: round2(spec.value + jitter),
        Unit: spec.unit as StandardUnit,
        Dimensions: spec.dimensions,
      });
    }
    await this.cw.send(
      new PutMetricDataCommand({ Namespace: spec.namespace, MetricData: data }),
    );
  }

  /**
   * Materialise ALB target health as CloudWatch `HealthyHostCount` /
   * `UnHealthyHostCount` metrics (native ELBv2 is Pro-gated). Flat, no jitter —
   * the story asserts an exact `HealthyHostCount` (2 in fault, 6 at baseline).
   */
  private async publishTargetHealth(
    spec: TargetHealthSpec,
    durationMs: number,
    startMs: number,
  ): Promise<void> {
    const interval = spec.intervalMs ?? DEFAULT_INTERVAL_MS;
    const count = Math.max(1, Math.floor(durationMs / interval));
    const data: MetricDatum[] = [];
    for (let i = 0; i < count; i += 1) {
      const ts = new Date(startMs + i * interval);
      data.push({
        MetricName: 'HealthyHostCount',
        Timestamp: ts,
        Value: spec.healthy,
        Unit: 'Count',
        Dimensions: spec.dimensions,
      });
      data.push({
        MetricName: 'UnHealthyHostCount',
        Timestamp: ts,
        Value: Math.max(0, spec.total - spec.healthy),
        Unit: 'Count',
        Dimensions: spec.dimensions,
      });
    }
    await this.cw.send(
      new PutMetricDataCommand({ Namespace: spec.namespace, MetricData: data }),
    );
  }

  /** Seed a synthetic change: a deploy log line + a `DeploymentCount` annotation. */
  private async seedChange(spec: ChangeSeedSpec, startMs: number): Promise<void> {
    const at = startMs + (spec.offsetMs ?? 0);
    await this.seedLogs(
      {
        logGroupName: spec.logGroupName,
        logStreamName: spec.logStreamName,
        lines: [{ offsetMs: spec.offsetMs ?? 0, message: spec.message, region: spec.region }],
      },
      startMs,
    );
    await this.cw.send(
      new PutMetricDataCommand({
        Namespace: spec.metricNamespace,
        MetricData: [
          {
            MetricName: 'DeploymentCount',
            Timestamp: new Date(at),
            Value: 1,
            Unit: 'Count',
            Dimensions: spec.metricDimensions,
          },
        ],
      }),
    );
  }

  /** Seed CloudWatch Logs lines, creating the group/stream idempotently. */
  private async seedLogs(spec: LogSeedSpec, startMs: number): Promise<void> {
    await this.ensureStream(spec.logGroupName, spec.logStreamName);
    // PutLogEvents requires timestamps in ascending order within a batch.
    const events: InputLogEvent[] = spec.lines
      .map((line) => ({
        timestamp: startMs + line.offsetMs,
        message: line.region ? `${line.message} region=${line.region}` : line.message,
      }))
      .sort((a, b) => a.timestamp - b.timestamp);
    await this.logs.send(
      new PutLogEventsCommand({
        logGroupName: spec.logGroupName,
        logStreamName: spec.logStreamName,
        logEvents: events,
      }),
    );
  }

  /** Create a log group + stream once per run (idempotent against re-runs). */
  private async ensureStream(group: string, stream: string): Promise<void> {
    const key = `${group}::${stream}`;
    if (this.ensuredStreams.has(key)) {
      return;
    }
    try {
      await this.logs.send(new CreateLogGroupCommand({ logGroupName: group }));
    } catch (error) {
      if (!isAlreadyExists(error)) {
        throw error;
      }
    }
    try {
      await this.logs.send(
        new CreateLogStreamCommand({ logGroupName: group, logStreamName: stream }),
      );
    } catch (error) {
      if (!isAlreadyExists(error)) {
        throw error;
      }
    }
    this.ensuredStreams.add(key);
  }
}
