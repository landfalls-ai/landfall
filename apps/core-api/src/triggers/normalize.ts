// Trigger normalization (feature 002, T015).
//
// Parses the three accepted trigger shapes — a Datadog webhook, a CloudWatch
// alarm (SNS) payload, and a manual trigger — into a single {@link
// NormalizedTrigger}. Automated payloads that match neither known shape are
// rejected with 422 (no partial incident is created, per trigger-api.yaml).

import { UnprocessableEntityException } from '@nestjs/common';
import type { ManualTrigger } from '@landfall/contracts';
import { normalizePagerDuty, type PdWebhookEvent } from '@landfall/triggers';
import type {
  NormalizedOpsgenieAction,
  NormalizedTrigger,
} from './triggers.types';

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

// --- Opsgenie ---------------------------------------------------------------

/**
 * An Opsgenie action webhook payload → {@link NormalizedOpsgenieAction}
 * (story #207, task #383).
 *
 * "MAP, NEVER INTERPRET" — the same convention the normalizers in
 * `@landfall/triggers` follow, and here it is load-bearing rather than stylistic.
 * This function sits directly behind a PUBLIC endpoint, so its input is fully
 * attacker-controlled: every field is read defensively, nothing is trusted to be
 * present or to be the type Opsgenie documents, and NOTHING THROWS. A throw here
 * would turn a malformed body into a 5xx, which both hands Opsgenie a reason to
 * retry the delivery forever and tells an unauthenticated prober that they found
 * an edge the parser dislikes. Missing fields degrade to placeholders instead —
 * a policy the other normalizers in this file already set.
 *
 * It is deliberately NOT reachable from `normalizeAutomated`'s structural
 * discrimination or from feature 011's `normalizeTrigger(source, …)` preview
 * dispatcher (research.md Decision 6 leaves the latter untouched): the Opsgenie
 * controller calls it directly, having already authenticated the delivery and
 * resolved the tenant from the presented secret.
 */
export function normalizeOpsgenie(
  payload: Record<string, unknown>,
  receivedAt: string,
): NormalizedOpsgenieAction {
  const p = payload ?? {};
  const alert = asRecord(p['alert']);
  const source = str(alert, 'source');

  return {
    // Verbatim — see the field docs on NormalizedOpsgenieAction for why this
    // function does not get to decide which action values are "recognized".
    action: str(p, 'action') ?? '',
    opsgenieAlertId: str(alert, 'alertId') ?? '',
    title: str(alert, 'message') ?? 'Opsgenie alert',
    entity: firstTag(alert) ?? source ?? 'unknown',
    severity: opsgenieSeverity(str(alert, 'priority')),
    signal: source ?? 'opsgenie-alert',
    receivedAt,
    // The SAME object, not a copy or a subset: a later reader (the timeline's
    // provenance, a postmortem, a human debugging a mis-mapping) must be able to
    // see exactly what Opsgenie sent, including the fields mapped above and the
    // many that are not.
    raw: p,
  };
}

/**
 * First usable entity hint from `alert.tags`.
 *
 * Mirrors `normalizeDatadog`'s `scope || host || aggregation_key` fallback
 * chain in `@landfall/triggers`: take the first thing present, do not try to
 * rank them. Opsgenie tags are free-form strings, so the caller's `service:x`
 * convention survives to entity resolution while a bare `prod` simply does not
 * resolve — which is the honest outcome, not a reason to guess.
 */
function firstTag(alert: Record<string, unknown>): string | undefined {
  const tags = Array.isArray(alert['tags']) ? (alert['tags'] as unknown[]) : [];
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.trim().length > 0) {
      return tag.trim();
    }
  }
  return undefined;
}

/**
 * Opsgenie priority (`P1`..`P5`) → severity bucket.
 *
 * `P1→SEV-1, P2→SEV-2, P3/P4/P5→SEV-3` per data-model.md, matching the
 * three-bucket convention the Datadog/Coralogix normalizers already use. Note
 * the floor: an absent, unparseable or out-of-range priority becomes `SEV-3`,
 * never nothing. A delivery that reaches this function has already proved it
 * holds the tenant's webhook secret, so "Opsgenie paged someone about this" is
 * established even when the priority field is not — and `SEV-3` is the same
 * default the sibling normalizers give an alert whose priority they cannot read.
 */
function opsgenieSeverity(priority: string | undefined): string {
  switch (priority?.trim().toUpperCase()) {
    case 'P1':
      return 'SEV-1';
    case 'P2':
      return 'SEV-2';
    default:
      // P3/P4/P5, and anything Opsgenie invents or an attacker supplies.
      return 'SEV-3';
  }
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
