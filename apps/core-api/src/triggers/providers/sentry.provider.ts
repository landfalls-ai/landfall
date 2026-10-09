// providers/sentry.provider.ts — the Sentry issue-alert `TriggerProvider`
// (pluggable-core US4). `isSentryWebhook`/`normalizeSentry` are moved verbatim
// out of `../normalize.ts` (feature 20260819-121117); the severity arm is the
// `sentry` branch of `../resolve.ts`'s `resolveSeverity`.

import { sentrySeverity, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, resolveEntityFromHints, str, toIsoInstant, toTimelineSeverity } from './shared';

/**
 * Field markers recognizing a Sentry issue-alert webhook. TWO shapes are
 * accepted (feature 20260819-121117, research.md Decision 4/12.4):
 *
 * Shape A — the current, documented Sentry Integration Platform issue-alert
 * payload: `{ action, actor, data: { event: { event_id, project (a NUMERIC
 * id), issue_id, issue_url, level, title, ... } }, installation }`.
 *
 * Shape B — Sentry's older, deprecated per-project "WebHooks" plugin: a flat
 * body `{ id, project, project_slug, culprit, level, message, url, event: {
 * event_id, ... } }`. This is the ONLY shape that carries a project SLUG
 * directly (Shape A's `project` field is a bare numeric id) — see
 * `normalizeSentry`'s `entityHints` derivation below.
 *
 * DELIBERATELY REQUIRES TWO co-occurring Sentry-specific fields per shape —
 * stricter than Coralogix's single-marker rule (`isCoralogixWebhook`),
 * appropriate given this branch is checked near the end of the shared
 * ingest-token surface's provider list, immediately before the 422 (S3
 * drive-by fix, 641-cortex-xdr-integration: this comment previously claimed
 * to be checked "LAST of the shared-surface providers", which was already
 * stale once `grafana`/`remote` were appended after Sentry in
 * `TRIGGER_PROVIDER_IDS`, and Cortex XDR's own webhook is not on this shared
 * surface at all — it authenticates via its own `hmac-sha256` mode, so it
 * never competes with this detector regardless of list position). A single
 * loose marker here would risk swallowing an unrelated payload that happens
 * to carry one overlapping field name, turning a loud, correct rejection
 * into a quiet, wrong incident — the same reasoning
 * `CORALOGIX_MARKER_FIELDS`'s comment gives.
 */
export function isSentryWebhook(body: Record<string, unknown>): boolean {
  const event = asRecord(asRecord(body['data'])['event']);
  const hasIntegrationPlatformShape =
    Boolean(str(event, 'event_id')) && (Boolean(str(event, 'issue_id')) || Boolean(str(event, 'issue_url')));

  const legacyEvent = asRecord(body['event']);
  const hasLegacyShape = Boolean(str(legacyEvent, 'event_id')) && Boolean(str(body, 'project_slug'));

  return hasIntegrationPlatformShape || hasLegacyShape;
}

export function normalizeSentry(body: Record<string, unknown>): NormalizedTrigger {
  const event = asRecord(asRecord(body['data'])['event']);
  const legacyEvent = asRecord(body['event']);
  // Legacy Shape B carries its fields at the top level of `body` itself, not
  // inside a nested `event`/`data.event` — read both so either shape's title/
  // level/culprit resolve.
  const title =
    str(event, 'title') ?? str(event, 'message') ?? str(body, 'message') ?? str(event, 'culprit') ?? str(body, 'culprit') ?? 'Sentry issue';

  // `occurredAt`: Sentry's documented `data.event.timestamp` is a float
  // epoch-SECONDS number (e.g. `1566248777.677`), not an ISO string. Reuse
  // the shared magnitude-detecting `toIsoInstant`/`fromEpoch` (written for
  // Opsgenie's epoch-microseconds quirk) rather than re-deriving the
  // conversion. The legacy shape's `event.datetime` is an ISO-8601 string,
  // which `toIsoInstant`'s `Date.parse` branch already handles.
  const occurredAt =
    toIsoInstant(event['timestamp']) ?? toIsoInstant(legacyEvent['timestamp']) ?? toIsoInstant(legacyEvent['datetime']) ?? new Date().toISOString();

  // entityHints: the slug wins whenever the delivered payload carries one
  // (only the legacy shape guarantees this; the current Integration Platform
  // shape's `data.event.project` is a NUMERIC id). A numeric-only project id
  // becomes a non-resolving, provenance-only `project:<n>` hint — it matches
  // no resolver key (`resolveEntity`'s `SERVICE_KEYS` only reads `service:`),
  // so the incident degrades to an unattributed entity rather than a
  // fabricated `service:1`. This mirrors Coralogix's `subsystem:` provenance
  // hint.
  const slug = str(event, 'project_slug') ?? str(body, 'project_slug') ?? str(legacyEvent, 'project_slug');
  const entityHints: string[] = [];
  if (slug) {
    entityHints.push(`service:${slug}`);
  } else {
    const numericProject = event['project'] ?? body['project'];
    if (typeof numericProject === 'number' || typeof numericProject === 'string') {
      entityHints.push(`project:${numericProject}`);
    }
  }

  const level = str(event, 'level') ?? str(body, 'level');
  const culprit = str(event, 'culprit') ?? str(body, 'culprit');

  return {
    source: 'sentry',
    title,
    occurredAt,
    entityHints,
    // RAW provider string under `priority` — the same `severityHints`
    // vocabulary CloudWatch/Datadog/Coralogix already use. Bucketing it is
    // the provider's `severity()` job (via `sentrySeverity()`), not this one's.
    severityHints: {
      ...(level ? { priority: level } : {}),
    },
    rawSummary: culprit ? `${title} (culprit: ${culprit})` : title,
    // Deliberately NOT redacted (spec Assumptions) — unlike GitHub
    // secret-scanning payloads, a Sentry error's detail IS the incident's
    // investigative content, and every other automated trigger source in
    // this codebase already retains its raw payload unredacted.
    rawPayload: body,
  };
}

export function sentryTriggerSeverity(trigger: NormalizedTrigger): Severity {
  return toTimelineSeverity(sentrySeverity(trigger.severityHints.priority));
}

export const sentryProvider: TriggerProvider = {
  id: 'sentry',
  auth: { mode: 'ingest-token', secretRef: 'organization.triggerIngestTokenHash' },
  maxBodyBytes: 12 * 1024 * 1024,
  detects: (body) => isSentryWebhook(asRecord(body)),
  normalize: (body) => normalizeSentry(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: sentryTriggerSeverity,
  capabilities: () => ({ detection: true, identity: false, recovery: false, formBody: false, urlSlug: false }),
};
