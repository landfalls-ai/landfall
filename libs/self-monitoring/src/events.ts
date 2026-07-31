// events.ts — the self-monitoring timeline vocabulary (feature 040, T019).
//
// ZERO schema change. Every event below is an ordinary `TimelineEvent` row on an
// ordinary incident; the projection folds `selfmon.marked` (and ignores the rest
// by design — `applyEvent`'s `default: return state` makes the whole set
// forward-compatible). data-model.md §2.

/** The dotted event types this feature appends. */
export const SELFMON_EVENT_TYPES = {
  /** The episode marker. Appended ONCE, right after the incident is created. */
  MARKED: 'selfmon.marked',
  /** An ALARM-state notification — the initial one and every repeat. */
  ALERT_RAISED: 'selfmon.alert.raised',
  /** An OK-state notification. NOT a `status.changed` — see below. */
  ALERT_RECOVERED: 'selfmon.alert.recovered',
  /** A reconciliation finding: AWS saw a transition Landfall has no record of. */
  GAP_DETECTED: 'selfmon.gap.detected',
} as const;

export type SelfMonEventType =
  (typeof SELFMON_EVENT_TYPES)[keyof typeof SELFMON_EVENT_TYPES];

/** Which 035 environment an alarm belongs to; `all` for account-wide (budget). */
export type SelfMonEnvironment = 'dev' | 'prod' | 'all';

/**
 * `selfmon.marked` — what makes an incident findable BY ALARM. The episode
 * lookup queries this event's `alarmKey`, so a repeat notification appends to
 * the open room instead of opening a second one.
 */
export interface SelfMonMarkedPayload {
  selfMonitoring: true;
  alarmKey: string;
  alarmName: string;
  environment: SelfMonEnvironment;
  snsTopicArn: string;
}

/** One CloudWatch alarm dimension, as SNS delivers it. */
export interface AlarmDimension {
  name: string;
  value: string;
}

/**
 * `selfmon.alert.raised` — carries everything FR-002/SC-002 require so a
 * responder never needs the AWS console. The structured metric fields are absent
 * for an AWS Budgets notification (which is plain text, not JSON); `rawMessage`
 * preserves the verbatim text in that case.
 */
export interface SelfMonAlertRaisedPayload {
  alarmKey: string;
  alarmName: string;
  environment: SelfMonEnvironment;
  state: 'ALARM';
  previousState?: string;
  shape: 'cloudwatch-alarm' | 'aws-budgets';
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
  /** FR-006's delivery-dedup key — the SNS envelope's `MessageId`. */
  snsMessageId: string;
  /** `true` when appended to an already-open episode (FR-003). */
  repeat: boolean;
}

/**
 * `selfmon.alert.recovered` — DELIBERATELY NOT a `status.changed` event.
 *
 * The projection's `status` is left untouched, so nothing auto-closes and a
 * human still decides resolution (FR-004, Principle V). An alarm returning to OK
 * means the metric recovered; it does not mean the incident is understood, the
 * cause is fixed, or anyone has looked at it.
 */
export interface SelfMonAlertRecoveredPayload {
  alarmKey: string;
  state: 'OK';
  previousState?: string;
  reason?: string;
  recoveredAt: string;
  snsMessageId: string;
}

/**
 * `selfmon.gap.detected` — the event that makes an unrecorded window visibly
 * UNRECORDED rather than indistinguishable from a healthy one (FR-011/US3).
 */
export interface SelfMonGapDetectedPayload {
  alarmKey: string;
  alarmName: string;
  missedTransitionAt: string;
  detectedAt: string;
  source: 'cloudwatch:DescribeAlarmHistory';
  note: string;
}
