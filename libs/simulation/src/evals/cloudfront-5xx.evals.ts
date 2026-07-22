// Golden `cloudfront-5xx` eval expectations (feature 002, US4 — T033).
//
// These are the deterministic, replayable assertions that turn the canonical
// scenario into a regression gate (PRODUCT_PLAN §13, contracts/scenario.md):
//   (a) the fault-phase trigger produced an incident for the correct entity
//       (`cloudfront_distribution/<id>`) at the proposed severity (`sev2`);
//   (b) in the fault window the root-cause signals are present — 5xx ≈6%,
//       origin p99 ≈4× baseline, HealthyHostCount pinned at 2, error log lines
//       concentrated in the fault region, and the 14:32 deploy change;
//   (c) recovery returns 5xx / origin p99 / health to baseline.
//
// Every expectation reads telemetry back RAW through `ctx.signals` and returns a
// clear `detail` on failure so a break in normalization, an adapter, or the
// signal model is legible in the report (FR-019).

import type { MetricDimension, PhaseWindow } from '../model';
import type { EvalContext, EvalExpectation } from './model';

/** A single CloudWatch `GetMetricStatistics` datapoint (raw provider shape). */
interface Datapoint {
  Timestamp?: Date;
  Average?: number;
  Maximum?: number;
  Minimum?: number;
}

/** One raw CloudWatch Logs event. */
interface LogEvent {
  message?: string;
}

/** GetMetricStatistics → the raw envelope + its time-sorted datapoints. */
async function metricStats(
  ctx: EvalContext,
  namespace: string,
  metricName: string,
  dimensions: MetricDimension[],
  window: PhaseWindow,
): Promise<{ partial?: boolean; error?: string; points: Datapoint[] }> {
  const res = await ctx.signals.invoke('cloudwatch', 'getMetricStatistics', {
    Namespace: namespace,
    MetricName: metricName,
    Dimensions: dimensions,
    StartTime: window.from,
    EndTime: window.to,
    Period: 60,
    Statistics: ['Average', 'Maximum', 'Minimum'],
  });
  const raw = res.raw as { Datapoints?: Datapoint[] };
  const points = [...(raw.Datapoints ?? [])].sort(
    (a, b) => (a.Timestamp?.getTime() ?? 0) - (b.Timestamp?.getTime() ?? 0),
  );
  return { partial: res.partial, error: res.error, points };
}

/** FilterLogEvents → the raw events for a log group over a window. */
async function logEvents(
  ctx: EvalContext,
  logGroupName: string,
  window: PhaseWindow,
): Promise<{ partial?: boolean; error?: string; events: LogEvent[] }> {
  const res = await ctx.signals.invoke('cloudwatch', 'filterLogEvents', {
    logGroupName,
    startTime: window.startMs,
    endTime: window.endMs,
  });
  const raw = res.raw as { events?: LogEvent[] };
  return { partial: res.partial, error: res.error, events: raw.events ?? [] };
}

/**
 * The golden expectation set for the `cloudfront-5xx` scenario. All assertions
 * read `ctx.refs` / `ctx.windows` / `ctx.incident`, so the same set can be run
 * against a deliberately-broken context to confirm it fails loudly (T032).
 */
export function cloudfront5xxExpectations(): EvalExpectation[] {
  return [
    // (a) — the trigger produced the right incident.
    {
      description:
        'trigger produced an incident for the correct entity at the proposed severity (sev2)',
      async assert(ctx) {
        const inc = ctx.incident;
        if (!inc) {
          return { ok: false, detail: 'no incident was created by the fault-phase trigger' };
        }
        if (
          inc.entity.kind !== 'cloudfront_distribution' ||
          inc.entity.id !== ctx.refs.distributionId
        ) {
          return {
            ok: false,
            detail: `incident entity ${inc.entity.kind}/${inc.entity.id} != cloudfront_distribution/${ctx.refs.distributionId}`,
          };
        }
        if (inc.proposedSeverity !== 'sev2') {
          return {
            ok: false,
            detail: `proposed severity ${inc.proposedSeverity} != sev2`,
          };
        }
        return { ok: true };
      },
    },

    // (b) — root-cause signals in the fault window.
    {
      description: 'fault window: CloudFront 5xx error rate is elevated to ~6%',
      async assert(ctx) {
        const { partial, error, points } = await metricStats(
          ctx,
          ctx.refs.cloudfrontNamespace,
          ctx.refs.fivexxMetric,
          ctx.refs.cloudfrontDimensions,
          ctx.windows.fault,
        );
        if (partial) return { ok: false, detail: `5xx signal unavailable: ${error}` };
        if (points.length === 0) {
          return { ok: false, detail: 'no 5xx datapoints in the fault window' };
        }
        const peak = Math.max(...points.map((p) => p.Average ?? 0));
        if (!(peak > 5 && peak < 8)) {
          return {
            ok: false,
            detail: `fault 5xx peak ${peak.toFixed(2)}% is outside the expected ~6% band (5–8%)`,
          };
        }
        return { ok: true };
      },
    },
    {
      description: 'fault window: origin p99 latency is ~4x the baseline',
      async assert(ctx) {
        const fault = await metricStats(
          ctx,
          ctx.refs.cloudfrontNamespace,
          ctx.refs.originP99Metric,
          ctx.refs.cloudfrontDimensions,
          ctx.windows.fault,
        );
        if (fault.partial) {
          return { ok: false, detail: `origin p99 signal unavailable: ${fault.error}` };
        }
        if (fault.points.length === 0) {
          return { ok: false, detail: 'no origin p99 datapoints in the fault window' };
        }
        const base = await metricStats(
          ctx,
          ctx.refs.cloudfrontNamespace,
          ctx.refs.originP99Metric,
          ctx.refs.cloudfrontDimensions,
          ctx.windows.baseline,
        );
        const faultPeak = Math.max(...fault.points.map((p) => p.Average ?? 0));
        const basePeak = Math.max(1, ...base.points.map((p) => p.Average ?? 0));
        const ratio = faultPeak / basePeak;
        if (ratio < 3) {
          return {
            ok: false,
            detail: `origin p99 fault ${faultPeak.toFixed(0)}ms is only ${ratio.toFixed(1)}x baseline ${basePeak.toFixed(0)}ms (expected ~4x)`,
          };
        }
        return { ok: true };
      },
    },
    {
      description: 'fault window: ALB HealthyHostCount pinned at 2 (2 of 6 healthy)',
      async assert(ctx) {
        const { partial, error, points } = await metricStats(
          ctx,
          ctx.refs.albNamespace,
          ctx.refs.healthyHostMetric,
          ctx.refs.albDimensions,
          ctx.windows.fault,
        );
        if (partial) return { ok: false, detail: `healthy-host signal unavailable: ${error}` };
        if (points.length === 0) {
          return { ok: false, detail: 'no HealthyHostCount datapoints in the fault window' };
        }
        const maxHealthy = Math.max(...points.map((p) => p.Maximum ?? -1));
        const minHealthy = Math.min(...points.map((p) => p.Minimum ?? -1));
        if (maxHealthy !== 2 || minHealthy !== 2) {
          return {
            ok: false,
            detail: `HealthyHostCount ranged [${minHealthy}, ${maxHealthy}] in the fault window, expected a constant 2`,
          };
        }
        return { ok: true };
      },
    },
    {
      description: 'fault window: 5xx error log lines concentrated in the fault region',
      async assert(ctx) {
        const { partial, error, events } = await logEvents(
          ctx,
          ctx.refs.cloudfrontLogGroup,
          ctx.windows.fault,
        );
        if (partial) return { ok: false, detail: `log signal unavailable: ${error}` };
        const inRegion = events.filter((e) => e.message?.includes(ctx.refs.faultRegion));
        const elsewhere = events.filter((e) => !e.message?.includes(ctx.refs.faultRegion));
        if (inRegion.length < 6) {
          return {
            ok: false,
            detail: `only ${inRegion.length} error lines in ${ctx.refs.faultRegion}, expected >= 6`,
          };
        }
        if (inRegion.length <= elsewhere.length) {
          return {
            ok: false,
            detail: `${ctx.refs.faultRegion} error lines (${inRegion.length}) are not dominant over elsewhere (${elsewhere.length})`,
          };
        }
        return { ok: true };
      },
    },
    {
      description: 'fault window: the 14:32 deploy change is present (the root cause)',
      async assert(ctx) {
        const { partial, error, events } = await logEvents(
          ctx,
          ctx.refs.deployLogGroup,
          ctx.windows.fault,
        );
        if (partial) return { ok: false, detail: `deploy signal unavailable: ${error}` };
        if (!events.some((e) => e.message?.includes('14:32 deploy'))) {
          return {
            ok: false,
            detail: `no '14:32 deploy' change line found in ${ctx.refs.deployLogGroup}`,
          };
        }
        return { ok: true };
      },
    },

    // (c) — recovery returns signals to baseline.
    {
      description: 'recovery window: 5xx, origin p99 and health return to baseline',
      async assert(ctx) {
        const problems: string[] = [];

        const five = await metricStats(
          ctx,
          ctx.refs.cloudfrontNamespace,
          ctx.refs.fivexxMetric,
          ctx.refs.cloudfrontDimensions,
          ctx.windows.recovery,
        );
        if (five.partial) problems.push(`5xx signal unavailable: ${five.error}`);
        else if (five.points.length === 0) problems.push('no 5xx datapoints in the recovery window');
        else {
          const peak = Math.max(...five.points.map((p) => p.Average ?? 0));
          if (peak >= 1) {
            problems.push(`recovery 5xx peak ${peak.toFixed(2)}% not back to baseline (<1%)`);
          }
        }

        const p99 = await metricStats(
          ctx,
          ctx.refs.cloudfrontNamespace,
          ctx.refs.originP99Metric,
          ctx.refs.cloudfrontDimensions,
          ctx.windows.recovery,
        );
        if (p99.partial) problems.push(`origin p99 signal unavailable: ${p99.error}`);
        else if (p99.points.length === 0) problems.push('no origin p99 datapoints in the recovery window');
        else {
          const peak = Math.max(...p99.points.map((p) => p.Average ?? 0));
          if (peak >= 80) {
            problems.push(`recovery origin p99 peak ${peak.toFixed(0)}ms not back to baseline (<80ms)`);
          }
        }

        const health = await metricStats(
          ctx,
          ctx.refs.albNamespace,
          ctx.refs.healthyHostMetric,
          ctx.refs.albDimensions,
          ctx.windows.recovery,
        );
        if (health.partial) problems.push(`healthy-host signal unavailable: ${health.error}`);
        else if (health.points.length === 0) problems.push('no HealthyHostCount datapoints in the recovery window');
        else {
          const maxHealthy = Math.max(...health.points.map((p) => p.Maximum ?? -1));
          if (maxHealthy !== 6) {
            problems.push(`recovery HealthyHostCount max ${maxHealthy}, expected 6`);
          }
        }

        if (problems.length > 0) return { ok: false, detail: problems.join('; ') };
        return { ok: true };
      },
    },
  ];
}
