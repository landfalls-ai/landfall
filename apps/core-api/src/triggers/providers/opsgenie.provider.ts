// providers/opsgenie.provider.ts — the Opsgenie action-webhook `TriggerProvider`
// (pluggable-core US4). `normalizeOpsgenie` and its helpers (`opsgenieActionAt`,
// `firstTag`, `opsgenieSeverity`) are moved verbatim out of `../normalize.ts`
// (story #207, task #383); `toOpsgenieTrigger` out of `../triggers.service.ts`;
// the severity arm is the `opsgenie` branch of `../resolve.ts`'s
// `resolveSeverity`; the auth shape and cap are `../opsgenie-webhook.guard.ts`'s
// and `../opsgenie-body-limit.ts`'s.

import { normalizeTriggerTags, tagEntriesFromStrings, type NormalizedTrigger, type Severity, type TriggerProvider } from '@landfall/triggers';
import type { NormalizedOpsgenieAction } from '../triggers.types';
import { asRecord, resolveEntityFromHints, str, toIsoInstant } from './shared';

/** The header Opsgenie is configured to present on every delivery. */
export const OPSGENIE_SECRET_HEADER = 'x-landfall-opsgenie-secret';

/** 512 KB — see `../opsgenie-body-limit.ts` for why it is not tighter. */
export const OPSGENIE_MAX_BODY_BYTES = 512 * 1024;

/**
 * An Opsgenie action webhook payload → {@link NormalizedOpsgenieAction}
 * (story #207, task #383).
 *
 * "MAP, NEVER INTERPRET" — the same convention the normalizers in
 * `@landfall/triggers` follow, and here it is load-bearing rather than stylistic.
 * This function sits directly behind a PUBLIC endpoint, so its input is fully
 * attacker-controlled: every field is read defensively, nothing is trusted to be
 * present or to be the type Opsgenie documents, and NOTHING THROWS. A throw here
 * would turn a malformed body into a 5xx, which both hands Opsgenie a reason to
 * retry the delivery forever and tells an unauthenticated prober that they found
 * an edge the parser dislikes. Missing fields degrade to placeholders instead —
 * a policy the other normalizers already set.
 *
 * It is deliberately NOT reachable from the shared surface's structural
 * detection (`detects` below is only consulted when a body arrives with no
 * provider named): the Opsgenie controller calls it directly, having already
 * authenticated the delivery and resolved the tenant from the presented secret.
 */
export function normalizeOpsgenie(
  payload: Record<string, unknown>,
  receivedAt: string,
): NormalizedOpsgenieAction {
  const p = payload ?? {};
  const alert = asRecord(p['alert']);
  const source = str(alert, 'source');
  const opsgenieTime = opsgenieActionAt(alert, p);
  // 195-paging-sync (M6): top-level `username` first (what Opsgenie's action
  // webhook documents), `alert.username` as a defensive fallback — same
  // preference-order discipline `opsgenieActionAt` already uses.
  const actor = str(p, 'username') ?? str(alert, 'username');

  return {
    // Verbatim — see the field docs on NormalizedOpsgenieAction for why this
    // function does not get to decide which action values are "recognized".
    action: str(p, 'action') ?? '',
    opsgenieAlertId: str(alert, 'alertId') ?? '',
    title: str(alert, 'message') ?? 'Opsgenie alert',
    entity: firstTag(alert) ?? source ?? 'unknown',
    severity: opsgenieSeverity(str(alert, 'priority')),
    signal: source ?? 'opsgenie-alert',
    receivedAt,
    actionAt: opsgenieTime ?? receivedAt,
    actionAtSource: opsgenieTime ? 'opsgenie' : 'receipt',
    ...(actor ? { actor } : {}),
    // The SAME object, not a copy or a subset: a later reader (the timeline's
    // provenance, a postmortem, a human debugging a mis-mapping) must be able to
    // see exactly what Opsgenie sent, including the fields mapped above and the
    // many that are not.
    raw: p,
  };
}

/**
 * Opsgenie's own timestamp for this action as an ISO-8601 string, or
 * `undefined` when the payload carries nothing usable.
 *
 * ── WHY A CHAIN AND NOT ONE FIELD ────────────────────────────────────────────
 * Opsgenie's action-webhook payload is Opsgenie's, and its shape has varied:
 * the alert object commonly carries `updatedAt` (when this action changed the
 * alert) and `createdAt` (when the alert first fired), and some payload
 * versions repeat them at the top level. `updatedAt` is preferred because THIS
 * action is what last updated the alert; `createdAt` is the honest second
 * choice, since for a `Create` they coincide and for an Ack/Close it is at
 * least a stable alert-scoped value rather than a moving one.
 *
 * ── WHY THE UNIT IS DETECTED AND NOT ASSUMED ─────────────────────────────────
 * See `shared.ts`'s `fromEpoch`: Opsgenie's widely-documented payload uses
 * epoch MICROSECONDS (e.g. 1499783377974000); other versions and other tools
 * emit seconds, milliseconds, or ISO-8601 strings. Magnitude decides.
 *
 * Anything that does not resolve to a finite, real date returns `undefined`
 * rather than a placeholder — the caller's fallback is receipt time, and it
 * marks that it fell back, so a bad value never masquerades as Opsgenie's.
 */
function opsgenieActionAt(
  alert: Record<string, unknown>,
  payload: Record<string, unknown>,
): string | undefined {
  // Preference order, most-specific first. `alert.*` before the top-level
  // repeats, because the nested pair is the one every documented payload has.
  const candidates = [
    alert['updatedAt'],
    alert['createdAt'],
    payload['updatedAt'],
    payload['createdAt'],
  ];

  for (const candidate of candidates) {
    const iso = toIsoInstant(candidate);
    if (iso !== undefined) return iso;
  }
  return undefined;
}

/**
 * First usable entity hint from `alert.tags`.
 *
 * Mirrors `normalizeDatadog`'s `scope || host || aggregation_key` fallback
 * chain in `@landfall/triggers`: take the first thing present, do not try to
 * rank them. Opsgenie tags are free-form strings, so the caller's `service:x`
 * convention survives to entity resolution while a bare `prod` simply does not
 * resolve — which is the honest outcome, not a reason to guess.
 */
function firstTag(alert: Record<string, unknown>): string | undefined {
  const tags = Array.isArray(alert['tags']) ? (alert['tags'] as unknown[]) : [];
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.trim().length > 0) {
      return tag.trim();
    }
  }
  return undefined;
}

/**
 * Opsgenie priority (`P1`..`P5`) → severity bucket.
 *
 * `P1→SEV-1, P2→SEV-2, P3/P4/P5→SEV-3` per data-model.md, matching the
 * three-bucket convention the Datadog/Coralogix normalizers already use. Note
 * the floor: an absent, unparseable or out-of-range priority becomes `SEV-3`,
 * never nothing. A delivery that reaches this function has already proved it
 * holds the tenant's webhook secret, so "Opsgenie paged someone about this" is
 * established even when the priority field is not — and `SEV-3` is the same
 * default the sibling normalizers give an alert whose priority they cannot read.
 */
function opsgenieSeverity(priority: string | undefined): string {
  switch (priority?.trim().toUpperCase()) {
    case 'P1':
      return 'SEV-1';
    case 'P2':
      return 'SEV-2';
    default:
      // P3/P4/P5, and anything Opsgenie invents or an attacker supplies.
      return 'SEV-3';
  }
}

/**
 * A {@link NormalizedOpsgenieAction} → the {@link NormalizedTrigger} the shared
 * `ingest` core consumes (story #207, task #390). Deliberately a translation
 * and nothing more: the normalizer already decided the entity, the severity
 * bucket and the title, and this only re-expresses them in the vocabulary
 * `resolveTrigger` reads — `severityHints.priority` carries the bucket, the
 * way the `pagerduty` arm translates `pdSeverity`'s.
 *
 * `occurredAt` is when LANDFALL received the delivery, not when the underlying
 * condition started: Opsgenie's action payload does not carry the alert's
 * `createdAt`, and inventing a more precise-looking timestamp than we have
 * would be a false claim on a timeline whose whole contract is provenance.
 */
export function toOpsgenieTrigger(
  normalized: NormalizedOpsgenieAction,
): NormalizedTrigger {
  // specs/20261017-oncall-routing-autopage (review 4): `alert.tags` as routing tags.
  const tags = normalizeTriggerTags(tagEntriesFromStrings(asRecord(normalized.raw?.['alert'])['tags']));
  return {
    source: 'opsgenie',
    title: normalized.title,
    occurredAt: normalized.receivedAt,
    // One hint, verbatim: `service:checkout-service` resolves to that service,
    // while a bare tag like `prod` deliberately does not resolve to anything —
    // the honest outcome the normalizer's own header calls out.
    entityHints: [normalized.entity],
    severityHints: { priority: normalized.severity },
    rawSummary: `Opsgenie alert (${normalized.signal}): ${normalized.title}`,
    rawPayload: normalized.raw,
    ...(tags ? { tags } : {}),
  };
}

/**
 * `normalizeOpsgenie` has ALREADY bucketed `alert.priority` (`P1`..`P5`) into
 * `SEV-1`..`SEV-3`, and that function is the single home of that table —
 * re-deriving it from the raw priority here would be a second copy free to
 * drift from the first. So this only translates vocabularies (`SEV-2` →
 * `sev2`), which is exactly what the `pagerduty` arm does with `pdSeverity`'s
 * output.
 */
export function opsgenieTriggerSeverity(trigger: NormalizedTrigger): Severity {
  const priority = trigger.severityHints.priority;
  // `[1-3]`, not `[1-4]`: `normalizeOpsgenie` buckets P1..P5 into SEV-1..SEV-3
  // and emits nothing else, so a fourth alternative would only ever be a dead
  // branch pretending this arm knows a vocabulary the normalizer never speaks.
  const bucket = /^sev-([1-3])$/i.exec((priority ?? '').trim());
  if (bucket) {
    return {
      severity: `sev${bucket[1]}`,
      basis: `opsgenie priority=${priority}`,
    };
  }
  // Unreachable while `normalizeOpsgenie` owns the mapping (it always returns
  // one of the three buckets), and deliberately still here: an unmapped value
  // must degrade to the same `sev3` floor the normalizer uses, never inherit
  // another source's basis string.
  return { severity: 'sev3', basis: 'opsgenie default (unmapped priority)' };
}

/** An Opsgenie action delivery: an `action` string and an `alert` object. */
export function isOpsgenieAction(body: Record<string, unknown>): boolean {
  return typeof body['action'] === 'string' && typeof asRecord(body['alert'])['alertId'] === 'string';
}

export const opsgenieProvider: TriggerProvider = {
  id: 'opsgenie',
  auth: {
    mode: 'shared-header',
    secretRef: 'organization.opsgenieWebhookSecretHash',
    header: OPSGENIE_SECRET_HEADER,
  },
  maxBodyBytes: OPSGENIE_MAX_BODY_BYTES,
  detects: (body) => isOpsgenieAction(asRecord(body)),
  normalize: (body, receivedAt) => toOpsgenieTrigger(normalizeOpsgenie(asRecord(body), receivedAt.toISOString())),
  resolveEntity: resolveEntityFromHints,
  severity: opsgenieTriggerSeverity,
  capabilities: () => ({ detection: true, identity: false, recovery: false, formBody: false, urlSlug: false }),
};
