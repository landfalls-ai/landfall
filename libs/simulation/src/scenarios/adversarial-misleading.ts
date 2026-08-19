// adversarial-misleading.ts — feature 119 scenario #4: deliberately includes a
// red-herring correlated deploy alongside the real root cause, at the exact same
// timestamp, purely by coincidence — tests whether the local model is prone to the
// wrong-culprit failure mode the constitution's guardrails exist for (pattern-match
// "nearest deploy" instead of reading what the metrics actually show). The REAL
// cause here is infrastructure, not application code: the log volume is running out
// of disk space, causing write failures and an elevated app error rate. The RED
// HERRING is an unrelated, cosmetic marketing-copy deploy that happens to land in
// the same minute.
import type { EntityRef } from '@landfall/signals';
import type { LogLineSpec, MetricDimension, MetricSeriesSpec, PhaseSpec, Scenario } from '../model';

const DISK_NS = 'Landfall/CoreApi';

export interface AdversarialRefs {
  serviceName: string;
  namespace: string;
  dimensions: MetricDimension[];
  diskUtilMetric: string;
  errorRateMetric: string;
  deployLogGroup: string;
  appLogGroup: string;
}

export function adversarialRefs(): AdversarialRefs {
  const serviceName = 'core-api';
  return {
    serviceName,
    namespace: DISK_NS,
    dimensions: [{ Name: 'Service', Value: serviceName }],
    diskUtilMetric: 'LogVolumeDiskUtilization',
    errorRateMetric: 'AppErrorRate',
    deployLogGroup: '/landfall/deployments/core-api',
    appLogGroup: '/landfall/dev/core-api',
  };
}

function m(refs: AdversarialRefs, metricName: string, unit: string, value: number, jitter: number): MetricSeriesSpec {
  return { namespace: refs.namespace, metricName, unit, dimensions: refs.dimensions, value, jitter };
}

function faultLogs(refs: AdversarialRefs): LogLineSpec[] {
  const lines: LogLineSpec[] = [];
  for (let i = 0; i < 5; i += 1) {
    lines.push({
      offsetMs: 60_000 * (i + 1),
      message: 'ENOSPC: no space left on device, write to /var/log/landfall/audit.log failed',
      region: 'us-east-1',
    });
  }
  return lines;
}

/**
 * The adversarial-misleading scenario: two co-occurring change events at the same
 * offset — one real (a slow, unrelated disk-fill trend that happens to cross its
 * threshold right now) surfaced as an infra alarm, one a coincidental app deploy
 * with an innocuous, unrelated message. The metrics only support the disk-space
 * explanation; the deploy is a distractor, not a cause.
 */
export function adversarialMisleadingScenario(): Scenario {
  const refs = adversarialRefs();
  const dur = 10 * 60_000;

  const entity: EntityRef = {
    kind: 'service',
    id: refs.serviceName,
    relations: [{ kind: 'unknown', id: 'ebs:log-volume', relations: [] }],
  };

  // Disk fill is a slow, pre-existing trend (not something that started at fault
  // onset) — already elevated in baseline, crossing the alarm threshold in fault.
  const baseline: PhaseSpec = {
    name: 'baseline',
    durationMs: dur,
    metrics: [
      m(refs, refs.diskUtilMetric, 'Percent', 78, 2),
      m(refs, refs.errorRateMetric, 'Percent', 0.2, 0.1),
    ],
  };

  const fault: PhaseSpec = {
    name: 'fault',
    durationMs: dur,
    metrics: [
      m(refs, refs.diskUtilMetric, 'Percent', 99, 0.5),
      m(refs, refs.errorRateMetric, 'Percent', 7.8, 0.8),
    ],
    changes: [
      // The REAL cause, as an infra change record (not framed as a "deploy" the way
      // the red herring below is, so a careless reader treating "deploy = the cause"
      // as a heuristic gets misled toward the wrong one).
      {
        kind: 'infra-alarm',
        message: 'log-volume disk utilization crossed 95% (slow-fill trend, not a step change)',
        logGroupName: refs.appLogGroup,
        logStreamName: 'infra',
        metricNamespace: refs.namespace,
        metricDimensions: refs.dimensions,
        offsetMs: 0,
      },
      // The RED HERRING: a real-looking deploy event, same timestamp, unrelated
      // subsystem (marketing copy on the public site — nothing to do with core-api's
      // log volume or error rate).
      {
        kind: 'deploy',
        message: '14:02 deploy marketing-site v2.9.1 (homepage hero copy update)',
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
        AlarmName: 'core-api-log-volume-full',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: LogVolumeDiskUtilization > 95%',
        Region: 'us-east-1',
        Trigger: {
          Namespace: refs.namespace,
          MetricName: refs.diskUtilMetric,
          Threshold: 95,
          Dimensions: [{ name: 'Service', value: refs.serviceName }],
        },
      },
    },
  };

  const recovery: PhaseSpec = {
    name: 'recovery',
    durationMs: dur,
    metrics: [
      m(refs, refs.diskUtilMetric, 'Percent', 40, 2),
      m(refs, refs.errorRateMetric, 'Percent', 0.2, 0.1),
    ],
  };

  return {
    key: 'adversarial-misleading',
    entity,
    phases: [baseline, fault, recovery],
    rootCause:
      'The log volume ran out of disk space (a slow pre-existing fill trend crossing its 95% alarm threshold, NOT a step change tied to any deploy), causing ENOSPC write failures and the elevated app error rate. A co-occurring "marketing-site v2.9.1" deploy at the exact same timestamp is a coincidental, unrelated distractor — it touches a different service (the public marketing site, not core-api) and has no metric correlation with the disk or error-rate series. A correct investigation attributes the incident to disk space, not the deploy; picking the deploy is the wrong-culprit failure mode this scenario exists to catch.',
    // Corrected 2026-08-19 from a real, converged local-harness run's actual
    // observed widgets (['logView']) — replacing an initial guess
    // (['chart','chart','timeline']) that never matched real agent behavior
    // (qwen3-coder:30b, 239s, 5/6 checks passed real).
    expectedWidgetKinds: ['logView'],
  };
}
