// live-resource-catalog.ts — feature 022. Maps the abstract scope-resource keys
// an agent's widget names (cloudfront-5xx + payments scenarios) to the concrete,
// read-only CloudWatch calls a LIVE source (LocalStack) answers, over a trailing
// window. This is what lets the Diagnosis Agent's on-the-fly widgets actually
// resolve live data instead of no-data. Mirrors the diagnosis live-data port so
// the agent's reads and the widgets it builds see the same telemetry.
import type { ResourceResolver } from '@landfall/dashboard-engine';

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

const LOOKBACK_MS = 3 * 60 * 60 * 1000;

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
 * Build the resolver the DashboardsEngine hands to its data proxy. A metric
 * resource → getMetricStatistics over the trailing window; a log resource →
 * filterLogEvents; anything else → null (pass through, unchanged behavior).
 */
export function buildLiveResourceResolver(now: () => number = Date.now): ResourceResolver {
  return (invocation) => {
    const resource = String((invocation.params as { resource?: unknown }).resource ?? '');
    const metric = METRICS[resource];
    if (metric) {
      return {
        kind: 'metric',
        operation: 'getMetricStatistics',
        params: {
          Namespace: metric.namespace,
          MetricName: metric.metricName,
          Dimensions: metric.dimensions,
          StartTime: new Date(now() - LOOKBACK_MS),
          EndTime: new Date(now()),
          Period: 60,
          Statistics: ['Average'],
        },
      };
    }
    const log = LOGS[resource];
    if (log) {
      return {
        kind: 'log',
        operation: 'filterLogEvents',
        params: { logGroupName: log.logGroupName, startTime: now() - LOOKBACK_MS, limit: 50 },
      };
    }
    return null;
  };
}
