// payments-degraded.ts — a SECOND canonical scenario (feature 022 demo), distinct
// from cloudfront-5xx: the checkout PAYMENTS path degrades into timeouts, not
// origin 5xx. Story: a deploy flips synchronous fraud-checking on; the fraud
// service reads a DynamoDB table provisioned far too low, so reads throttle and
// payments time out. Symptom = payment error-rate + p99 latency + timeout count +
// DynamoDB throttled-reads climbing together. All telemetry is custom CloudWatch
// metrics + logs (community-LocalStack-safe), written by the same simulator.
import type { EntityRef } from '@landfall/signals';
import type { LogLineSpec, MetricDimension, MetricSeriesSpec, PhaseSpec, Scenario } from '../model';

const PAYMENTS_NS = 'Landfall/Payments';
const DDB_NS = 'AWS/DynamoDB';

export interface PaymentsRefs {
  serviceName: string;
  paymentsNamespace: string;
  ddbNamespace: string;
  paymentsDimensions: MetricDimension[];
  ddbDimensions: MetricDimension[];
  errorRateMetric: string;
  latencyP99Metric: string;
  timeoutMetric: string;
  throttledReadsMetric: string;
  paymentsLogGroup: string;
  deployLogGroup: string;
  fraudTable: string;
}

export function paymentsRefs(): PaymentsRefs {
  const serviceName = 'payments';
  const fraudTable = 'fraud-scores';
  return {
    serviceName,
    paymentsNamespace: PAYMENTS_NS,
    ddbNamespace: DDB_NS,
    paymentsDimensions: [{ Name: 'Service', Value: serviceName }],
    ddbDimensions: [{ Name: 'TableName', Value: fraudTable }],
    errorRateMetric: 'PaymentErrorRate',
    latencyP99Metric: 'PaymentLatencyP99',
    timeoutMetric: 'PaymentTimeoutCount',
    throttledReadsMetric: 'ReadThrottleEvents',
    paymentsLogGroup: '/landfall/services/payments',
    deployLogGroup: '/landfall/deployments/payments',
    fraudTable,
  };
}

function pm(refs: PaymentsRefs, metricName: string, unit: string, value: number, jitter: number): MetricSeriesSpec {
  return { namespace: refs.paymentsNamespace, metricName, unit, dimensions: refs.paymentsDimensions, value, jitter };
}

function faultLogs(refs: PaymentsRefs): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  for (let i = 0; i < 5; i += 1) {
    lines.push({ offsetMs: 60_000 * (i + 1), message: 'TIMEOUT calling fraud-service (deadline 2000ms exceeded) — POST /v1/charge', region: 'us-east-1' });
  }
  lines.push({ offsetMs: 90_000, message: `DynamoDB ProvisionedThroughputExceededException on table ${refs.fraudTable} (read capacity exceeded)`, region: 'us-east-1' });
  lines.push({ offsetMs: 210_000, message: `DynamoDB ProvisionedThroughputExceededException on table ${refs.fraudTable} (read capacity exceeded)`, region: 'us-east-1' });
  return lines;
}

/** The payments-degraded scenario: baseline → fault (timeouts + DDB throttling) → recovery. */
export function paymentsDegradedScenario(): Scenario {
  const refs = paymentsRefs();
  const dur = 10 * 60_000;

  const entity: EntityRef = {
    kind: 'service',
    id: 'payments',
    relations: [{ kind: 'unknown', id: `dynamodb:${refs.fraudTable}`, relations: [{ kind: 'service', id: 'fraud-service' }] }],
  };

  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      pm(refs, refs.errorRateMetric, 'Percent', 0.4, 0.1),
      pm(refs, refs.latencyP99Metric, 'Milliseconds', 220, 15),
      pm(refs, refs.timeoutMetric, 'Count', 0, 0.5),
      { namespace: refs.ddbNamespace, metricName: refs.throttledReadsMetric, unit: 'Count', dimensions: refs.ddbDimensions, value: 0, jitter: 0.5 },
    ],
  };

  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      pm(refs, refs.errorRateMetric, 'Percent', 12, 1.2),
      pm(refs, refs.latencyP99Metric, 'Milliseconds', 2100, 120),
      pm(refs, refs.timeoutMetric, 'Count', 34, 4),
      { namespace: refs.ddbNamespace, metricName: refs.throttledReadsMetric, unit: 'Count', dimensions: refs.ddbDimensions, value: 180, jitter: 20 },
    ],
    changes: [
      {
        kind: 'deploy',
        message: '15:07 deploy payments v4.1.0 (enable synchronous fraud check)',
        logGroupName: refs.deployLogGroup,
        logStreamName: 'deploys',
        metricNamespace: refs.paymentsNamespace,
        metricDimensions: [{ Name: 'Service', Value: 'payments' }],
        offsetMs: 0,
      },
    ],
    logs: [{ logGroupName: refs.paymentsLogGroup, logStreamName: 'app', lines: faultLogs(refs) }],
    fireTrigger: {
      payload: {
        AlarmName: 'payments-timeout-high',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: PaymentErrorRate > 5% and PaymentLatencyP99 > 2000ms after 15:07 deploy',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.paymentsNamespace,
          MetricName: refs.errorRateMetric,
          Threshold: 5,
          Dimensions: [{ name: 'Service', value: 'payments' }],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      pm(refs, refs.errorRateMetric, 'Percent', 0.4, 0.1),
      pm(refs, refs.latencyP99Metric, 'Milliseconds', 220, 15),
      pm(refs, refs.timeoutMetric, 'Count', 0, 0.5),
      { namespace: refs.ddbNamespace, metricName: refs.throttledReadsMetric, unit: 'Count', dimensions: refs.ddbDimensions, value: 0, jitter: 0.5 },
    ],
  };

  return { key: 'payments-degraded', entity, phases: [baseline, fault, recovery] };
}
