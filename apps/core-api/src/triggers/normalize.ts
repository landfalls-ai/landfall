// Trigger normalization (feature 002, T015).
//
// Parses the three accepted trigger shapes — a Datadog webhook, a CloudWatch
// alarm (SNS) payload, and a manual trigger — into a single {@link
// NormalizedTrigger}. Automated payloads that match neither known shape are
// rejected with 422 (no partial incident is created, per trigger-api.yaml).

import { UnprocessableEntityException } from '@nestjs/common';
import type { ManualTrigger } from '@landfall/contracts';
import { normalizePagerDuty, type PdWebhookEvent } from '@landfall/triggers';
import type { NormalizedTrigger } from './triggers.types';

/** Reads a string field from an unknown record, or `undefined`. */
function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

/** Narrows an unknown value to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Normalize an automated ingest payload (Datadog webhook OR CloudWatch alarm).
 * The shape is discriminated structurally; an unrecognized payload throws 422.
 */
export function normalizeAutomated(payload: unknown): NormalizedTrigger {
  const body = asRecord(payload);

  if (isCloudWatchAlarm(body)) {
    return normalizeCloudWatch(body);
  }
  if (isDatadogWebhook(body)) {
    return normalizeDatadog(body);
  }
  throw new UnprocessableEntityException(
    'Unrecognized trigger payload: expected a Datadog webhook or CloudWatch alarm',
  );
}

/**
 * A verified PagerDuty Webhooks v3 event → the gateway's {@link
 * NormalizedTrigger} (story #206, task #238).
 *
 * This is the SECOND hop of the mapping and it is deliberately dumb: everything
 * judgemental (which field means severity, what the entity is called) already
 * happened in the pure `@landfall/triggers` normalizer, which is the one that is
 * fixture-tested. All this does is re-express the canonical trigger in the shape
 * `resolveTrigger`/`TriggersService.ingest` already consume, so a PagerDuty page
 * seeds an incident through the SAME path as every other trigger rather than
 * growing a second way to open a room.
 *
 * Note the `entityHints` form: `service:<name>` is exactly what `resolveEntity`
 * already looks for, so no resolution rule had to learn about PagerDuty.
 */
export function normalizePagerDutyTrigger(event: PdWebhookEvent): NormalizedTrigger {
  const canonical = normalizePagerDuty(event, new Date().toISOString());
  const { data } = event;
  const service = data.serviceSummary ?? data.serviceId;
  return {
    source: 'pagerduty',
    title: canonical.title,
    occurredAt: event.occurredAt || new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: {
      ...(data.priority ? { priority: data.priority } : {}),
      ...(data.urgency ? { state: data.urgency } : {}),
    },
    rawSummary: data.escalationPolicySummary
      ? `${canonical.title} (escalation policy: ${data.escalationPolicySummary})`
      : canonical.title,
    rawPayload: canonical.raw,
  };
}

/** Normalize a manual (session-originated) trigger. */
export function normalizeManual(body: ManualTrigger): NormalizedTrigger {
  return {
    source: 'manual',
    title: body.title,
    occurredAt: new Date().toISOString(),
    entityHints: body.entityHint ? [body.entityHint] : [],
    severityHints: body.severity ? { priority: body.severity } : {},
    rawSummary: body.title,
    rawPayload: { ...body },
  };
}

// --- CloudWatch -------------------------------------------------------------

/** A CloudWatch alarm (SNS) is recognized by its `AlarmName`/`NewStateValue`. */
function isCloudWatchAlarm(body: Record<string, unknown>): boolean {
  return (
    typeof body['AlarmName'] === 'string' ||
    typeof body['NewStateValue'] === 'string'
  );
}

function normalizeCloudWatch(body: Record<string, unknown>): NormalizedTrigger {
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

  const thresholdRaw = trigger['Threshold'];
  const threshold =
    typeof thresholdRaw === 'number' ? thresholdRaw : undefined;

  return {
    source: 'cloudwatch',
    title: alarmName,
    occurredAt: str(body, 'StateChangeTime') ?? new Date().toISOString(),
    entityHints,
    severityHints: {
      state,
      metric,
      ...(threshold !== undefined ? { threshold } : {}),
    },
    rawSummary: reason || `${alarmName} → ${state ?? 'ALARM'}`,
    rawPayload: body,
  };
}

// --- Datadog ----------------------------------------------------------------

/** A Datadog webhook is recognized by its `alert_type` or `tags` array. */
function isDatadogWebhook(body: Record<string, unknown>): boolean {
  return (
    typeof body['alert_type'] === 'string' || Array.isArray(body['tags'])
  );
}

function normalizeDatadog(body: Record<string, unknown>): NormalizedTrigger {
  const title = str(body, 'title') ?? 'Datadog alert';
  const tags = Array.isArray(body['tags'])
    ? (body['tags'] as unknown[]).filter(
        (t): t is string => typeof t === 'string',
      )
    : [];
  const priority = str(body, 'priority');
  const alertType = str(body, 'alert_type');
  const bodyText = str(body, 'body') ?? '';

  return {
    source: 'datadog',
    title,
    occurredAt: new Date().toISOString(),
    entityHints: tags,
    severityHints: { priority, state: alertType },
    rawSummary: bodyText || title,
    rawPayload: body,
  };
}
