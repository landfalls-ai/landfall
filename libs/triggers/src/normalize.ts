// normalize.ts — per-provider alert → ONE canonical trigger (feature 011). The
// untrusted provider payload is mapped, never interpreted; an unknown source is
// rejected (no fabricated trigger). Deterministic + jest-testable (the gate).

import { TRIGGER_SOURCES, type CanonicalTrigger, type TriggerSource } from './types';
import { normalizePagerDuty, parsePdWebhookEnvelope } from './pagerduty';

function str(v: unknown, fallback = ''): string {
  return v == null ? fallback : String(v);
}

/** Datadog webhook/alert payload → canonical. */
export function normalizeDatadog(payload: Record<string, unknown>, receivedAt: string): CanonicalTrigger {
  const p = payload ?? {};
  const priority = str(p.priority || p.alert_type, 'info').toLowerCase();
  const sev = priority.includes('p1') || priority === 'error' ? 'SEV-1' : priority.includes('p2') || priority === 'warning' ? 'SEV-2' : 'SEV-3';
  return {
    source: 'datadog',
    entity: str(p.scope || p.host || p.aggregation_key, 'unknown'),
    severity: sev,
    title: str(p.title || p.event_title, 'Datadog alert'),
    signal: str(p.metric || p.query || p.check, 'datadog-monitor'),
    receivedAt,
    raw: p,
  };
}

/**
 * A Coralogix alert-severity string → the canonical `SEV-n` bucket, plus the
 * provenance basis for why (story #412, task #413).
 *
 * WHY THIS IS EXPORTED AND NOT INLINE. It used to be three inline ternaries in
 * `normalizeCoralogix` below, which was fine while this file was the only place
 * that read a Coralogix severity. It no longer is: `apps/core-api`'s real
 * token-authenticated `POST /triggers` path now normalizes Coralogix too, and it
 * has to reach the SAME bucket for the same input. Two copies of a mapping table
 * that must agree is a drift waiting to happen — and a silent one, because both
 * copies return a valid-looking severity either way. This mirrors what
 * {@link pdSeverity} already does for PagerDuty, for exactly that reason.
 *
 * The thresholds themselves are UNCHANGED from the inline version — `crit*` is
 * the only SEV-1, `err*`/`high*` are SEV-2, and everything else (including a
 * missing severity) floors at SEV-3 rather than guessing upward.
 */
export function coralogixSeverity(raw: unknown): { severity: string; basis: string } {
  const sevRaw = str(raw, 'info').toLowerCase().trim();
  if (sevRaw.startsWith('crit')) {
    return { severity: 'SEV-1', basis: `coralogix severity=${sevRaw}` };
  }
  if (sevRaw.startsWith('err') || sevRaw.startsWith('high')) {
    return { severity: 'SEV-2', basis: `coralogix severity=${sevRaw}` };
  }
  return { severity: 'SEV-3', basis: `coralogix severity=${sevRaw}` };
}

/** Coralogix alert payload → canonical. */
export function normalizeCoralogix(payload: Record<string, unknown>, receivedAt: string): CanonicalTrigger {
  const p = payload ?? {};
  return {
    source: 'coralogix',
    entity: str(p.applicationName || p.subsystemName || p.entity, 'unknown'),
    severity: coralogixSeverity(p.severity || p.alert_severity).severity,
    title: str(p.alertName || p.name, 'Coralogix alert'),
    signal: str(p.query || p.logQuery || p.metricName, 'coralogix-alert'),
    receivedAt,
    raw: p,
  };
}

/** Grafana alerting (unified) payload → canonical. */
export function normalizeGrafana(payload: Record<string, unknown>, receivedAt: string): CanonicalTrigger {
  const p = payload ?? {};
  const labels = (p.commonLabels ?? {}) as Record<string, unknown>;
  const sevRaw = str(labels.severity || p.severity, 'info').toLowerCase();
  const sev = sevRaw.startsWith('crit') ? 'SEV-1' : sevRaw.startsWith('warn') ? 'SEV-2' : 'SEV-3';
  return {
    source: 'grafana',
    entity: str(labels.service || labels.instance || labels.job, 'unknown'),
    severity: sev,
    title: str(p.title || (p.commonAnnotations as Record<string, unknown> | undefined)?.summary, 'Grafana alert'),
    signal: str(labels.alertname || p.ruleName, 'grafana-rule'),
    receivedAt,
    raw: p,
  };
}

/** Dispatch by source; an unknown source is rejected (FR-001). */
export function normalizeTrigger(source: string, payload: Record<string, unknown>, receivedAt: string): CanonicalTrigger {
  if (!(TRIGGER_SOURCES as readonly string[]).includes(source)) {
    throw new Error(`unknown trigger source "${source}"`);
  }
  switch (source as TriggerSource) {
    case 'datadog': return normalizeDatadog(payload, receivedAt);
    case 'coralogix': return normalizeCoralogix(payload, receivedAt);
    case 'grafana': return normalizeGrafana(payload, receivedAt);
    case 'pagerduty': {
      // PagerDuty is the one source whose payload is an ENVELOPE rather than a
      // flat alert body, so it is validated before mapping. The other three
      // degrade unknown fields to placeholders; here an unrecognizable envelope
      // is rejected outright, because "PagerDuty incident undefined" is a
      // plausible-looking wrong answer rather than a missing one.
      const parsed = parsePdWebhookEnvelope(payload);
      if (parsed === null || 'unsupported' in parsed) {
        throw new Error('unrecognized PagerDuty Webhooks v3 payload');
      }
      return normalizePagerDuty(parsed, receivedAt);
    }
    default:
      // A member of the (now single, contracts-owned) vocabulary that has no
      // canonical PREVIEW mapper here. The real ingest path for it is its
      // `TriggerProvider` in core-api; this session-authenticated preview
      // dispatcher (feature 011) never grew one, and pretending otherwise
      // would fabricate a trigger — FR-001's exact prohibition.
      throw new Error(`no preview normalizer for trigger source "${source}"`);
  }
}
