// Monitored-threshold + change-source definitions for the timeline watcher
// (feature 002, US5). These describe WHAT the watcher observes for an entity —
// which provider metric to read, the threshold + direction that constitutes a
// crossing, and which log source surfaces a correlated change. They are pure
// data (no provider clients here); the watcher reads them through the read-only
// `SignalsService` and records provenance back to the query each derived from.

import type { EntityRef } from '@landfall/signals';

/** A CloudWatch dimension pair as passed to `getMetricStatistics`. */
export interface MetricDimension {
  Name: string;
  Value: string;
}

/** One monitored metric + the threshold/direction that defines a crossing. */
export interface MonitoredThreshold {
  /** Human-readable metric label recorded on the event (`payload.metric`). */
  metric: string;
  /**
   * 20260906-204144-data-source-sdk (research R3): the source the read goes to and whose
   * `toSeries` shapes the answer. Absent means `cloudwatch` (every existing row).
   */
  source?: string;
  /** CloudWatch namespace, e.g. `AWS/CloudFront`. */
  namespace: string;
  /** CloudWatch metric name, e.g. `5xxErrorRate`. */
  metricName: string;
  /** Dimensions that scope the metric to the entity. */
  dimensions: MetricDimension[];
  /** The threshold value the metric is compared against. */
  threshold: number;
  /** `above` → crossed when the peak exceeds; `below` → when the trough drops under. */
  direction: 'above' | 'below';
}

/** A log source the watcher scans to surface a correlated change (e.g. a deploy). */
export interface MonitoredChangeSource {
  changeType: 'deploy' | 'config' | 'infra';
  /** 20260906-204144-data-source-sdk: the source the read goes to (its `toEntries` shapes the answer); absent means `cloudwatch`. */
  source?: string;
  /** CloudWatch Logs group the change line lands in. */
  logGroupName: string;
  /** Substrings whose presence in a log line marks the change (case-insensitive). */
  matches: string[];
}

const CLOUDFRONT_NAMESPACE = 'AWS/CloudFront';
const ALB_NAMESPACE = 'AWS/ApplicationELB';

/**
 * The monitored threshold set for a CloudFront-distribution incident (the
 * canonical §13 story): CloudFront `5xxErrorRate` > 5%, the `OriginLatencyP99`
 * step (> 120 ms vs the ~40 ms baseline), and origin `HealthyHostCount` dropping
 * below the target-group total (6). Dimensions mirror the scenario's naming
 * convention so the watcher reads the same series the simulator wrote.
 */
export function cloudfrontMonitoredThresholds(
  distributionId: string,
): MonitoredThreshold[] {
  const cloudfrontDimensions: MetricDimension[] = [
    { Name: 'DistributionId', Value: distributionId },
    { Name: 'Region', Value: 'Global' },
  ];
  const albDimensions: MetricDimension[] = [
    { Name: 'LoadBalancer', Value: `app/web-edge/${distributionId}` },
    {
      Name: 'TargetGroup',
      Value: `targetgroup/web-edge-origin/${distributionId}`,
    },
  ];
  return [
    {
      metric: '5xxErrorRate',
      namespace: CLOUDFRONT_NAMESPACE,
      metricName: '5xxErrorRate',
      dimensions: cloudfrontDimensions,
      threshold: 5,
      direction: 'above',
    },
    {
      metric: 'OriginLatencyP99',
      namespace: CLOUDFRONT_NAMESPACE,
      metricName: 'OriginLatencyP99',
      dimensions: cloudfrontDimensions,
      threshold: 120,
      direction: 'above',
    },
    {
      metric: 'HealthyHostCount',
      namespace: ALB_NAMESPACE,
      metricName: 'HealthyHostCount',
      dimensions: albDimensions,
      threshold: 6,
      direction: 'below',
    },
  ];
}

/** The change (deploy) log source the watcher correlates for a CloudFront story. */
export function cloudfrontChangeSources(): MonitoredChangeSource[] {
  return [
    {
      changeType: 'deploy',
      logGroupName: '/landfall/deployments/web-edge',
      matches: ['deploy'],
    },
  ];
}

/**
 * Resolve the monitored thresholds + change sources for an incident's entity.
 * Only the CloudFront-distribution story is wired today; other entity kinds
 * return an empty monitored set (the watcher then records nothing — read-only,
 * no false positives).
 */
export function monitoredForEntity(entity: EntityRef): {
  thresholds: MonitoredThreshold[];
  changeSources: MonitoredChangeSource[];
} {
  if (entity.kind === 'cloudfront_distribution') {
    return {
      thresholds: cloudfrontMonitoredThresholds(entity.id),
      changeSources: cloudfrontChangeSources(),
    };
  }
  return { thresholds: [], changeSources: [] };
}

/** The time window a watcher evaluation reads signals over. */
export interface WatchWindow {
  /** RFC3339 window start (used for metric `StartTime`). */
  from: string;
  /** RFC3339 window end (used for metric `EndTime`). */
  to: string;
  /** Epoch-ms window start (used for log `startTime`). */
  startMs: number;
  /** Epoch-ms window end (used for log `endTime`). */
  endMs: number;
}
