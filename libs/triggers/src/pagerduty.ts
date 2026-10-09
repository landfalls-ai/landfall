// pagerduty.ts — the PURE half of PagerDuty Webhooks v3 inbound (tasks #237/#238,
// story #206). Envelope parsing, signature verification, replay identity and the
// canonical-trigger mapping all live here so the whole trust boundary is
// jest-testable with no HTTP, no database and no clock of its own.
//
// The posture mirrors feature 040's SNS ingest (`libs/self-monitoring`), because
// this is the same class of surface: a PUBLIC, unauthenticated-by-URL,
// INCIDENT-CREATING endpoint. Two things carry over unchanged, and both are
// load-bearing:
//
//   1. THE REJECTION IS REASON-FREE AND BYTE-IDENTICAL. Every failure below
//      returns the same `{ ok: false }` shape with a reason meant for the AUDIT
//      LOG only. Telling a caller "bad signature" versus "unknown organization"
//      hands them an oracle for enumerating our customers one slug at a time.
//   2. CHECKS RUN COST-ASCENDING. Everything in this file is in-process string
//      and crypto work with no I/O whatsoever, so a flood is rejected before the
//      caller's request reaches a secret store or the database.
//
// WHERE THIS DIFFERS FROM SNS, DELIBERATELY: an SNS message is signed by AWS with
// a public key anyone can fetch, so feature 040 needs a topic-ARN pin on top of
// the signature to prove the message was published on OUR topic. PagerDuty signs
// with a SHARED SECRET issued per webhook subscription, so possession of the
// secret already proves both origin and destination — there is no second pin to
// add, and the per-tenant secret IS the tenant binding.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncidentLink } from '@landfall/contracts';
import { normalizeTriggerLinks } from './provider';
import type { CanonicalTrigger } from './types';

/** The header PagerDuty signs every v3 delivery with (lower-cased). */
export const PD_SIGNATURE_HEADER = 'x-pagerduty-signature';

/** The only signature scheme PagerDuty v3 emits today. */
export const PD_SIGNATURE_VERSION = 'v1';

/**
 * Hard cap on signatures parsed out of one header.
 *
 * PagerDuty sends more than one only while a subscription's secret is being
 * rotated (old + new), so the real count is 1-2. The cap exists because the
 * header is attacker-controlled: without it, a single request carrying ten
 * thousand `v1=` values would buy an unauthenticated caller ten thousand HMAC
 * computations per delivery.
 */
export const MAX_SIGNATURES = 8;

/** The PagerDuty v3 event types this feature understands. */
export const PD_EVENT_TYPES = {
  TRIGGERED: 'incident.triggered',
  ESCALATED: 'incident.escalated',
  RESOLVED: 'incident.resolved',
} as const;

export type PdEventType = (typeof PD_EVENT_TYPES)[keyof typeof PD_EVENT_TYPES];

const HANDLED_EVENT_TYPES: ReadonlySet<string> = new Set(Object.values(PD_EVENT_TYPES));

/**
 * The dotted timeline vocabulary this feature appends to an ALREADY-LINKED
 * incident. Two new types, and no more: `incident.triggered` (feature 002's own
 * event, with an additive `externalRef`) is what opens the room, so the only
 * facts left without a home are "PagerDuty escalated this" and "PagerDuty
 * resolved its own incident".
 *
 * `pagerduty.resolved` is EMPHATICALLY NOT a `status.changed`. PagerDuty
 * resolving its incident is a fact about PagerDuty, not a decision about
 * Landfall's — a human still closes the war room (Principle V). Feature 040 drew
 * exactly this line for `selfmon.alert.recovered`.
 */
export const PAGERDUTY_EVENT_TYPES = {
  ESCALATED: 'pagerduty.escalated',
  RESOLVED: 'pagerduty.resolved',
} as const;

export type PagerDutyEventType =
  (typeof PAGERDUTY_EVENT_TYPES)[keyof typeof PAGERDUTY_EVENT_TYPES];

/**
 * A reference back to the external system that produced a timeline event.
 *
 * `id` is the identity a follow-up delivery is ATTACHED by (the PagerDuty
 * incident id); `deliveryId` is the identity a replay is REJECTED by (the
 * PagerDuty event id, which is stable across PagerDuty's own retries of one
 * delivery). Conflating the two is the bug this shape exists to prevent: dedup
 * on the incident id would drop every legitimate follow-up, and attach on the
 * event id would open a new room for every retry.
 */
export interface ExternalRef {
  system: 'pagerduty';
  id: string;
  deliveryId: string;
  url?: string;
}

/** The validated slice of a PagerDuty v3 webhook envelope. */
export interface PdWebhookEvent {
  /** `event.id` — unique per event, REUSED across PagerDuty's delivery retries. */
  id: string;
  eventType: PdEventType;
  occurredAt: string;
  /** `event.data` — the incident resource. */
  data: PdIncidentData;
  /**
   * `event.agent` — PagerDuty's own `user_reference` naming who/what performed
   * this action (195-paging-sync, senior design review finding M7). `undefined`
   * when PD sends none. Used ONLY for the inbound self-authored-echo comparison
   * against a tenant's stored `writeAsUserId` — an id comparison, never an
   * email one (PD's real `agent` carries no email at all).
   */
  agent?: { id: string; type: string };
}

/** The slice of `event.data` this feature reads (all fields optional but `id`). */
export interface PdIncidentData {
  id: string;
  title?: string;
  htmlUrl?: string;
  number?: number;
  status?: string;
  urgency?: string;
  /** `priority.summary`, e.g. `P1`. Absent when the incident has no priority. */
  priority?: string;
  serviceId?: string;
  serviceSummary?: string;
  escalationPolicySummary?: string;
  /**
   * `data.links[]` — the `{href, text}` link objects PagerDuty attaches to an
   * incident (specs/20260921-101054-war-room-chat-context, FR-026). Kept as
   * PagerDuty sends them; {@link pdTriggerLinks} classifies them.
   */
  links?: PdLink[];
}

/** One PagerDuty incident link, as delivered: `href` is the URL, `text` its caption. */
export interface PdLink {
  href: string;
  text?: string;
}

/** Why a delivery was refused. AUDIT LOG ONLY — never in a response body. */
export type PdRejectionReason =
  | 'missing_signature'
  | 'malformed_signature'
  | 'malformed_body'
  | 'unsupported_event_type'
  | 'not_configured'
  | 'signature_invalid';

export type PdVerification = { ok: true } | { ok: false; reason: PdRejectionReason };

// --- Signatures --------------------------------------------------------------

/**
 * Parse the `X-PagerDuty-Signature` header into its `v1` signatures.
 *
 * The header is a comma-separated list of `<version>=<hex>` pairs, and MORE THAN
 * ONE IS NORMAL: during a secret rotation PagerDuty signs with both the old and
 * the new secret so neither endpoint breaks mid-rotation. Unknown versions are
 * skipped rather than rejected — a future `v2=` alongside a `v1=` we can still
 * check must not take the endpoint down.
 */
export function parsePdSignatureHeader(raw: string | undefined | null): string[] {
  if (typeof raw !== 'string' || raw.length === 0) {
    return [];
  }
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    if (trimmed.slice(0, eq) !== PD_SIGNATURE_VERSION) {
      continue;
    }
    const value = trimmed.slice(eq + 1).toLowerCase();
    // Only well-formed lower-case hex reaches the comparison, so a malformed
    // value can never make `timingSafeEqual` throw on a length mismatch.
    if (/^[0-9a-f]{64}$/.test(value)) {
      out.push(value);
    }
    if (out.length >= MAX_SIGNATURES) {
      break;
    }
  }
  return out;
}

/** `HMAC-SHA256(secret, rawBody)` as lower-case hex — what PagerDuty signs. */
export function computePdSignature(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/**
 * Length-safe constant-time hex comparison.
 *
 * EXPORTED (Landfall Edge US8/T198) because it is the ONE part of this file
 * that genuinely transfers to another provider's signature check. Slack's v0
 * scheme signs a different base string (`v0:<timestamp>:<rawBody>`) and carries
 * a replay window PagerDuty has no analogue for, so `computePdSignature` and
 * `verifyPdSignature` are deliberately NOT reused there. But "compare two hex
 * digests in constant time, without letting a length mismatch throw out of
 * `timingSafeEqual`" is provider-neutral, and a second copy of it is exactly
 * the kind of primitive that gets subtly weakened in the copy nobody reviews.
 */
export function hexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  // Equal string lengths are not enough: `Buffer.from(_, 'hex')` stops at the
  // first non-hex character, so two same-length strings can decode to buffers
  // of different lengths, and `timingSafeEqual` throws on that.
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length !== right.length || left.length * 2 !== a.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Verify a delivery against every secret the tenant has configured.
 *
 * MORE THAN ONE SECRET IS NORMAL AND NOT A WEAKNESS: an organization may have
 * several PagerDuty connections (feature 046), each with its own webhook
 * subscription and its own secret. Any one of them matching proves the delivery
 * came from a PagerDuty subscription this tenant configured, which is exactly
 * what the endpoint needs to establish. It does NOT widen the trust boundary —
 * each candidate is still a secret only that tenant holds.
 *
 * Every candidate is evaluated with no early exit on a match, so the time taken
 * depends on how many secrets the tenant configured and not on which one (or
 * whether any) matched.
 */
export function verifyPdSignature(input: {
  rawBody: string;
  header: string | undefined | null;
  secrets: readonly string[];
}): PdVerification {
  const signatures = parsePdSignatureHeader(input.header);
  if (typeof input.header !== 'string' || input.header.length === 0) {
    return { ok: false, reason: 'missing_signature' };
  }
  if (signatures.length === 0) {
    return { ok: false, reason: 'malformed_signature' };
  }
  const secrets = input.secrets.filter((s) => typeof s === 'string' && s.length > 0);
  if (secrets.length === 0) {
    return { ok: false, reason: 'not_configured' };
  }

  let matched = false;
  for (const secret of secrets) {
    const expected = computePdSignature(secret, input.rawBody);
    for (const candidate of signatures) {
      // Bitwise-or rather than `||` so a match does not short-circuit the rest.
      matched = hexEquals(expected, candidate) || matched;
    }
  }
  return matched ? { ok: true } : { ok: false, reason: 'signature_invalid' };
}

// --- Envelope ----------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(obj: Record<string, unknown> | null, key: string): string | undefined {
  if (obj === null) {
    return undefined;
  }
  const v = obj[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Parse + schema-validate a PagerDuty v3 envelope.
 *
 * Returns `null` for anything that is not a recognizable v3 envelope, and
 * `{ unsupported: true }` for a well-formed envelope carrying an event type this
 * feature does not handle. The distinction matters at the HTTP layer: the first
 * is a 422 (the caller sent us something that is not a PagerDuty webhook), the
 * second is a 200 (PagerDuty sent us a perfectly good event we chose not to act
 * on — a non-2xx there would make PagerDuty retry it forever).
 */
export function parsePdWebhookEnvelope(
  body: unknown,
): PdWebhookEvent | { unsupported: true } | null {
  const root = asRecord(body);
  const event = asRecord(root?.event ?? null);
  if (event === null) {
    return null;
  }
  const id = str(event, 'id');
  const eventType = str(event, 'event_type');
  const occurredAt = str(event, 'occurred_at');
  const data = asRecord(event.data ?? null);
  if (id === undefined || eventType === undefined || data === null) {
    return null;
  }
  const dataId = str(data, 'id');
  if (dataId === undefined) {
    return null;
  }
  if (!HANDLED_EVENT_TYPES.has(eventType)) {
    return { unsupported: true };
  }

  const service = asRecord(data.service ?? null);
  const priority = asRecord(data.priority ?? null);
  const escalationPolicy = asRecord(data.escalation_policy ?? null);
  const num = data.number;
  // 195-paging-sync (M7): `event.agent` is a sibling of `event.data`, not part
  // of the incident resource — read off `event`, not `data`.
  const agent = asRecord(event.agent ?? null);
  const agentId = str(agent, 'id');
  const links = parsePdLinks(data.links);

  return {
    id,
    eventType: eventType as PdEventType,
    occurredAt: occurredAt ?? '',
    data: {
      id: dataId,
      title: str(data, 'title'),
      htmlUrl: str(data, 'html_url'),
      number: typeof num === 'number' && Number.isFinite(num) ? num : undefined,
      status: str(data, 'status'),
      urgency: str(data, 'urgency'),
      priority: str(priority, 'summary'),
      serviceId: str(service, 'id'),
      serviceSummary: str(service, 'summary'),
      escalationPolicySummary: str(escalationPolicy, 'summary'),
      ...(links.length ? { links } : {}),
    },
    ...(agentId ? { agent: { id: agentId, type: str(agent, 'type') ?? '' } } : {}),
  };
}

/** `data.links` → the well-formed `{href, text?}` entries; anything else is skipped. */
function parsePdLinks(raw: unknown): PdLink[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: PdLink[] = [];
  for (const item of raw) {
    const link = asRecord(item);
    const href = str(link, 'href');
    if (href === undefined) {
      continue;
    }
    const text = str(link, 'text');
    out.push({ href, ...(text ? { text } : {}) });
  }
  return out;
}

/**
 * The incident's PagerDuty links as `incident.triggered` links (FR-026): a
 * caption mentioning "runbook" is a `runbook` the investigator reads at run
 * start; every other link is a `dashboard` the room header shows. The caption
 * is the label. Passed through {@link normalizeTriggerLinks} (http(s) only,
 * ≤ 10), so the result is directly assignable to `NormalizedTrigger.links`.
 */
export function pdTriggerLinks(data: PdIncidentData): IncidentLink[] {
  return normalizeTriggerLinks(
    (data.links ?? []).map((l) => ({
      kind: /runbook/i.test(l.text ?? '') ? ('runbook' as const) : ('dashboard' as const),
      url: l.href,
      label: l.text,
    })),
  );
}

/** The `externalRef` stamped onto every timeline event this feature appends. */
export function pdExternalRef(event: PdWebhookEvent): ExternalRef {
  return {
    system: 'pagerduty',
    id: event.data.id,
    deliveryId: event.id,
    ...(event.data.htmlUrl ? { url: event.data.htmlUrl } : {}),
  };
}

// --- Severity + canonical mapping --------------------------------------------

/**
 * PagerDuty priority (`P1`..`P5`) → canonical severity, falling back to urgency.
 *
 * PRIORITY WINS OVER URGENCY because it is the field a human set on the incident,
 * while urgency is usually a property of the service's own configuration. An
 * incident with no priority at all is common (priorities are an optional
 * PagerDuty feature), which is why the urgency fallback is not a corner case.
 */
export function pdSeverity(data: PdIncidentData): { severity: string; basis: string } {
  switch (data.priority?.trim().toUpperCase()) {
    case 'P1':
      return { severity: 'SEV-1', basis: 'pagerduty priority=P1' };
    case 'P2':
      return { severity: 'SEV-2', basis: 'pagerduty priority=P2' };
    case 'P3':
      return { severity: 'SEV-3', basis: 'pagerduty priority=P3' };
    case 'P4':
    case 'P5':
      return { severity: 'SEV-4', basis: `pagerduty priority=${data.priority}` };
    default:
      break;
  }
  const urgency = data.urgency?.trim().toLowerCase();
  if (urgency === 'high') {
    return { severity: 'SEV-2', basis: 'pagerduty urgency=high (no priority set)' };
  }
  if (urgency === 'low') {
    return { severity: 'SEV-4', basis: 'pagerduty urgency=low (no priority set)' };
  }
  return { severity: 'SEV-3', basis: 'pagerduty default (no priority or urgency)' };
}

/**
 * A PagerDuty v3 event → the canonical trigger (task #238).
 *
 * Pure and total: every field is MAPPED, never interpreted, and a missing field
 * degrades to a named placeholder rather than throwing — a webhook that reaches
 * this point has already proven it came from the tenant's own PagerDuty, so
 * dropping it over an absent `service.summary` would lose a real page.
 */
export function normalizePagerDuty(
  event: PdWebhookEvent,
  receivedAt: string,
): CanonicalTrigger & { dedupIdentity: string } {
  const { data } = event;
  return {
    source: 'pagerduty',
    entity: data.serviceSummary ?? data.serviceId ?? 'unknown',
    severity: pdSeverity(data).severity,
    title: data.title ?? `PagerDuty incident ${data.id}`,
    signal: data.escalationPolicySummary ?? data.serviceSummary ?? 'pagerduty-incident',
    receivedAt,
    // The identity a follow-up event attaches by — the PagerDuty INCIDENT id, not
    // the event id.
    dedupIdentity: data.id,
    raw: { event: { id: event.id, event_type: event.eventType, data: { ...data } } },
  };
}
