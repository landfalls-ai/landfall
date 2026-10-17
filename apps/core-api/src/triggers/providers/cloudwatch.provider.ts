// providers/cloudwatch.provider.ts — the CloudWatch alarm (SNS) `TriggerProvider`
// (pluggable-core US4). `isCloudWatchAlarm`/`normalizeCloudWatch` are moved
// verbatim out of `../normalize.ts`; the severity arm is the `cloudwatch`
// DEFAULT branch of `../resolve.ts`'s `resolveSeverity` — the arm every other
// source used to fall through to when it lacked its own (the false-provenance
// bug that file's comments record catching seven separate times, and that a
// per-provider `severity()` makes structurally impossible).

import { normalizeTriggerTags, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, contentHash, resolveEntityFromHints, str } from './shared';

/** A CloudWatch alarm (SNS) is recognized by its `AlarmName`/`NewStateValue`. */
export function isCloudWatchAlarm(body: Record<string, unknown>): boolean {
  return (
    typeof body['AlarmName'] === 'string' ||
    typeof body['NewStateValue'] === 'string'
  );
}

export function normalizeCloudWatch(body: Record<string, unknown>): NormalizedTrigger {
  const trigger = asRecord(body['Trigger']);
  const alarmName = str(body, 'AlarmName') ?? 'CloudWatch alarm';
  const state = str(body, 'NewStateValue');
  const reason = str(body, 'NewStateReason') ?? '';
  const metric = str(trigger, 'MetricName');

  const entityHints: string[] = [];
  const namespace = str(trigger, 'Namespace');
  if (namespace) {
    entityHints.push(`namespace:${namespace}`);
  }
  // Trigger.Dimensions: [{ name, value }] → `name:value` hints.
  const dimensions = Array.isArray(trigger['Dimensions'])
    ? (trigger['Dimensions'] as unknown[])
    : [];
  for (const dim of dimensions) {
    const d = asRecord(dim);
    const name = str(d, 'name') ?? str(d, 'Name');
    const value = str(d, 'value') ?? str(d, 'Value');
    if (name && value) {
      entityHints.push(`${name}:${value}`);
    }
  }

  // specs/20261017-oncall-routing-autopage (review 4): the dimensions as routing tags.
  const routingTags = normalizeTriggerTags(
    dimensions.map((dim) => {
      const d = asRecord(dim);
      return [str(d, 'name') ?? str(d, 'Name'), str(d, 'value') ?? str(d, 'Value')] as const;
    }),
  );

  const thresholdRaw = trigger['Threshold'];
  const threshold =
    typeof thresholdRaw === 'number' ? thresholdRaw : undefined;

  // 20260904-090804 (alert dedup and recovery): the alarm's identity and this
  // state change's identity, read from the alarm JSON the forwarder already
  // sends unchanged (docs: CloudwatchAlerts.tsx). The ARN is the identity;
  // account + region + name is the fallback for a hand-built payload.
  const alarmArn = str(body, 'AlarmArn');
  const account = str(body, 'AWSAccountId');
  const region = str(body, 'Region');
  const stateChangeTime = str(body, 'StateChangeTime');
  const id = alarmArn
    ? `cloudwatch:${alarmArn}`
    : `cloudwatch:${account ?? 'unknown-account'}:${region ?? 'unknown-region'}:${alarmName}`;
  const providerDelivery = stateChangeTime && state ? `${stateChangeTime}|${state}` : undefined;
  const deliveryId = providerDelivery ?? contentHash(body);
  const kind: NormalizedTrigger['kind'] =
    state === 'OK' ? 'recovery' : state === 'INSUFFICIENT_DATA' ? 'no-data' : 'trigger';

  return {
    source: 'cloudwatch',
    title: alarmName,
    occurredAt: stateChangeTime ?? new Date().toISOString(),
    entityHints,
    severityHints: {
      state,
      metric,
      ...(threshold !== undefined ? { threshold } : {}),
    },
    rawSummary: reason || `${alarmName} → ${state ?? 'ALARM'}`,
    rawPayload: body,
    externalRef: { system: 'cloudwatch', id, deliveryId },
    deliveryIdSource: providerDelivery ? 'provider' : 'derived',
    kind,
    ...(routingTags ? { tags: routingTags } : {}),
  };
}

/** Whether a metric name indicates a 5xx / error-rate signal. */
function is5xxMetric(metric: string | undefined): boolean {
  if (!metric) {
    return false;
  }
  const m = metric.toLowerCase();
  return m.includes('5xx') || m.includes('error');
}

/**
 * The CloudWatch severity rule — and, historically, the default every source
 * without its own arm fell into. 20260904-090804: an OK transition is
 * recorded on the open room (or ignored) and no longer opens an incident, so
 * the `OK` branch is reached only when severity is resolved for something
 * other than an open (kept for the rare hand-built payload and for old
 * timelines that were opened this way).
 */
export function cloudwatchSeverity(trigger: NormalizedTrigger): Severity {
  const { state, metric, threshold } = trigger.severityHints;
  if (state === 'OK') {
    return { severity: 'sev4', basis: 'cloudwatch state=OK (recovered)' };
  }
  if (is5xxMetric(metric)) {
    const basis =
      threshold !== undefined
        ? `cloudwatch state=ALARM metric=${metric} threshold=${threshold}`
        : `cloudwatch state=ALARM metric=${metric}`;
    return { severity: 'sev2', basis };
  }
  return {
    severity: 'sev3',
    basis: `cloudwatch state=${state ?? 'ALARM'}`,
  };
}

export const cloudwatchProvider: TriggerProvider = {
  id: 'cloudwatch',
  // The shared `POST /triggers` surface: the per-tenant ingest token.
  auth: { mode: 'ingest-token', secretRef: 'organization.triggerIngestTokenHash' },
  // The shared surface has always inherited the permissive global parser
  // (12 MB, raised for feature 025's artifact uploads); stated rather than
  // tightened here, since tightening is a provider-facing decision.
  maxBodyBytes: 12 * 1024 * 1024,
  detects: (body) => isCloudWatchAlarm(asRecord(body)),
  normalize: (body) => normalizeCloudWatch(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: cloudwatchSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: false }),
};
