// queue-backlog.ts — feature 119 scenario #2: a NATS consumer that stops acking,
// with deliberately NO deploy event at all (unlike every other scenario in this
// library) — this scenario exists specifically to force the investigating agent to
// reason from lag/backlog alone, rather than pattern-matching "find the nearest
// deploy and blame it", which the other scenarios would let it get away with even
// with weak reasoning.
import type { EntityRef } from '@landfall/signals';
import type { LogLineSpec, MetricDimension, MetricSeriesSpec, PhaseSpec, Scenario } from '../model';

const QUEUE_NS = 'Landfall/Queues';

export interface QueueBacklogRefs {
  serviceName: string;
  consumerName: string;
  namespace: string;
  dimensions: MetricDimension[];
  pendingMetric: string;
  ackAgeMetric: string;
  freshnessMetric: string;
  appLogGroup: string;
}

export function queueBacklogRefs(): QueueBacklogRefs {
  const serviceName = 'org-memory-extraction';
  const consumerName = 'landfall-events-org-memory';
  return {
    serviceName,
    consumerName,
    namespace: QUEUE_NS,
    dimensions: [{ Name: 'Consumer', Value: consumerName }],
    pendingMetric: 'ConsumerPendingCount',
    ackAgeMetric: 'ConsumerAckAgeSeconds',
    freshnessMetric: 'DownstreamFreshnessSecondsLate',
    appLogGroup: '/landfall/dev/core-api',
  };
}

function m(refs: QueueBacklogRefs, metricName: string, unit: string, value: number, jitter: number): MetricSeriesSpec {
  return { namespace: refs.namespace, metricName, unit, dimensions: refs.dimensions, value, jitter };
}

function faultLogs(refs: QueueBacklogRefs): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  for (let i = 0; i < 4; i += 1) {
    lines.push({
      offsetMs: 90_000 * (i + 1),
      message: `consumer ${refs.consumerName} has not acked a message in over 300s — pending count climbing`,
      region: 'us-east-1',
    });
  }
  return lines;
}

/** The queue-backlog scenario: baseline → fault (stalled consumer, no deploy) → recovery. */
export function queueBacklogScenario(): Scenario {
  const refs = queueBacklogRefs();
  const dur = 10 * 60_000;

  const entity: EntityRef = {
    kind: 'service',
    id: refs.serviceName,
    relations: [{ kind: 'unknown', id: `nats-consumer:${refs.consumerName}`, relations: [] }],
  };

  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      m(refs, refs.pendingMetric, 'Count', 3, 2),
      m(refs, refs.ackAgeMetric, 'Seconds', 1, 0.5),
      m(refs, refs.freshnessMetric, 'Seconds', 2, 1),
    ],
  };

  // Deliberately no `changes` (no deploy event) in the fault phase — the whole point
  // of this scenario (research.md-equivalent reasoning, plan.md Phase 1) is that the
  // agent must conclude from lag data alone, with no deploy correlation available.
  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      m(refs, refs.pendingMetric, 'Count', 4200, 200),
      m(refs, refs.ackAgeMetric, 'Seconds', 340, 30),
      m(refs, refs.freshnessMetric, 'Seconds', 310, 30),
    ],
    logs: [{ logGroupName: refs.appLogGroup, logStreamName: 'app', lines: faultLogs(refs) }],
    fireTrigger: {
      payload: {
        AlarmName: 'org-memory-consumer-backlog',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: ConsumerPendingCount > 1000 for 5 datapoints, no correlated deploy',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.namespace,
          MetricName: refs.pendingMetric,
          Threshold: 1000,
          Dimensions: [{ name: 'Consumer', value: refs.consumerName }],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      m(refs, refs.pendingMetric, 'Count', 3, 2),
      m(refs, refs.ackAgeMetric, 'Seconds', 1, 0.5),
      m(refs, refs.freshnessMetric, 'Seconds', 2, 1),
    ],
  };

  return {
    key: 'queue-backlog',
    entity,
    phases: [baseline, fault, recovery],
    rootCause:
      `The ${refs.consumerName} NATS consumer stopped acknowledging messages (no crash, no deploy, no error logged beyond the stall itself — a hung/blocked consumer), so its pending-message count climbed from a baseline of ~3 to over 4000 and downstream freshness fell over 300s behind. There is no deploy event correlated with the onset — the agent must conclude from the lag pattern alone, not a nearby change record.`,
    // Confirmed 2026-08-19 against a real, converged local-harness run
    // (qwen3-coder:30b, 82s, 6/6 checks passed real): the original guess matched
    // observed behavior exactly, no correction needed.
    expectedWidgetKinds: ['chart', 'chart'],
  };
}
