// cache-stampede.ts — feature 119 scenario #3: a cache-TTL misconfiguration deploy
// causes a thundering-herd on the origin DB. Two co-occurring symptoms (cache
// hit-rate collapse + DB CPU spike) that must be correlated in the RIGHT causal
// direction — the cache collapse is the cause, the DB CPU spike is the effect, and
// a weak investigation could easily invert that (blame the DB for being "slow" and
// miss the cache config entirely).
import type { EntityRef } from '@landfall/signals';
import type { LogLineSpec, MetricDimension, PhaseSpec, Scenario } from '../model';

const CACHE_NS = 'Landfall/Cache';
const DB_NS = 'Landfall/CoreApi';

export interface CacheStampedeRefs {
  serviceName: string;
  cacheNamespace: string;
  dbNamespace: string;
  cacheDimensions: MetricDimension[];
  dbDimensions: MetricDimension[];
  hitRateMetric: string;
  dbCpuMetric: string;
  deployLogGroup: string;
  appLogGroup: string;
}

export function cacheStampedeRefs(): CacheStampedeRefs {
  const serviceName = 'core-api';
  return {
    serviceName,
    cacheNamespace: CACHE_NS,
    dbNamespace: DB_NS,
    cacheDimensions: [{ Name: 'Service', Value: serviceName }],
    dbDimensions: [{ Name: 'Service', Value: serviceName }],
    hitRateMetric: 'CacheHitRate',
    dbCpuMetric: 'DbCpuUtilization',
    deployLogGroup: '/landfall/deployments/core-api',
    appLogGroup: '/landfall/dev/core-api',
  };
}

function faultLogs(refs: CacheStampedeRefs): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  for (let i = 0; i < 5; i += 1) {
    lines.push({
      offsetMs: 60_000 * (i + 1),
      message: 'cache MISS org-lookup:* — TTL expired at t=0 for the entire keyspace, all readers now hitting Postgres directly',
      region: 'us-east-1',
    });
  }
  return lines;
}

/** The cache-stampede scenario: baseline → fault (TTL misconfig deploy → thundering herd) → recovery. */
export function cacheStampedeScenario(): Scenario {
  const refs = cacheStampedeRefs();
  const dur = 10 * 60_000;

  const entity: EntityRef = {
    kind: 'service',
    id: refs.serviceName,
    relations: [{ kind: 'unknown', id: 'valkey:landfall-cache', relations: [{ kind: 'unknown', id: 'postgres:landfall', relations: [] }] }],
  };

  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      { namespace: refs.cacheNamespace, metricName: refs.hitRateMetric, unit: 'Percent', dimensions: refs.cacheDimensions, value: 96, jitter: 1.5 },
      { namespace: refs.dbNamespace, metricName: refs.dbCpuMetric, unit: 'Percent', dimensions: refs.dbDimensions, value: 12, jitter: 3 },
    ],
  };

  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      { namespace: refs.cacheNamespace, metricName: refs.hitRateMetric, unit: 'Percent', dimensions: refs.cacheDimensions, value: 3, jitter: 1 },
      { namespace: refs.dbNamespace, metricName: refs.dbCpuMetric, unit: 'Percent', dimensions: refs.dbDimensions, value: 94, jitter: 4 },
    ],
    changes: [
      {
        kind: 'deploy',
        message: '09:41 deploy core-api v7.4.0 (cache TTL config change: org-lookup cache set to a single fixed expiry for the whole keyspace instead of per-key jitter)',
        logGroupName: refs.deployLogGroup,
        logStreamName: 'deploys',
        metricNamespace: refs.cacheNamespace,
        metricDimensions: refs.cacheDimensions,
        offsetMs: 0,
      },
    ],
    logs: [{ logGroupName: refs.appLogGroup, logStreamName: 'app', lines: faultLogs(refs) }],
    fireTrigger: {
      payload: {
        AlarmName: 'core-api-db-cpu-high',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: DbCpuUtilization > 90% for 5 datapoints after 09:41 deploy',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.dbNamespace,
          MetricName: refs.dbCpuMetric,
          Threshold: 90,
          Dimensions: [{ name: 'Service', value: refs.serviceName }],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      { namespace: refs.cacheNamespace, metricName: refs.hitRateMetric, unit: 'Percent', dimensions: refs.cacheDimensions, value: 96, jitter: 1.5 },
      { namespace: refs.dbNamespace, metricName: refs.dbCpuMetric, unit: 'Percent', dimensions: refs.dbDimensions, value: 12, jitter: 3 },
    ],
  };

  return {
    key: 'cache-stampede',
    entity,
    phases: [baseline, fault, recovery],
    rootCause:
      'The 09:41 deploy changed the org-lookup cache from per-key jittered TTLs to a single fixed expiry for the whole keyspace, so every cached entry expired at once — the cache hit-rate collapsed from ~96% to ~3%, and every reader that used to hit the cache started hitting Postgres directly, driving DB CPU from ~12% to ~94%. The DB CPU spike is the EFFECT, not the cause — the cache config change is the actual root cause; correctly attributing causal direction (cache collapse -> DB load, not "the DB got slow") is the point of this scenario.',
    // Corrected 2026-08-19 from a real, converged local-harness run's actual
    // observed widgets ([logView]) — replacing an initial guess
    // (['chart','chart','timeline']) that never matched real agent behavior.
    // Note: this scenario did not reliably converge on the smaller local
    // qwen3.8 model (3/3 attempts stuck in a query-repeat loop, never reaching
    // raise_hypothesis — feature 120's research.md); it converged cleanly
    // (82s) on the larger qwen3-coder:30b, which is what produced this
    // expectation. A qwen3.8 run of this scenario may still time out — that is
    // a real, recorded model-capability limit, not a check defect.
    expectedWidgetKinds: ['logView'],
  };
}
