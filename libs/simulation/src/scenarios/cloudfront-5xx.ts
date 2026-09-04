// The canonical `cloudfront-5xx` scenario (feature 002, US3, T029).
//
// Reproduces PRODUCT_PLAN §13 / contracts/scenario.md:
//   - baseline: 5xx ≈ 0.2%, cache-hit ≈ 92%, origin p99 ≈ 40ms, ALB 6/6 healthy.
//   - fault (t=0): a "14:32 deploy" change; ALB → 2/6 healthy; origin p99 → ~160ms
//     (~4×); 5xx → ~6%; CloudFront/WAF error logs concentrated in eu-west-1;
//     `fireTrigger` sends a CloudWatch-alarm payload to the real /triggers.
//   - recovery: series + health return to baseline.
//
// Community-LocalStack limits (documented, simulated via CloudWatch):
//   - ALB target health (ELBv2 DescribeTargetHealth) is Pro-gated → represented
//     as a `HealthyHostCount` metric (2 in fault, 6 otherwise; total 6).
//   - the deploy (CloudTrail LookupEvents) is Pro-gated → represented as a deploy
//     log line + a `DeploymentCount` metric annotation.

import type { EntityRef } from '@landfall/signals';
import type {
  LogLineSpec,
  MetricDimension,
  MetricSeriesSpec,
  PhaseSpec,
  Scenario,
} from '../model';

/** Options for parameterising the scenario (distinct ids keep parallel runs isolated). */
export interface CloudFront5xxOptions {
  /** CloudFront distribution id the story is about (default `E123ABC`). */
  distributionId?: string;
  /** Region the fault's errors concentrate in (default `eu-west-1`). */
  faultRegion?: string;
  /** Per-phase duration (default 10 min → one datapoint/minute). */
  phaseDurationMs?: number;
}

/** The concrete metric/log query handles the simulator writes and tests read back. */
export interface CloudFront5xxRefs {
  distributionId: string;
  faultRegion: string;
  /** Feature 20260904-130050: the edge regions that get their own `5xxErrorRate` series. */
  regions: readonly string[];
  /** Per-region 5xx during the fault (percent); everything not listed is at baseline. */
  faultRegionRates: Record<string, number>;
  cloudfrontNamespace: string;
  albNamespace: string;
  deployNamespace: string;
  cloudfrontDimensions: MetricDimension[];
  albDimensions: MetricDimension[];
  fivexxMetric: string;
  cacheHitMetric: string;
  originP99Metric: string;
  healthyHostMetric: string;
  cloudfrontLogGroup: string;
  wafLogGroup: string;
  deployLogGroup: string;
}

const CLOUDFRONT_NAMESPACE = 'AWS/CloudFront';
const ALB_NAMESPACE = 'AWS/ApplicationELB';
const DEPLOY_NAMESPACE = 'Landfall/Deployments';

/** Build the fixed telemetry handles for a distribution id (shared by sim + tests). */
export function cloudfront5xxRefs(opts: CloudFront5xxOptions = {}): CloudFront5xxRefs {
  const distributionId = opts.distributionId ?? 'E123ABC';
  const faultRegion = opts.faultRegion ?? 'eu-west-1';
  const cloudfrontDimensions: MetricDimension[] = [
    { Name: 'DistributionId', Value: distributionId },
    { Name: 'Region', Value: 'Global' },
  ];
  const albDimensions: MetricDimension[] = [
    { Name: 'LoadBalancer', Value: `app/web-edge/${distributionId}` },
    { Name: 'TargetGroup', Value: `targetgroup/web-edge-origin/${distributionId}` },
  ];
  return {
    distributionId,
    faultRegion,
    regions: EDGE_REGIONS,
    faultRegionRates: faultRegionRates(faultRegion),
    cloudfrontNamespace: CLOUDFRONT_NAMESPACE,
    albNamespace: ALB_NAMESPACE,
    deployNamespace: DEPLOY_NAMESPACE,
    cloudfrontDimensions,
    albDimensions,
    fivexxMetric: '5xxErrorRate',
    cacheHitMetric: 'CacheHitRate',
    originP99Metric: 'OriginLatencyP99',
    healthyHostMetric: 'HealthyHostCount',
    cloudfrontLogGroup: `/landfall/cloudfront/${distributionId}`,
    wafLogGroup: `/landfall/waf/${distributionId}`,
    deployLogGroup: `/landfall/deployments/web-edge`,
  };
}

/**
 * Feature 20260904-130050: the edge regions the scenario reports 5xx for, one
 * `5xxErrorRate` series each (dimensions DistributionId + Region=<region>), so the
 * canvas can show a per-region chart and the geo map. The `Region: Global` series
 * stays untouched — the alarm, the demo keys and the eval all key on it.
 */
export const EDGE_REGIONS = ['eu-west-1', 'eu-central-1', 'us-east-1', 'us-west-2', 'ap-southeast-1'] as const;
const REGION_BASELINE = 0.2;

/** The fault's per-region 5xx: concentrated in the fault region, elevated next door. */
export function faultRegionRates(faultRegion: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of EDGE_REGIONS) out[r] = r === 'us-east-1' ? 0.4 : 0.3;
  out[faultRegion] = 12.4;
  if (faultRegion === 'eu-west-1') out['eu-central-1'] = 3.2;
  return out;
}

function regional(refs: CloudFront5xxRefs, phase: 'baseline' | 'fault' | 'recovery'): MetricSeriesSpec[] {
  return refs.regions.map((region) => {
    const value = phase === 'fault' ? refs.faultRegionRates[region] ?? REGION_BASELINE : phase === 'recovery' ? 0.3 : REGION_BASELINE;
    return {
      namespace: refs.cloudfrontNamespace,
      metricName: refs.fivexxMetric,
      unit: 'Percent',
      dimensions: [
        { Name: 'DistributionId', Value: refs.distributionId },
        { Name: 'Region', Value: region },
      ],
      value,
      jitter: Math.max(0.02, value * 0.06),
    };
  });
}

/** CloudFront metric series builder bound to the shared dimensions. */
function cf(
  refs: CloudFront5xxRefs,
  metricName: string,
  unit: string,
  value: number,
  jitter: number,
): MetricSeriesSpec {
  return {
    namespace: refs.cloudfrontNamespace,
    metricName,
    unit,
    dimensions: refs.cloudfrontDimensions,
    value,
    jitter,
  };
}

/** Build the fault-window error log lines: dominated by the fault region. */
function faultErrorLines(faultRegion: string): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  // Six 5xx origin errors concentrated in the fault region.
  for (let i = 0; i < 6; i += 1) {
    lines.push({
      offsetMs: 60_000 * (i + 1),
      message: `CloudFront origin 502 Bad Gateway path=/api/checkout edge=${faultRegion}`,
      region: faultRegion,
    });
  }
  // A couple of background errors elsewhere (fault region stays dominant).
  lines.push({
    offsetMs: 120_000,
    message: 'CloudFront origin 500 Internal Server Error path=/api/cart',
    region: 'us-east-1',
  });
  lines.push({
    offsetMs: 240_000,
    message: 'CloudFront origin 503 Service Unavailable path=/api/cart',
    region: 'us-east-1',
  });
  return lines;
}

/**
 * The canonical CloudFront 5xx / origin-rollback scenario. Pass distinct
 * `distributionId`s to run isolated copies in parallel (e.g. the determinism
 * test's two runs) without their telemetry colliding in one LocalStack.
 */
export function cloudfront5xxScenario(opts: CloudFront5xxOptions = {}): Scenario {
  const refs = cloudfront5xxRefs(opts);
  const dur = opts.phaseDurationMs ?? 10 * 60_000;

  const entity: EntityRef = {
    kind: 'cloudfront_distribution',
    id: refs.distributionId,
    relations: [
      {
        kind: 'alb_target_group',
        id: `targetgroup/web-edge-origin/${refs.distributionId}`,
        relations: [{ kind: 'service', id: 'web-edge' }],
      },
    ],
  };

  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      cf(refs, refs.fivexxMetric, 'Percent', 0.2, 0.05),
      cf(refs, refs.cacheHitMetric, 'Percent', 92, 1),
      cf(refs, refs.originP99Metric, 'Milliseconds', 40, 3),
      ...regional(refs, 'baseline'),
    ],
    targetHealth: {
      namespace: refs.albNamespace,
      dimensions: refs.albDimensions,
      healthy: 6,
      total: 6,
    },
  };

  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      cf(refs, refs.fivexxMetric, 'Percent', 6, 0.4),
      cf(refs, refs.cacheHitMetric, 'Percent', 78, 2),
      cf(refs, refs.originP99Metric, 'Milliseconds', 160, 8),
      ...regional(refs, 'fault'),
    ],
    targetHealth: {
      namespace: refs.albNamespace,
      dimensions: refs.albDimensions,
      healthy: 2,
      total: 6,
    },
    changes: [
      {
        kind: 'deploy',
        // §13's "14:32 deploy" — the timestamp is clock-derived; the 14:32 label
        // lives in the human-readable line so it survives any clock base.
        message: '14:32 deploy web-edge v2.3.1 (origin rollback candidate)',
        logGroupName: refs.deployLogGroup,
        logStreamName: 'deploys',
        metricNamespace: refs.deployNamespace,
        metricDimensions: [{ Name: 'Service', Value: 'web-edge' }],
        offsetMs: 0,
      },
    ],
    logs: [
      {
        logGroupName: refs.cloudfrontLogGroup,
        logStreamName: 'edge-errors',
        lines: faultErrorLines(refs.faultRegion),
      },
    ],
    fireTrigger: {
      payload: {
        AlarmName: 'cloudfront-5xx-high',
        NewStateValue: 'ALARM',
        NewStateReason:
          'Threshold Crossed: 5xxErrorRate > 5% (observed ~6% after 14:32 deploy)',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.cloudfrontNamespace,
          MetricName: refs.fivexxMetric,
          Threshold: 5,
          Dimensions: [
            { name: 'DistributionId', value: refs.distributionId },
            { name: 'Region', value: 'Global' },
          ],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      cf(refs, refs.fivexxMetric, 'Percent', 0.2, 0.05),
      cf(refs, refs.cacheHitMetric, 'Percent', 92, 1),
      cf(refs, refs.originP99Metric, 'Milliseconds', 40, 3),
      ...regional(refs, 'recovery'),
    ],
    targetHealth: {
      namespace: refs.albNamespace,
      dimensions: refs.albDimensions,
      healthy: 6,
      total: 6,
    },
  };

  return {
    key: 'cloudfront-5xx',
    entity,
    phases: [baseline, fault, recovery],
    rootCause: 'the 14:32 web-edge deploy left the origin ALB target group with 2/6 healthy hosts, so CloudFront returned 5xx concentrated in eu-west-1',
    // Feature 20260904-130050: the canvas is expected to show the trend (chart), the
    // load balancer's health as a number (stat) and WHERE the errors are (geo).
    expectedWidgetKinds: ['chart', 'stat', 'geo'],
  };
}
