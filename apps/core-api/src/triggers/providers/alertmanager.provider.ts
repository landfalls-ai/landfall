// providers/alertmanager.provider.ts — the Prometheus Alertmanager
// `TriggerProvider` (pluggable-core US4). `normalizeAlertmanager` is moved
// verbatim out of `../normalize.ts` (20260824-otel-collector, US3);
// `alertmanagerExternalRef`/`deliveryFingerprint` out of
// `../alertmanager-webhook.controller.ts`; the severity arm is the
// `alertmanager` branch of `../resolve.ts`'s `resolveSeverity`; the auth shape
// and cap are `../alertmanager-webhook.guard.ts`'s and
// `../alertmanager-body-limit.ts`'s.

import type { ExternalTriggerRef, IncidentLink } from '@landfall/contracts';
import { alertmanagerSeverity, normalizeTriggerLinks, normalizeTriggerTags, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, resolveEntityFromHints, str, toIsoInstant, toTimelineSeverity } from './shared';

/** The header Alertmanager's `http_config` is configured to present on every delivery. */
export const ALERTMANAGER_SECRET_HEADER = 'x-landfall-alertmanager-secret';

/** Alertmanager's own payload schema version this feature speaks. */
export const ALERTMANAGER_SCHEMA_VERSION = '4';

/** 512 KB — same as every other public webhook route; see `../alertmanager-body-limit.ts`. */
export const ALERTMANAGER_MAX_BODY_BYTES = 512 * 1024;

/**
 * An Alertmanager `webhook_configs` delivery → {@link NormalizedTrigger} (data-model.md's
 * `AlertmanagerWebhookPayload`, schema version `4`).
 *
 * "MAP, NEVER INTERPRET" — the same convention `normalizeOpsgenie` documents, and for the
 * same reason: this sits directly behind a public endpoint, authenticated by a per-organization
 * shared secret but otherwise fully attacker-controlled once someone holds a valid secret for
 * THEIR OWN organization. Every field is read defensively and NOTHING THROWS — a throw here
 * would turn a malformed-but-authenticated body into a 5xx, which both provokes Alertmanager's own
 * retry-with-backoff and would tell an attacker they found an edge case, rather than degrading to
 * the accepted no-op the controller's `IGNORED` response already covers for an unusable body.
 *
 * `firing`/`resolved` dispatch and the `groupKey` presence check happen in the CONTROLLER, not
 * here — this function only ever produces the trigger shape for a delivery already decided to be
 * worth opening/attaching an incident for.
 */
export function normalizeAlertmanager(body: Record<string, unknown>): NormalizedTrigger {
  const commonLabels = asRecord(body['commonLabels']);
  const groupLabels = asRecord(body['groupLabels']);
  const commonAnnotations = asRecord(body['commonAnnotations']);
  const alerts = Array.isArray(body['alerts']) ? (body['alerts'] as unknown[]) : [];
  const firstAlert = asRecord(alerts[0]);
  const firstAlertLabels = asRecord(firstAlert['labels']);
  const firstAlertAnnotations = asRecord(firstAlert['annotations']);

  const alertname =
    str(commonLabels, 'alertname') ??
    str(groupLabels, 'alertname') ??
    str(firstAlertLabels, 'alertname') ??
    'Alertmanager alert';

  // `service:` is exactly what `resolveEntity` already looks for (the same convention every
  // other normalizer uses) — a Prometheus rule's own `service` label, if the rule author set
  // one, else the `job` label every scrape target carries (e.g. `otel-collector`, `core-api`,
  // matching this feature's own prometheus.yml.tftpl job names).
  const service =
    str(commonLabels, 'service') ??
    str(groupLabels, 'service') ??
    str(commonLabels, 'job') ??
    str(groupLabels, 'job') ??
    str(firstAlertLabels, 'job');

  // RAW provider string under `priority` — the same `severityHints` vocabulary every sibling
  // normalizer uses. Bucketing it is the provider's `severity()` job (via
  // `alertmanagerSeverity()`), not this function's.
  const severity = str(commonLabels, 'severity') ?? str(groupLabels, 'severity') ?? str(firstAlertLabels, 'severity');

  const summary =
    str(commonAnnotations, 'summary') ??
    str(firstAlertAnnotations, 'summary') ??
    str(commonAnnotations, 'description') ??
    str(firstAlertAnnotations, 'description');

  // The first alert's own `startsAt` is the closest thing to "when the underlying condition
  // occurred" this payload carries; receipt time is the honest fallback when it is absent or
  // unparseable, matching `normalizeDatadog`'s posture.
  const startsAt = toIsoInstant(firstAlert['startsAt']);
  const links = alertmanagerLinks(body);
  // specs/20261017-oncall-routing-autopage (review 4): the labels as routing
  // tags, batch-level first, then the first alert's own.
  const routingTags = normalizeTriggerTags([...Object.entries(commonLabels), ...Object.entries(groupLabels), ...Object.entries(firstAlertLabels)]);

  return {
    source: 'alertmanager',
    title: alertname,
    occurredAt: startsAt ?? new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: severity ? { priority: severity } : {},
    rawSummary: summary ?? alertname,
    rawPayload: body,
    ...(links.length ? { links } : {}),
    ...(routingTags ? { tags: routingTags } : {}),
  };
}

/**
 * specs/20260921-101054-war-room-chat-context (FR-026, research.md R10): the
 * links an Alertmanager batch carries — `runbook_url` (the conventional
 * annotation, batch-level first, then per alert) as a `runbook` the
 * investigator reads at run start, and each alert's `generatorURL` (the
 * Prometheus expression that fired) as an `alert` link. Same "map, never
 * interpret" posture as the normalizer: `normalizeTriggerLinks` drops anything
 * that is not an http(s) URL, dedups, and caps at ten.
 */
export function alertmanagerLinks(body: Record<string, unknown>): IncidentLink[] {
  const commonAnnotations = asRecord(body['commonAnnotations']);
  const alerts = Array.isArray(body['alerts']) ? (body['alerts'] as unknown[]) : [];
  const candidates: Array<{ kind: IncidentLink['kind']; url: unknown; label?: unknown }> = [];
  candidates.push({ kind: 'runbook', url: commonAnnotations['runbook_url'], label: 'Runbook' });
  for (const raw of alerts) {
    const alert = asRecord(raw);
    const labels = asRecord(alert['labels']);
    const annotations = asRecord(alert['annotations']);
    const name = str(labels, 'alertname');
    candidates.push({ kind: 'runbook', url: annotations['runbook_url'], label: name ? `Runbook: ${name}` : 'Runbook' });
    candidates.push({ kind: 'alert', url: alert['generatorURL'], label: name ?? 'Alert source' });
  }
  return normalizeTriggerLinks(candidates);
}

/**
 * A stable-per-delivery fingerprint distinguishing one Alertmanager notification batch from
 * another for the SAME group — the replay identity `externalRef.deliveryId` needs, alongside the
 * `id`/attach identity. Alertmanager's own payload has no dedicated delivery id (unlike GitHub's
 * `X-GitHub-Delivery` header or PagerDuty's event id), so this is derived from what a repeat
 * notification for an UNCHANGED alert set will reproduce byte-for-byte: the count of alerts in
 * this batch plus the first alert's own fingerprint (Alertmanager's own per-alert identity).
 * Not cryptographic and not required to be — this field is a replay hint, not a security boundary.
 */
export function deliveryFingerprint(payload: Record<string, unknown>): string {
  const alerts = Array.isArray(payload['alerts']) ? (payload['alerts'] as unknown[]) : [];
  const first = asRecord(alerts[0]);
  const fingerprint = typeof first['fingerprint'] === 'string' ? first['fingerprint'] : 'none';
  return `${alerts.length}-${fingerprint}`;
}

/**
 * The `externalRef` an Alertmanager delivery carries: `groupKey` is the ATTACH identity —
 * stable across every repeat notification for this still-firing group (data-model.md's
 * decision); the REPLAY identity is distinct from it for the same reason PagerDuty's
 * incident-id/event-id pair are (pagerduty.service.ts's own header comment).
 */
export function alertmanagerExternalRef(payload: Record<string, unknown>, groupKey: string): ExternalTriggerRef {
  const externalURL = typeof payload['externalURL'] === 'string' ? payload['externalURL'] : undefined;
  return {
    system: 'alertmanager',
    id: groupKey,
    deliveryId: `${groupKey}:${deliveryFingerprint(payload)}`,
    ...(externalURL ? { url: externalURL } : {}),
  };
}

/** The trimmed `groupKey`, or `''` when the body has no usable one. */
export function alertmanagerGroupKey(payload: Record<string, unknown>): string {
  return typeof payload['groupKey'] === 'string' ? payload['groupKey'].trim() : '';
}

/** A schema-version-4 Alertmanager batch: `version: "4"` and an `alerts` array. */
export function isAlertmanagerWebhook(body: Record<string, unknown>): boolean {
  return body['version'] === ALERTMANAGER_SCHEMA_VERSION && Array.isArray(body['alerts']);
}

export function alertmanagerTriggerSeverity(trigger: NormalizedTrigger): Severity {
  return toTimelineSeverity(alertmanagerSeverity(trigger.severityHints.priority));
}

export const alertmanagerProvider: TriggerProvider = {
  id: 'alertmanager',
  auth: {
    mode: 'shared-header',
    secretRef: 'organization.alertmanagerWebhookSecretHash',
    header: ALERTMANAGER_SECRET_HEADER,
  },
  maxBodyBytes: ALERTMANAGER_MAX_BODY_BYTES,
  detects: (body) => isAlertmanagerWebhook(asRecord(body)),
  normalize: (body) => {
    const payload = asRecord(body);
    const normalized = normalizeAlertmanager(payload);
    const groupKey = alertmanagerGroupKey(payload);
    // The generic route ingests through the identity-bearing path, so the
    // attach/replay identities ride on the trigger itself; the dedicated
    // controller keeps building them separately (its response contract is
    // its own). Same values either way — one function.
    return groupKey
      ? {
          ...normalized,
          externalRef: alertmanagerExternalRef(payload, groupKey),
          deliveryIdSource: 'derived',
          kind: payload['status'] === 'resolved' ? 'recovery' : 'trigger',
        }
      : normalized;
  },
  resolveEntity: resolveEntityFromHints,
  severity: alertmanagerTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: false, formBody: false, urlSlug: false }),
};
