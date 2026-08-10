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

/** Coralogix alert payload → canonical. */
export function normalizeCoralogix(payload: Record<string, unknown>, receivedAt: string): CanonicalTrigger {
  const p = payload ?? {};
  const sevRaw = str(p.severity || p.alert_severity, 'info').toLowerCase();
  const sev = sevRaw.startsWith('crit') ? 'SEV-1' : sevRaw.startsWith('err') || sevRaw.startsWith('high') ? 'SEV-2' : 'SEV-3';
  return {
    source: 'coralogix',
    entity: str(p.applicationName || p.subsystemName || p.entity, 'unknown'),
    severity: sev,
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
  }
}
