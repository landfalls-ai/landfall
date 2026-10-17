// providers/grafana.provider.ts — the Grafana unified-alerting webhook
// `TriggerProvider` (pluggable-core US4, research.md R17).
//
// THE NEW ONE. `grafana` sat in `libs/triggers`' old four-value union as a
// preview-only source (`POST /o/:slug/triggers/grafana/normalize`) and was
// refused by the contracts enum precisely because it had no ingest path. R17's
// rule is that the single vocabulary never admits a source that cannot open an
// incident, so `grafana` enters the enum in the same change as this provider —
// reachable at `POST /triggers/grafana` through the generic route.
//
// PAYLOAD: Grafana's webhook contact point posts an Alertmanager-COMPATIBLE
// body (`receiver`, `status`, `alerts[]`, `groupLabels`, `commonLabels`,
// `commonAnnotations`, `externalURL`, `groupKey`) plus Grafana's own fields
// (`orgId`, `title`, `state`, `message`, `version: "1"`). The mapping mirrors
// `normalizeAlertmanager` field for field and takes Grafana's `title` when it
// has one; the severity table is the one `libs/triggers`' preview mapper has
// used for Grafana since feature 011 (`crit*` → SEV-1, `warn*` → SEV-2, else
// SEV-3), so the preview and the real path agree.
//
// AUTH: shared-header (`x-landfall-grafana-secret`), the Opsgenie /
// Alertmanager / Buzz "pattern A" — a Grafana contact point sends static
// headers but cannot sign a body. NO NEW DATABASE COLUMN: until a dedicated
// `grafanaWebhookSecretHash` exists (a migration this feature does not add),
// the secret the header must carry is the organization's existing trigger
// ingest token, resolved through the same SECURITY DEFINER lookup
// `IngestTokenGuard` uses. That is stated in `auth.secretRef` rather than
// hidden, and it is what gives Grafana a real ingest path today.

import type { IncidentLink } from '@landfall/contracts';
import { normalizeTriggerLinks, normalizeTriggerTags, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, contentHash, resolveEntityFromHints, str, toIsoInstant } from './shared';

/** The header a Grafana webhook contact point is configured to present. */
export const GRAFANA_SECRET_HEADER = 'x-landfall-grafana-secret';

/** 512 KB — the same bound every other public webhook route uses. */
export const GRAFANA_MAX_BODY_BYTES = 512 * 1024;

/**
 * A Grafana alerting webhook: an `alerts` array plus at least one of the
 * fields Grafana adds on top of the Alertmanager shape (`orgId`, or the
 * `title`/`state` pair). Deliberately requires a Grafana-only marker so an
 * Alertmanager version-4 batch is never mis-attributed here, and vice versa
 * (`isAlertmanagerWebhook` requires `version: "4"`, which Grafana never sends).
 */
export function isGrafanaWebhook(body: Record<string, unknown>): boolean {
  if (!Array.isArray(body['alerts'])) return false;
  if (body['version'] === '4') return false;
  return typeof body['orgId'] === 'number' || (typeof body['title'] === 'string' && typeof body['state'] === 'string');
}

/** A Grafana unified-alerting webhook body → {@link NormalizedTrigger}. Total: never throws. */
export function normalizeGrafana(body: Record<string, unknown>): NormalizedTrigger {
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
    'Grafana alert';
  // Grafana's own `title` is the rendered notification title (`[FIRING:1] …`);
  // the rule name is the more stable incident title, so it wins when present.
  const title = alertname !== 'Grafana alert' ? alertname : (str(body, 'title') ?? alertname);

  const service =
    str(commonLabels, 'service') ??
    str(groupLabels, 'service') ??
    str(commonLabels, 'job') ??
    str(groupLabels, 'job') ??
    str(firstAlertLabels, 'job') ??
    str(commonLabels, 'instance') ??
    str(firstAlertLabels, 'instance');

  const severity = str(commonLabels, 'severity') ?? str(groupLabels, 'severity') ?? str(firstAlertLabels, 'severity');

  const summary =
    str(commonAnnotations, 'summary') ??
    str(firstAlertAnnotations, 'summary') ??
    str(commonAnnotations, 'description') ??
    str(firstAlertAnnotations, 'description') ??
    str(body, 'message');

  const startsAt = toIsoInstant(firstAlert['startsAt']);
  const status = str(body, 'status');
  const groupKey = str(body, 'groupKey')?.trim();
  const externalURL = str(body, 'externalURL');
  // ATTACH identity: the group key when Grafana sends one, else the rule name
  // (stable across repeats of the same rule); REPLAY identity: a content hash,
  // explicitly NOT a provider id — Grafana's payload carries no delivery id.
  const id = groupKey ? `grafana:group:${groupKey}` : `grafana:rule:${contentHash([alertname, service ?? ''])}`;
  const links = grafanaLinks(body);
  // specs/20261017-oncall-routing-autopage (review 4): the labels as routing
  // tags, batch-level first, then the first alert's own.
  const routingTags = normalizeTriggerTags([...Object.entries(commonLabels), ...Object.entries(groupLabels), ...Object.entries(firstAlertLabels)]);

  return {
    source: 'grafana',
    title,
    occurredAt: startsAt ?? new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: severity ? { priority: severity } : {},
    rawSummary: summary ?? title,
    rawPayload: body,
    ...(links.length ? { links } : {}),
    ...(routingTags ? { tags: routingTags } : {}),
    externalRef: {
      system: 'grafana',
      id,
      deliveryId: contentHash([status ?? '', alertname, alerts.length, asRecord(alerts[0])['fingerprint'] ?? null, startsAt ?? null]),
      ...(externalURL ? { url: externalURL } : {}),
    },
    deliveryIdSource: 'derived',
    kind: status === 'resolved' ? 'recovery' : 'trigger',
  };
}

/**
 * specs/20260921-101054-war-room-chat-context (FR-026, research.md R10): the
 * links a Grafana alerting webhook carries — `runbook_url` (batch-level, then
 * per alert) as a `runbook` the investigator reads at run start, and each
 * alert's `dashboardURL`/`panelURL` as `dashboard` links the room header
 * shows. Through `normalizeTriggerLinks`: http(s) only, deduplicated, ≤ 10.
 */
export function grafanaLinks(body: Record<string, unknown>): IncidentLink[] {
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
    candidates.push({ kind: 'dashboard', url: alert['dashboardURL'], label: name ? `Dashboard: ${name}` : 'Dashboard' });
    candidates.push({ kind: 'dashboard', url: alert['panelURL'], label: name ? `Panel: ${name}` : 'Panel' });
  }
  return normalizeTriggerLinks(candidates);
}

/**
 * `crit*` → sev1, `warn*` → sev2, anything else (including absent) → sev3 —
 * the same table `libs/triggers`' `normalizeGrafana` preview mapper has always
 * used, so the two never disagree about what a Grafana `critical` means.
 */
export function grafanaTriggerSeverity(trigger: NormalizedTrigger): Severity {
  const raw = (trigger.severityHints.priority ?? '').trim().toLowerCase();
  if (raw.startsWith('crit')) return { severity: 'sev1', basis: `grafana severity=${raw}` };
  if (raw.startsWith('warn')) return { severity: 'sev2', basis: `grafana severity=${raw}` };
  if (raw.length === 0) return { severity: 'sev3', basis: 'grafana severity=unknown' };
  return { severity: 'sev3', basis: `grafana severity=${raw}` };
}

export const grafanaProvider: TriggerProvider = {
  id: 'grafana',
  auth: {
    mode: 'shared-header',
    // See the file header: the organization's ingest token, until a dedicated
    // column exists. The reference names the store, so the guard's resolver
    // table — not this file — decides how it is looked up.
    secretRef: 'organization.triggerIngestTokenHash',
    header: GRAFANA_SECRET_HEADER,
  },
  maxBodyBytes: GRAFANA_MAX_BODY_BYTES,
  detects: (body) => isGrafanaWebhook(asRecord(body)),
  normalize: (body) => normalizeGrafana(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: grafanaTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: false }),
};
