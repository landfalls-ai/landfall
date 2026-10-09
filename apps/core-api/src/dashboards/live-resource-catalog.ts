// live-resource-catalog.ts — feature 022. Maps the abstract scope-resource keys
// an agent's widget names (cloudfront-5xx + payments scenarios) to the concrete,
// read-only CloudWatch calls a LIVE source (LocalStack) answers, over a trailing
// window. This is what lets the Diagnosis Agent's on-the-fly widgets actually
// resolve live data instead of no-data. Mirrors the diagnosis live-data port so
// the agent's reads and the widgets it builds see the same telemetry.
import type { EntityRef } from '@landfall/contracts';
import type { ResourceResolver } from '@landfall/dashboard-engine';
import { stepSecondsFor } from '@landfall/signals';

const DIST = 'E123ABC';
const CF_DIMS = [
  { Name: 'DistributionId', Value: DIST },
  { Name: 'Region', Value: 'Global' },
];
const ALB_DIMS = [
  { Name: 'LoadBalancer', Value: `app/web-edge/${DIST}` },
  { Name: 'TargetGroup', Value: `targetgroup/web-edge-origin/${DIST}` },
];
const PAY_DIMS = [{ Name: 'Service', Value: 'payments' }];
const DDB_DIMS = [{ Name: 'TableName', Value: 'fraud-scores' }];

/** Default trailing window when a render carries none (pre-v3 callers). */
const LOOKBACK_MS = 3 * 60 * 60 * 1000;

/** The demo scenario's edge regions (libs/simulation cloudfront-5xx emits one series each). */
export const DEMO_REGIONS = ['eu-west-1', 'eu-central-1', 'us-east-1', 'us-west-2', 'ap-southeast-1'] as const;

interface MetricRef { namespace: string; metricName: string; dimensions: Array<{ Name: string; Value: string }> }
interface LogRef { logGroupName: string }

/** scope-resource key → CloudWatch metric handle (cloudfront-5xx + payments). */
const METRICS: Record<string, MetricRef> = {
  'cloudfront/5xxErrorRate': { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', dimensions: CF_DIMS },
  'cloudfront/CacheHitRate': { namespace: 'AWS/CloudFront', metricName: 'CacheHitRate', dimensions: CF_DIMS },
  'origin/p99': { namespace: 'AWS/CloudFront', metricName: 'OriginLatencyP99', dimensions: CF_DIMS },
  'alb/HealthyHostCount': { namespace: 'AWS/ApplicationELB', metricName: 'HealthyHostCount', dimensions: ALB_DIMS },
  'payments/PaymentErrorRate': { namespace: 'Landfall/Payments', metricName: 'PaymentErrorRate', dimensions: PAY_DIMS },
  'payments/PaymentLatencyP99': { namespace: 'Landfall/Payments', metricName: 'PaymentLatencyP99', dimensions: PAY_DIMS },
  'payments/PaymentTimeoutCount': { namespace: 'Landfall/Payments', metricName: 'PaymentTimeoutCount', dimensions: PAY_DIMS },
  'dynamodb/ReadThrottleEvents': { namespace: 'AWS/DynamoDB', metricName: 'ReadThrottleEvents', dimensions: DDB_DIMS },
};

/** scope-resource key → CloudWatch Logs group. */
const LOGS: Record<string, LogRef> = {
  'cloudfront/errorlogs': { logGroupName: `/landfall/cloudfront/${DIST}` },
  'deploy/changes': { logGroupName: '/landfall/deployments/web-edge' },
  'payments/logs': { logGroupName: '/landfall/services/payments' },
  'payments/deploy': { logGroupName: '/landfall/deployments/payments' },
};

/**
 * 20260921-112107 (resource identity on every widget, research R2 rule 5): the entity a
 * catalogue key is ABOUT, read off the same dimension/log-group tables the resolver uses,
 * so a demo widget groups on the resource page with the live reads of the same thing.
 * A metric key answers by its dimensions (DistributionId → the distribution, TargetGroup →
 * the target group as CloudWatch names it, Service → the service, TableName → the table);
 * a log key answers its log group; the per-region split answers the distribution. Null for
 * a key the catalogue does not know.
 */
export function entityForCatalogKey(key: string): EntityRef | null {
  const metric = METRICS[key];
  if (metric) return entityForDimensions(metric.dimensions);
  if (key === 'cloudfront/5xxErrorRateByRegion') return { kind: 'cloudfront_distribution', id: DIST };
  const log = LOGS[key];
  if (log) return { kind: 'log_group', id: log.logGroupName };
  return null;
}

function entityForDimensions(dims: Array<{ Name: string; Value: string }>): EntityRef | null {
  const value = (name: string) => dims.find((d) => d.Name === name)?.Value;
  const dist = value('DistributionId');
  if (dist) return { kind: 'cloudfront_distribution', id: dist };
  const tg = value('TargetGroup');
  if (tg) return { kind: 'alb_target_group', id: tg };
  const service = value('Service');
  if (service) return { kind: 'service', id: service };
  const table = value('TableName');
  if (table) return { kind: 'table', id: table };
  return null;
}

/**
 * Build the resolver the DashboardsEngine hands to its data proxy. A metric
 * resource → getMetricStatistics over the trailing window; a log resource →
 * filterLogEvents; anything else → null (pass through, unchanged behavior).
 */
export function buildLiveResourceResolver(now: () => number = Date.now): ResourceResolver {
  return (invocation) => {
    const resource = String((invocation.params as { resource?: unknown }).resource ?? '');
    // 20260904-130050: the host's window wins; the trailing default only serves
    // pre-v3 render paths that carry none.
    const fromMs = invocation.window?.fromMs ?? now() - LOOKBACK_MS;
    const toMs = invocation.window?.toMs ?? now();
    // specs/20260921-102919-widget-brush-zoom, research R9: this mapped route bypasses
    // `applyWindow`, so a fixed `Period: 60` gave a zoomed 17-minute window 17 points.
    // Derive the period from the span the way the generic route does, floored at
    // CloudWatch's 60s minimum, so a narrower window gets finer points.
    const period = stepSecondsFor({ fromMs, toMs }, 60);
    const metric = METRICS[resource];
    if (metric) {
      return {
        kind: 'metrics',
        operation: 'getMetricStatistics',
        params: {
          Namespace: metric.namespace,
          MetricName: metric.metricName,
          Dimensions: metric.dimensions,
          StartTime: new Date(fromMs),
          EndTime: new Date(toMs),
          Period: period,
          Statistics: ['Average'],
        },
      };
    }
    // 20260904-130050: the demo scenario's per-region 5xx split, one GetMetricData
    // query per edge region so the chart/map get one labeled series per region.
    if (resource === 'cloudfront/5xxErrorRateByRegion') {
      return {
        kind: 'metrics',
        operation: 'getMetricData',
        params: {
          StartTime: new Date(fromMs),
          EndTime: new Date(toMs),
          MetricDataQueries: DEMO_REGIONS.map((region, i) => ({
            Id: `r${i}`,
            Label: region,
            MetricStat: {
              Metric: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Dimensions: [{ Name: 'DistributionId', Value: DIST }, { Name: 'Region', Value: region }] },
              Period: period,
              Stat: 'Average',
            },
            ReturnData: true,
          })),
        },
      };
    }
    const log = LOGS[resource];
    if (log) {
      return {
        kind: 'logs',
        operation: 'filterLogEvents',
        params: { logGroupName: log.logGroupName, startTime: fromMs, endTime: toMs, limit: 50 },
      };
    }
    return null;
  };
}
