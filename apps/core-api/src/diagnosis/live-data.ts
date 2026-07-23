// live-data.ts — the OPTIONAL live data port for the Diagnosis Agent (022).
// When DIAGNOSIS_DATA_SOURCE=live, the agent's reads route through the
// credential-proxied @landfall/signals registry (CloudWatch plugin → LocalStack
// in dev/CTF) instead of the recorded scenario fixture. The agent's scope
// vocabulary stays the canonical cloudfront-5xx resource keys; THIS map — not
// the model — decides the concrete provider operation + params, so a live run
// cannot be steered to arbitrary queries. Read-only by construction (the
// signals plugins expose no writes).
import type { TenantContext } from '@landfall/signals';
import type { SignalsService } from '../signals/signals.service';

/** Matches the canonical cloudfront-5xx scenario handles (libs/simulation). */
const DIST = 'E123ABC';
const CF_DIMS = [
  { Name: 'DistributionId', Value: DIST },
  { Name: 'Region', Value: 'Global' },
];
const ALB_DIMS = [
  { Name: 'LoadBalancer', Value: `app/web-edge/${DIST}` },
  { Name: 'TargetGroup', Value: `targetgroup/web-edge-origin/${DIST}` },
];

/** How far back a live read looks (covers the seeded baseline + fault windows). */
const LOOKBACK_MS = 3 * 60 * 60 * 1000;

interface LiveRead {
  operation: string;
  params: () => Record<string, unknown>;
}

function metric(namespace: string, metricName: string, dims: Array<{ Name: string; Value: string }>): LiveRead {
  return {
    operation: 'getMetricStatistics',
    params: () => ({
      Namespace: namespace,
      MetricName: metricName,
      Dimensions: dims,
      StartTime: new Date(Date.now() - LOOKBACK_MS),
      EndTime: new Date(),
      Period: 60,
      Statistics: ['Average'],
    }),
  };
}

function logs(logGroupName: string): LiveRead {
  return {
    operation: 'filterLogEvents',
    params: () => ({ logGroupName, startTime: Date.now() - LOOKBACK_MS, limit: 50 }),
  };
}

/** scope-resource key → the one concrete, read-only provider call it stands for. */
const LIVE_RESOURCES: Record<string, LiveRead> = {
  'cloudfront/5xxErrorRate': metric('AWS/CloudFront', '5xxErrorRate', CF_DIMS),
  'cloudfront/CacheHitRate': metric('AWS/CloudFront', 'CacheHitRate', CF_DIMS),
  'origin/p99': metric('AWS/CloudFront', 'OriginLatencyP99', CF_DIMS),
  'alb/HealthyHostCount': metric('AWS/ApplicationELB', 'HealthyHostCount', ALB_DIMS),
  'cloudfront/errorlogs': logs(`/landfall/cloudfront/${DIST}`),
  'deploy/changes': logs('/landfall/deployments/web-edge'),
};

/** The live ports.data/ports.discover pair bound to one tenant + incident. */
export function buildLiveDataPorts(signals: SignalsService, tenant: TenantContext, incidentId: string) {
  return {
    query: async (_ctx: unknown, i: { resource: string }): Promise<unknown> => {
      const read = LIVE_RESOURCES[i.resource];
      if (!read) return { error: `no such resource: ${i.resource}` };
      return signals.invoke('cloudwatch', read.operation, read.params(), tenant, incidentId);
    },
    discover: async (
      _ctx: unknown,
      i: { source: string; operation: string; params?: Record<string, unknown> },
    ): Promise<unknown> => {
      return signals.invoke(i.source, i.operation, i.params ?? {}, tenant, incidentId);
    },
  };
}
