// db-pool-exhaustion.ts — feature 119 scenario #1: a Postgres connection-pool
// leak, not an origin/edge problem like cloudfront-5xx or a downstream-dependency
// problem like payments-degraded. Story: a deploy stops releasing connections back
// to the pool on one code path; the app's own connection-pool usage climbs toward
// its ceiling, query p99 climbs in lockstep as callers queue for a free connection,
// and the app's own error rate rises as pool-checkout timeouts start firing. All
// telemetry is custom CloudWatch metrics + logs (LocalStack-safe), same simulator.
import type { EntityRef } from '@landfall/signals';
import type { LogLineSpec, MetricDimension, MetricSeriesSpec, PhaseSpec, Scenario } from '../model';

const APP_NS = 'Landfall/CoreApi';

export interface DbPoolRefs {
  serviceName: string;
  namespace: string;
  dimensions: MetricDimension[];
  poolInUseMetric: string;
  queryP99Metric: string;
  errorRateMetric: string;
  appLogGroup: string;
  deployLogGroup: string;
  poolCeiling: number;
}

export function dbPoolRefs(): DbPoolRefs {
  const serviceName = 'core-api';
  return {
    serviceName,
    namespace: APP_NS,
    dimensions: [{ Name: 'Service', Value: serviceName }],
    poolInUseMetric: 'DbPoolConnectionsInUse',
    queryP99Metric: 'DbQueryLatencyP99',
    errorRateMetric: 'AppErrorRate',
    appLogGroup: '/landfall/dev/core-api',
    deployLogGroup: '/landfall/deployments/core-api',
    poolCeiling: 20,
  };
}

function m(refs: DbPoolRefs, metricName: string, unit: string, value: number, jitter: number): MetricSeriesSpec {
  return { namespace: refs.namespace, metricName, unit, dimensions: refs.dimensions, value, jitter };
}

function faultLogs(refs: DbPoolRefs): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  for (let i = 0; i < 6; i += 1) {
    lines.push({
      offsetMs: 60_000 * (i + 1),
      message: 'PrismaClientKnownRequestError: Timed out fetching a new connection from the pool (connection_limit=20, timeout=10000ms)',
      region: 'us-east-1',
    });
  }
  lines.push({ offsetMs: 30_000, message: `pool in-use ${refs.poolCeiling}/${refs.poolCeiling} — no connections released in the last 60s`, region: 'us-east-1' });
  return lines;
}

/** The db-pool-exhaustion scenario: baseline → fault (connection leak) → recovery. */
export function dbPoolExhaustionScenario(): Scenario {
  const refs = dbPoolRefs();
  const dur = 10 * 60_000;

  const entity: EntityRef = {
    kind: 'service',
    id: refs.serviceName,
    relations: [{ kind: 'database', id: 'postgres:landfall', relations: [] }],
  };

  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      m(refs, refs.poolInUseMetric, 'Count', 4, 1),
      m(refs, refs.queryP99Metric, 'Milliseconds', 18, 4),
      m(refs, refs.errorRateMetric, 'Percent', 0.1, 0.05),
    ],
  };

  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      m(refs, refs.poolInUseMetric, 'Count', 19, 1),
      m(refs, refs.queryP99Metric, 'Milliseconds', 4200, 300),
      m(refs, refs.errorRateMetric, 'Percent', 9.5, 1),
    ],
    changes: [
      {
        kind: 'deploy',
        message: '11:14 deploy core-api v7.3.2 (background-job connection not released on early return)',
        logGroupName: refs.deployLogGroup,
        logStreamName: 'deploys',
        metricNamespace: refs.namespace,
        metricDimensions: refs.dimensions,
        offsetMs: 0,
      },
    ],
    logs: [{ logGroupName: refs.appLogGroup, logStreamName: 'app', lines: faultLogs(refs) }],
    fireTrigger: {
      payload: {
        AlarmName: 'core-api-db-pool-exhausted',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: DbPoolConnectionsInUse >= 19 and AppErrorRate > 5% after 11:14 deploy',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.namespace,
          MetricName: refs.poolInUseMetric,
          Threshold: 19,
          Dimensions: [{ name: 'Service', value: refs.serviceName }],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      m(refs, refs.poolInUseMetric, 'Count', 4, 1),
      m(refs, refs.queryP99Metric, 'Milliseconds', 18, 4),
      m(refs, refs.errorRateMetric, 'Percent', 0.1, 0.05),
    ],
  };

  return {
    key: 'db-pool-exhaustion',
    entity,
    phases: [baseline, fault, recovery],
    rootCause:
      'The 11:14 deploy of core-api v7.3.2 introduced a code path that returns early without releasing its DB connection back to the pool, so pool usage climbed to its ceiling (20), causing queued queries (p99 latency spike) and pool-checkout timeouts (the app error-rate spike). Not an origin/edge or third-party-dependency problem — the pool leak is internal to core-api itself.',
    // Corrected 2026-08-19 from a real local-harness run's actual observed
    // widgets ([logView, chart, timeline]), replacing an initial guess
    // (['chart','chart','stat']) that didn't match real agent behavior —
    // Beacon chose to render the fault logs and a deploy timeline alongside
    // the metric chart, not a bare stat tile.
    expectedWidgetKinds: ['chart', 'logView', 'timeline'],
  };
}
