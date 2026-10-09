// providers/pagerduty.provider.ts — the PagerDuty Webhooks v3 `TriggerProvider`
// (pluggable-core US4). `normalizePagerDutyTrigger` is moved verbatim out of
// `../normalize.ts` (story #206, task #238); the severity arm is the
// `pagerduty` branch of `../resolve.ts`'s `resolveSeverity`; the auth shape and
// body cap are `../pagerduty-signature.guard.ts`'s and
// `../pagerduty-body-limit.ts`'s.

import { UnprocessableEntityException } from '@nestjs/common';
import {
  PD_SIGNATURE_HEADER,
  normalizePagerDuty,
  parsePdWebhookEnvelope,
  pdSeverity,
  pdTriggerLinks,
  type NormalizedTrigger,
  type PdWebhookEvent,
  type Severity,
  type TriggerProvider,
} from '@landfall/triggers';
import { asRecord, resolveEntityFromHints, toTimelineSeverity } from './shared';

/**
 * Hard cap on the bytes the PagerDuty route reads from an unauthenticated
 * request. PagerDuty v3 payloads are a few KB; 512 KB leaves generous headroom
 * while keeping the pre-authentication memory cost bounded. The route-scoped
 * parser (`../pagerduty-body-limit.ts`) is the bound that binds first; the
 * guard's own read is the backstop for a body no parser handled.
 */
export const PD_MAX_BODY_BYTES = 512 * 1024;

/**
 * A verified PagerDuty Webhooks v3 event → the gateway's {@link
 * NormalizedTrigger} (story #206, task #238).
 *
 * This is the SECOND hop of the mapping and it is deliberately dumb: everything
 * judgemental (which field means severity, what the entity is called) already
 * happened in the pure `@landfall/triggers` normalizer, which is the one that is
 * fixture-tested. All this does is re-express the canonical trigger in the shape
 * `resolveTrigger`/`TriggersService.ingest` already consume, so a PagerDuty page
 * seeds an incident through the SAME path as every other trigger rather than
 * growing a second way to open a room.
 *
 * Note the `entityHints` form: `service:<name>` is exactly what `resolveEntity`
 * already looks for, so no resolution rule had to learn about PagerDuty.
 */
export function normalizePagerDutyTrigger(event: PdWebhookEvent): NormalizedTrigger {
  const canonical = normalizePagerDuty(event, new Date().toISOString());
  const { data } = event;
  const service = data.serviceSummary ?? data.serviceId;
  // specs/20260921-101054-war-room-chat-context (FR-026): the incident's own
  // `links[]`, classified by the pure lib parser; absent when PagerDuty sent none.
  const links = pdTriggerLinks(data);
  return {
    source: 'pagerduty',
    ...(links.length ? { links } : {}),
    title: canonical.title,
    occurredAt: event.occurredAt || new Date().toISOString(),
    entityHints: service ? [`service:${service}`] : [],
    severityHints: {
      ...(data.priority ? { priority: data.priority } : {}),
      ...(data.urgency ? { state: data.urgency } : {}),
    },
    rawSummary: data.escalationPolicySummary
      ? `${canonical.title} (escalation policy: ${data.escalationPolicySummary})`
      : canonical.title,
    rawPayload: canonical.raw,
  };
}

/** Is this body a PagerDuty v3 envelope (any event type, supported or not)? */
export function isPagerDutyEnvelope(body: unknown): boolean {
  return parsePdWebhookEnvelope(body) !== null;
}

/**
 * The mapping itself lives in `@landfall/triggers` (`pdSeverity`) so the pure
 * fixture tests and this resolution path can never disagree about what a `P2`
 * means; only the vocabulary differs — the canonical trigger says `SEV-2`, the
 * timeline says `sev2`.
 */
export function pagerdutyTriggerSeverity(trigger: NormalizedTrigger): Severity {
  const { priority, state } = trigger.severityHints;
  return toTimelineSeverity(
    pdSeverity({
      id: '',
      ...(priority ? { priority } : {}),
      ...(state ? { urgency: state } : {}),
    }),
  );
}

export const pagerdutyProvider: TriggerProvider = {
  id: 'pagerduty',
  auth: {
    mode: 'hmac-sha256',
    // Per-tenant: every `webhookSecret` on the tenant's PagerDuty connections
    // (feature 046 allows several), resolved through `PagerDutyWebhookSecrets`'
    // 60 s cache — the cache is part of the threat model, not an optimization.
    secretRef: 'integration:pagerduty.webhookSecret',
    signatureHeader: PD_SIGNATURE_HEADER,
    scheme: 'pagerduty-v1',
    tenantFrom: 'url-slug',
  },
  maxBodyBytes: PD_MAX_BODY_BYTES,
  detects: (body) => isPagerDutyEnvelope(asRecord(body)),
  normalize: (body) => {
    // PagerDuty is the one source whose payload is an ENVELOPE rather than a
    // flat alert body, so it is validated before mapping: an unrecognizable
    // envelope is rejected outright, because "PagerDuty incident undefined" is
    // a plausible-looking wrong answer rather than a missing one.
    const parsed = parsePdWebhookEnvelope(asRecord(body));
    if (parsed === null || 'unsupported' in parsed) {
      throw new UnprocessableEntityException('Unrecognized or unsupported PagerDuty Webhooks v3 payload');
    }
    return normalizePagerDutyTrigger(parsed);
  },
  resolveEntity: resolveEntityFromHints,
  severity: pagerdutyTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: true }),
};
