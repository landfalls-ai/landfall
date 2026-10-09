// providers/coralogix.provider.ts — the Coralogix outbound-webhook
// `TriggerProvider` (pluggable-core US4). `CORALOGIX_MARKER_FIELDS`,
// `isCoralogixWebhook` and `normalizeCoralogix` are moved verbatim out of
// `../normalize.ts` (story #412 / task #413); the severity arm is the
// `coralogix` branch of `../resolve.ts`'s `resolveSeverity`.

import { coralogixSeverity, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import { asRecord, resolveEntityFromHints, str, toTimelineSeverity } from './shared';

/**
 * Field names that mean "this body came from a Coralogix alert webhook".
 *
 * DELIBERATELY THE NARROW SUBSET of the fields {@link normalizeCoralogix}
 * actually reads. Coralogix's outbound webhook body is a CUSTOMER-EDITED
 * template, so the field set varies, and the tempting fix — accept anything
 * carrying `name`, `severity`, `entity`, `query` or `metricName` — is the wrong
 * one. Those five are generic enough to appear in an unrelated system's payload,
 * and this discriminator sits at the end of a chain whose final `else` is a 422.
 * Widening it does not make Landfall accept more Coralogix alerts; it makes
 * Landfall accept NON-Coralogix garbage and stamp `source: 'coralogix'` on it,
 * turning a loud, correct rejection into a quiet, wrong incident.
 *
 * So recognition requires at least one field that is Coralogix-shaped on its own
 * — the alert's own name, its application/subsystem pair, or Coralogix's
 * underscore-cased severity/query spellings. A customer who strips ALL of these
 * from their template gets a 422 telling them the body was not recognized, which
 * is both true and fixable from the documented template (task #416); the
 * alternative failure — a silently mis-attributed incident — is neither.
 */
const CORALOGIX_MARKER_FIELDS = [
  'alertName',
  'alert_severity',
  'applicationName',
  'subsystemName',
  'logQuery',
] as const;

/** A Coralogix alert is recognized by any one of its distinctive field names. */
export function isCoralogixWebhook(body: Record<string, unknown>): boolean {
  return CORALOGIX_MARKER_FIELDS.some((field) => {
    const value = body[field];
    return typeof value === 'string' && value.trim().length > 0;
  });
}

/**
 * A Coralogix outbound-webhook body → {@link NormalizedTrigger} (story #412,
 * task #413).
 *
 * The field mapping is PORTED from `@landfall/triggers`' `normalizeCoralogix`
 * (`alertName`/`name` → title, `applicationName`/`subsystemName`/`entity` →
 * entity, `query`/`logQuery`/`metricName` → signal) rather than re-derived, per
 * that story's explicit constraint. Only the OUTPUT SHAPE differs: that function
 * returns feature 011's `CanonicalTrigger` for the session-authenticated preview
 * dispatcher, while `TriggersService.ingestAutomated` — the real, token-
 * authenticated ingest path — consumes this `NormalizedTrigger`. The two are
 * genuinely different types, not two names for one thing.
 *
 * `service:` on the entity hint is what makes the mapping land: `resolveEntity`
 * already looks for that prefix (its `SERVICE_KEYS`), so a Coralogix application
 * name resolves through the SAME rule PagerDuty's service summary does, and no
 * resolution rule had to learn what Coralogix is.
 *
 * `occurredAt` is receipt time, matching `normalizeDatadog` exactly. Coralogix's
 * template CAN carry an alert timestamp, but which placeholder spells it is not
 * settled by story #412's field list, and inventing a field name here would
 * create a template requirement the documented template (task #416) does not
 * state — a mismatch that fails silently, since an absent field just degrades to
 * this same fallback. Receipt time is the honest floor until the template names
 * one.
 */
export function normalizeCoralogix(body: Record<string, unknown>): NormalizedTrigger {
  const title = str(body, 'alertName') ?? str(body, 'name') ?? 'Coralogix alert';
  const application = str(body, 'applicationName');
  const subsystem = str(body, 'subsystemName');
  const entity = str(body, 'entity');
  const signal =
    str(body, 'query') ?? str(body, 'logQuery') ?? str(body, 'metricName');
  const severity = str(body, 'severity') ?? str(body, 'alert_severity');

  // Same precedence as the ported mapping: application, else subsystem, else a
  // bare `entity`. Whichever wins becomes the `service:` hint the resolver reads.
  const service = application ?? subsystem ?? entity;

  const entityHints: string[] = [];
  if (service) {
    entityHints.push(`service:${service}`);
  }
  // Carried for provenance when it is not already the service hint — it does not
  // match any resolver key, exactly like most of Datadog's raw tags.
  if (subsystem && subsystem !== service) {
    entityHints.push(`subsystem:${subsystem}`);
  }

  return {
    source: 'coralogix',
    title,
    occurredAt: new Date().toISOString(),
    entityHints,
    // The same `severityHints` vocabulary CloudWatch and Datadog already use —
    // the RAW provider string under `priority`, the metric name under `metric`.
    // Bucketing it is the provider's `severity()` job, not this function's.
    severityHints: {
      ...(severity ? { priority: severity } : {}),
      ...(str(body, 'metricName') ? { metric: str(body, 'metricName') } : {}),
    },
    rawSummary: signal ? `${title} (signal: ${signal})` : title,
    rawPayload: body,
  };
}

/**
 * The mapping table lives in `@landfall/triggers` (`coralogixSeverity`) so the
 * pure fixture-tested normalizer and this resolution path can never disagree
 * about what `critical` means; this is vocabulary translation only
 * (`SEV-2` → `sev2`).
 */
export function coralogixTriggerSeverity(trigger: NormalizedTrigger): Severity {
  return toTimelineSeverity(coralogixSeverity(trigger.severityHints.priority));
}

export const coralogixProvider: TriggerProvider = {
  id: 'coralogix',
  auth: { mode: 'ingest-token', secretRef: 'organization.triggerIngestTokenHash' },
  maxBodyBytes: 12 * 1024 * 1024,
  detects: (body) => isCoralogixWebhook(asRecord(body)),
  normalize: (body) => normalizeCoralogix(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: coralogixTriggerSeverity,
  capabilities: () => ({ detection: true, identity: false, recovery: false, formBody: false, urlSlug: false }),
};
