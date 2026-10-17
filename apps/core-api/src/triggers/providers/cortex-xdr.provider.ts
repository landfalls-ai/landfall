// providers/cortex-xdr.provider.ts — the Palo Alto Cortex XDR incident-
// notification webhook `TriggerProvider` (641-cortex-xdr-integration, epic
// #641, issue #647). Authenticated via `hmac-sha256` mode (research.md
// Decision 7, senior-review M4/M5 correction) — NOT the shared ingest-token
// surface CloudWatch/Datadog/Coralogix/Sentry/Grafana/Remote use. This is a
// deliberate departure from the original design, which would have collided
// with Datadog's own detector (`isDatadogWebhook` matches any body carrying a
// `tags` array, and Cortex XDR incidents carry `tags`/`original_tags`): an
// HMAC-authenticated provider is resolved by its URL path
// (`/triggers/cortex-xdr/:slug`) and verified against its own per-tenant
// secret BEFORE `detects()` is ever consulted, so it is never field-sniffed
// against another provider's shape at all — see
// `trigger-webhook.guard.ts`'s `verifyTenantHmacCortexXdr`.

import {
  cortexXdrSeverity,
  normalizeTriggerTags,
  tagEntriesFromStrings,
  type NormalizedTrigger,
  type Severity,
  type TriggerProvider,
} from '@landfall/triggers';
import { asRecord, contentHash, resolveEntityFromHints, str, toIsoInstant, toTimelineSeverity } from './shared';
import { CORTEX_XDR_SIGNATURE_HEADER } from '@landfall/triggers';

/** Cortex XDR incident `status` values that mean the incident is closed
 * (research.md Decision 4) — confirm the exact literal set against a real
 * webhook delivery per the owed live-verification item (plan.md T045). */
const RESOLVED_STATUS_PATTERN = /^(resolved|closed)/i;

function isResolvedStatus(status: string | undefined): boolean {
  return typeof status === 'string' && RESOLVED_STATUS_PATTERN.test(status.trim());
}

/**
 * Structural recognition of a Cortex XDR incident-notification body: a
 * required `incident_id` marker plus an epoch-ms `creation_time`.
 *
 * DEFENSE-IN-DEPTH ONLY, NOT COLLISION-AVOIDANCE (M4/M5): this provider is
 * on its own `hmac-sha256` auth mode, resolved by URL path and verified
 * against its own secret before this function is ever called — it is never
 * evaluated against another provider's payload, and no other provider is
 * ever evaluated against this one's. The two-field check exists only to
 * refuse a malformed/wrong body that happens to carry an `incident_id`-named
 * field after signature verification has already succeeded.
 */
export function isCortexXdrWebhook(body: Record<string, unknown>): boolean {
  const incidentId = body['incident_id'];
  const hasIncidentId = typeof incidentId === 'string' || typeof incidentId === 'number';
  const creationTime = body['creation_time'];
  const hasCreationTime = typeof creationTime === 'number';
  return hasIncidentId && hasCreationTime;
}

/** A network/file artifact entry's best-effort entity hint. */
function artifactHints(body: Record<string, unknown>): string[] {
  const hints: string[] = [];
  const networkArtifacts = Array.isArray(body['network_artifacts']) ? (body['network_artifacts'] as unknown[]) : [];
  for (const raw of networkArtifacts) {
    const artifact = asRecord(raw);
    const ip = str(artifact, 'network_remote_ip');
    if (ip) hints.push(`ip:${ip}`);
  }
  const fileArtifacts = Array.isArray(body['file_artifacts']) ? (body['file_artifacts'] as unknown[]) : [];
  for (const raw of fileArtifacts) {
    const artifact = asRecord(raw);
    const sha256 = str(artifact, 'file_sha256');
    if (sha256) hints.push(`sha256:${sha256}`);
  }
  return hints;
}

export function normalizeCortexXdr(body: Record<string, unknown>): NormalizedTrigger {
  const incidentId = body['incident_id'];
  const title = str(body, 'name') ?? str(body, 'incident_name') ?? `Cortex XDR incident ${String(incidentId)}`;
  const occurredAt = toIsoInstant(body['creation_time']) ?? new Date().toISOString();

  const alertSources = Array.isArray(body['alert_sources'])
    ? (body['alert_sources'] as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const entityHints = [...alertSources, ...artifactHints(body)];

  const severity = str(body, 'severity');
  const status = str(body, 'status');
  const description = str(body, 'description');
  const alertCount = body['alert_count'];
  const assignedUserMail = str(body, 'assigned_user_mail');
  const xdrUrl = str(body, 'xdr_url');
  const modificationTime = body['modification_time'];

  const summaryDetails: string[] = [];
  if (typeof alertCount === 'number') summaryDetails.push(`${alertCount} alert(s)`);
  if (assignedUserMail) summaryDetails.push(`assigned: ${assignedUserMail}`);
  const rawSummary =
    description ?? (summaryDetails.length > 0 ? `${title} (${summaryDetails.join(', ')})` : title);

  // research.md Decision 10/S5: `deliveryId` is a DERIVED content hash, a
  // per-delivery nonce rather than a stable replay key — deliberate, not
  // incidental. The attach-by-identity guarantee (FR-010) is carried
  // entirely by `externalRef.id` below, which is stable across every
  // delivery for the same `incident_id`.
  const deliveryId = contentHash([status ?? '', severity ?? '', modificationTime ?? '', alertCount ?? '']);
  // specs/20261017-oncall-routing-autopage (review 4): `tags`, then `original_tags`, as routing tags.
  const tags = normalizeTriggerTags([...tagEntriesFromStrings(body['tags']), ...tagEntriesFromStrings(body['original_tags'])]);

  return {
    source: 'cortex-xdr',
    title,
    occurredAt,
    entityHints,
    severityHints: {
      ...(severity ? { priority: severity } : {}),
      ...(status ? { state: status } : {}),
    },
    rawSummary,
    // Deliberately NOT redacted — matches every other automated source in
    // this codebase; the incident detail IS the investigative content.
    rawPayload: body,
    externalRef: {
      system: 'cortex-xdr',
      id: `cortex-xdr:incident:${String(incidentId)}`,
      deliveryId,
      // S4: a click-through link back into Cortex XDR, matching
      // datadog.provider.ts's `link` -> `externalRef.url` mapping.
      ...(xdrUrl ? { url: xdrUrl } : {}),
    },
    deliveryIdSource: 'derived',
    kind: isResolvedStatus(status) ? 'recovery' : 'trigger',
    ...(tags ? { tags } : {}),
  };
}

export function cortexXdrTriggerSeverity(trigger: NormalizedTrigger): Severity {
  return toTimelineSeverity(cortexXdrSeverity(trigger.severityHints.priority));
}

export const cortexXdrProvider: TriggerProvider = {
  id: 'cortex-xdr',
  auth: {
    mode: 'hmac-sha256',
    // Per-tenant: every `webhookSecret` on the tenant's Cortex XDR
    // connections (feature 046 allows several), resolved through
    // `CortexXdrWebhookSecrets`' 60s cache — mirrors
    // `pagerdutyProvider`'s `integration:pagerduty.webhookSecret` shape
    // exactly, one integration id later.
    secretRef: 'integration:cortex-xdr.webhookSecret',
    signatureHeader: CORTEX_XDR_SIGNATURE_HEADER,
    scheme: 'cortex-xdr-sha256',
    tenantFrom: 'url-slug',
  },
  // Cortex XDR incident payloads with artifact enrichment can be sizeable —
  // matches sentryProvider's own generous cap for a similarly-shaped source.
  maxBodyBytes: 12 * 1024 * 1024,
  detects: (body) => isCortexXdrWebhook(asRecord(body)),
  normalize: (body) => normalizeCortexXdr(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: cortexXdrTriggerSeverity,
  // `identity: true`/`recovery: true` (unlike sentryProvider, which has
  // neither) because Cortex XDR's webhook carries a stable `incident_id` and
  // a `status` that can indicate resolution — matching datadogProvider's
  // capability declaration, the closest analogue. `urlSlug: true` because
  // this provider's tenant is resolved from the URL slug, the same as
  // pagerdutyProvider.
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: true }),
};
