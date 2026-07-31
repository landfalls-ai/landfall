// normalize.ts — the two payload shapes SNS actually delivers (T033).
//
// contracts/sns-ingest.md §5. `Message` is a STRING carrying one of two formats,
// and assuming `JSON.parse` always succeeds is a crash on the most important
// alert in the account (the budget one, which is human-readable text).
//
// Extends feature 002's `normalizeCloudWatch()` contract rather than replacing
// it: the same `AlarmName`/`NewStateValue`/`NewStateReason`/`Trigger` fields, plus
// `AlarmArn` (the episode key), `OldStateValue` (the previous state) and
// `Trigger.ComparisonOperator` (so a responder can read the condition without the
// AWS console — SC-002).
//
// NOTHING here throws. An unrecognized shape is a verified, authentic message we
// simply do not model; it is recorded as `selfmon.alert.ignored` and answered
// with 200, because a 5xx would make SNS retry a message that will never become
// processable.

import { deriveAlarmKey } from './episode';
import type { AlarmDimension, SelfMonEnvironment } from './events';

/** Why a verified alert produced no incident. Audited, so it stays discoverable. */
export type IgnoreReason =
  | 'insufficient_data'
  | 'unrecognized_shape'
  | 'unknown_state';

export interface NormalizedRaise {
  kind: 'raise';
  shape: 'cloudwatch-alarm' | 'aws-budgets';
  alarmKey: string;
  alarmName: string;
  environment: SelfMonEnvironment;
  previousState?: string;
  metric?: string;
  namespace?: string;
  statistic?: string;
  comparisonOperator?: string;
  threshold?: number;
  period?: number;
  dimensions?: AlarmDimension[];
  reason?: string;
  subject?: string;
  rawMessage?: string;
  firedAt: string;
  region?: string;
}

export interface NormalizedRecover {
  kind: 'recover';
  shape: 'cloudwatch-alarm' | 'aws-budgets';
  alarmKey: string;
  alarmName: string;
  environment: SelfMonEnvironment;
  previousState?: string;
  reason?: string;
  recoveredAt: string;
}

export interface NormalizedIgnore {
  kind: 'ignore';
  reason: IgnoreReason;
  alarmName?: string;
  alarmKey?: string;
}

export type NormalizedAlert =
  | NormalizedRaise
  | NormalizedRecover
  | NormalizedIgnore;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

function num(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * Best-effort environment from the alarm name (`landfall-dev-…`,
 * `landfall-prod-…`). Advisory only: the AUTHORITATIVE environment is the
 * allow-list entry's own `environment` field, which the caller applies over this.
 */
function environmentFromAlarmName(alarmName: string): SelfMonEnvironment {
  if (/(^|[-/])prod([-/]|$)/.test(alarmName)) {
    return 'prod';
  }
  if (/(^|[-/])dev([-/]|$)/.test(alarmName)) {
    return 'dev';
  }
  return 'all';
}

/** ISO-8601 from a CloudWatch `StateChangeTime`, falling back to `now`. */
function toIso(value: string | undefined, now: () => number): string {
  if (value) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date(now()).toISOString();
}

/**
 * Normalizes the `Message` string of a verified SNS Notification.
 *
 * @param message the raw `Message` string
 * @param subject the envelope's `Subject`, when present (the budget path needs it)
 */
export function normalizeAlertMessage(
  message: string,
  subject?: string,
  now: () => number = Date.now,
): NormalizedAlert {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    // NOT an error path — AWS Budgets notifications are plain text by design.
    return normalizeBudgetText(message, subject, now);
  }

  const body = asRecord(parsed);
  if (typeof body['AlarmName'] === 'string') {
    return normalizeCloudWatchAlarm(body, now);
  }

  // Valid JSON, but not a shape we model. Some other alarm or service published
  // to the topic; record it and move on (FR-014's default-deny posture).
  return { kind: 'ignore', reason: 'unrecognized_shape' };
}

function normalizeCloudWatchAlarm(
  body: Record<string, unknown>,
  now: () => number,
): NormalizedAlert {
  const alarmName = str(body, 'AlarmName') ?? '';
  const alarmArn = str(body, 'AlarmArn');
  const state = str(body, 'NewStateValue');
  const alarmKey = deriveAlarmKey({
    shape: 'cloudwatch-alarm',
    alarmArn,
    alarmName,
  });
  const environment = environmentFromAlarmName(alarmName);

  // INSUFFICIENT_DATA is NEITHER a raise NOR a recovery. It is not a failure —
  // it usually means the metric simply had no datapoints — and opening an
  // incident for it would be exactly the cry-wolf noise SC-006 forbids.
  if (state === 'INSUFFICIENT_DATA') {
    return { kind: 'ignore', reason: 'insufficient_data', alarmName, alarmKey };
  }

  if (state === 'OK') {
    return {
      kind: 'recover',
      shape: 'cloudwatch-alarm',
      alarmKey,
      alarmName,
      environment,
      previousState: str(body, 'OldStateValue'),
      reason: str(body, 'NewStateReason'),
      recoveredAt: toIso(str(body, 'StateChangeTime'), now),
    };
  }

  if (state !== 'ALARM') {
    return { kind: 'ignore', reason: 'unknown_state', alarmName, alarmKey };
  }

  const trigger = asRecord(body['Trigger']);
  const rawDimensions = Array.isArray(trigger['Dimensions'])
    ? (trigger['Dimensions'] as unknown[])
    : [];
  const dimensions: AlarmDimension[] = [];
  for (const entry of rawDimensions) {
    const d = asRecord(entry);
    const name = str(d, 'name') ?? str(d, 'Name');
    const value = str(d, 'value') ?? str(d, 'Value');
    if (name !== undefined && value !== undefined) {
      dimensions.push({ name, value });
    }
  }

  return {
    kind: 'raise',
    shape: 'cloudwatch-alarm',
    alarmKey,
    alarmName,
    environment,
    previousState: str(body, 'OldStateValue'),
    metric: str(trigger, 'MetricName'),
    namespace: str(trigger, 'Namespace'),
    statistic: str(trigger, 'Statistic'),
    comparisonOperator: str(trigger, 'ComparisonOperator'),
    threshold: num(trigger, 'Threshold'),
    period: num(trigger, 'Period'),
    dimensions: dimensions.length > 0 ? dimensions : undefined,
    reason: str(body, 'NewStateReason'),
    firedAt: toIso(str(body, 'StateChangeTime'), now),
    region: str(body, 'Region'),
  };
}

/**
 * The AWS Budgets shape: human-readable text with no ARN, metric or structured
 * threshold (contracts/sns-ingest.md §5.2). Normalized with DEGRADED STRUCTURE —
 * the verbatim text is preserved on the timeline so a responder loses nothing.
 *
 * The percentage is not stated directly; AWS renders the alert threshold as an
 * absolute amount, so it is derived from `Alert Threshold` / `Budgeted Amount`.
 * That parse is deliberately brittle-but-honest: if either number is missing the
 * key becomes `budget:<name>:unknown`, which cannot match an allow-list entry, so
 * the alert is recorded as `selfmon.alert.ignored` and stays visible in the audit
 * log rather than silently opening a mislabelled incident.
 */
function normalizeBudgetText(
  message: string,
  subject: string | undefined,
  now: () => number,
): NormalizedAlert {
  const looksLikeBudget =
    /AWS Budget/i.test(message) || /AWS Budgets/i.test(subject ?? '');
  if (!looksLikeBudget) {
    return { kind: 'ignore', reason: 'unrecognized_shape' };
  }

  const budgetName =
    /Budget Name:\s*(.+)/i.exec(message)?.[1]?.trim() ??
    /AWS Budgets:\s*(\S+)/i.exec(subject ?? '')?.[1]?.trim() ??
    'unknown';

  const budgeted = parseMoney(/Budgeted Amount:\s*\$?([0-9,.]+)/i.exec(message)?.[1]);
  const alertAt = parseMoney(/Alert Threshold:\s*>?\s*\$?([0-9,.]+)/i.exec(message)?.[1]);
  const thresholdPct =
    budgeted !== undefined && alertAt !== undefined && budgeted > 0
      ? String(Math.round((alertAt / budgeted) * 100))
      : 'unknown';

  const alarmKey = deriveAlarmKey({
    shape: 'aws-budgets',
    budgetName,
    thresholdPct,
  });

  return {
    kind: 'raise',
    shape: 'aws-budgets',
    alarmKey,
    alarmName: `${budgetName} @ ${thresholdPct}%`,
    environment: 'all',
    subject,
    rawMessage: message,
    reason: subject,
    firedAt: new Date(now()).toISOString(),
  };
}

function parseMoney(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw.replace(/,/g, ''));
  return Number.isFinite(value) ? value : undefined;
}
