// providers/datadog.provider.ts — the Datadog webhook `TriggerProvider`
// (pluggable-core US4). `isDatadogWebhook`/`normalizeDatadog`/`datadogKind` are
// moved verbatim out of `../normalize.ts`; the severity arm is the `datadog`
// branch of `../resolve.ts`'s `resolveSeverity`.

import { normalizeTriggerTags, tagEntriesFromStrings, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, contentHash, resolveEntityFromHints, str } from './shared';

/** A Datadog webhook is recognized by its `alert_type` or `tags` array. */
export function isDatadogWebhook(body: Record<string, unknown>): boolean {
  return (
    typeof body['alert_type'] === 'string' || Array.isArray(body['tags'])
  );
}

export function normalizeDatadog(body: Record<string, unknown>): NormalizedTrigger {
  const title = str(body, 'title') ?? 'Datadog alert';
  const tags = Array.isArray(body['tags'])
    ? (body['tags'] as unknown[]).filter(
        (t): t is string => typeof t === 'string',
      )
    : [];
  const priority = str(body, 'priority');
  const alertType = str(body, 'alert_type');
  const bodyText = str(body, 'body') ?? '';

  // 20260904-090804 (alert dedup and recovery). Identity: `alert_id`
  // (`$ALERT_ID` in the documented payload) when the webhook carries it, else
  // the monitor title plus its sorted tags — namespaced so the two kinds never
  // collide. Delivery: `event_id` (`$ID`) from the provider, else a content
  // hash that is explicitly NOT a replay key (a re-notify with an unchanged
  // message hashes the same). Kind: `alert_transition` first
  // (`$ALERT_TRANSITION`: Triggered / Re-Triggered / Recovered / No Data /
  // Warn / Re-Warn …), `alert_type` (error / warning / success / info) as the
  // fallback for payloads configured before the transition was documented.
  const alertId = str(body, 'alert_id') ?? str(body, 'alertId');
  const eventId = str(body, 'event_id') ?? str(body, 'id');
  const transition = (str(body, 'alert_transition') ?? '').toLowerCase();
  const id = alertId
    ? `datadog:alert:${alertId}`
    : `datadog:title:${contentHash([title, [...tags].sort()])}`;
  const deliveryId = eventId ?? contentHash([alertType ?? '', transition, title, bodyText, [...tags].sort()]);
  const kind = datadogKind(transition, alertType);
  const link = str(body, 'link');
  // specs/20261017-oncall-routing-autopage (review 4): `key:value` tags for routing.
  const routingTags = normalizeTriggerTags(tagEntriesFromStrings(tags));

  return {
    source: 'datadog',
    title,
    occurredAt: new Date().toISOString(),
    entityHints: tags,
    severityHints: { priority, state: alertType },
    rawSummary: bodyText || title,
    rawPayload: body,
    externalRef: { system: 'datadog', id, deliveryId, ...(link ? { url: link } : {}) },
    deliveryIdSource: eventId ? 'provider' : 'derived',
    kind,
    ...(routingTags ? { tags: routingTags } : {}),
  };
}

function datadogKind(transition: string, alertType: string | undefined): NormalizedTrigger['kind'] {
  if (transition) {
    if (transition.includes('recover')) return 'recovery';
    if (transition.includes('no data')) return 'no-data';
    return 'trigger'; // Triggered, Re-Triggered, Warn, Re-Warn, Renotify …
  }
  switch ((alertType ?? '').toLowerCase()) {
    case 'success':
      return 'recovery';
    case 'info':
      return 'no-data';
    default:
      return 'trigger'; // error, warning, or unstated
  }
}

/** Maps a Datadog priority (`P1`..`P5`) to a severity, or `undefined`. */
function severityFromDatadogPriority(
  priority: string | undefined,
): string | undefined {
  switch (priority?.trim().toUpperCase()) {
    case 'P1':
      return 'sev1';
    case 'P2':
      return 'sev2';
    case 'P3':
      return 'sev3';
    case 'P4':
    case 'P5':
      return 'sev4';
    default:
      return undefined;
  }
}

export function datadogSeverity(trigger: NormalizedTrigger): Severity {
  const { priority, state } = trigger.severityHints;
  const fromPriority = severityFromDatadogPriority(priority);
  if (fromPriority) {
    return { severity: fromPriority, basis: `datadog priority=${priority}` };
  }
  if (state === 'error') {
    return { severity: 'sev2', basis: 'datadog alert_type=error' };
  }
  if (state === 'warning') {
    return { severity: 'sev3', basis: 'datadog alert_type=warning' };
  }
  return { severity: 'sev3', basis: 'datadog default' };
}

export const datadogProvider: TriggerProvider = {
  id: 'datadog',
  auth: { mode: 'ingest-token', secretRef: 'organization.triggerIngestTokenHash' },
  maxBodyBytes: 12 * 1024 * 1024,
  detects: (body) => isDatadogWebhook(asRecord(body)),
  normalize: (body) => normalizeDatadog(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: datadogSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: false }),
};
