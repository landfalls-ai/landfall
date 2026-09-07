// providers/buzz.provider.ts — the Buzz workflow `call_webhook`
// `TriggerProvider` (pluggable-core US4). `BuzzWebhookBody`,
// `BUZZ_TEXT_MAX_BYTES`, `readBuzzWebhookBody`, `normalizeBuzz` and
// `truncateUtf8` are moved verbatim out of `../normalize.ts`
// (20260905-104436-buzz-acp-integration, US4); the severity arm is the `buzz`
// branch of `../resolve.ts`'s `resolveSeverity`; the auth shape and cap are
// `../buzz-webhook.guard.ts`'s and `../buzz-body-limit.ts`'s.

import type { NormalizedTrigger, Severity, TriggerProvider } from '@landfall/triggers';
import { asRecord, contentHash, fromEpoch, resolveEntityFromHints, str } from './shared';

/** The header the team's Buzz workflow `call_webhook` step presents. */
export const BUZZ_SECRET_HEADER = 'x-landfall-buzz-secret';

/** 256 KiB — a Buzz message body plus a handful of ids is a few kilobytes. */
export const BUZZ_MAX_BODY_BYTES = 256 * 1024;

/**
 * The fields a Buzz workflow `call_webhook` step can carry — exactly the trigger
 * variables Buzz's workflow executor exposes (`trigger.channel_id`,
 * `trigger.message_id`, `trigger.author`, `trigger.text`, `trigger.timestamp`,
 * `trigger.emoji`; research.md R1). There is deliberately NO run id and NO
 * thread-root id: Buzz exposes neither, so nothing here pretends to have them.
 */
export interface BuzzWebhookBody {
  channelId: string;
  messageId: string;
  authorPubkey: string;
  text: string;
  /** Unix seconds, when the runner sent a usable value. */
  timestamp?: number;
  emoji?: string;
  trigger?: string;
  /** The body as received, for provenance. */
  raw: Record<string, unknown>;
}

/**
 * Longest `text` kept on the timeline. A Buzz message is a few hundred bytes;
 * 8 KiB keeps a pasted log excerpt and bounds what an authenticated caller can
 * make the timeline store per delivery.
 */
export const BUZZ_TEXT_MAX_BYTES = 8 * 1024;

/**
 * Read a Buzz `call_webhook` body, whether the runner serialized it as JSON or
 * as a form (every value a string). TOTAL: never throws, never validates the
 * ids beyond "a non-empty string" — the controller decides what an unusable
 * body means (accept and ignore), and the normalizer below does the shaping.
 */
export function readBuzzWebhookBody(payload: unknown): BuzzWebhookBody {
  const body = asRecord(payload);
  const text = str(body, 'text') ?? '';
  const timestampRaw = body['timestamp'];
  const timestamp =
    typeof timestampRaw === 'number' && Number.isFinite(timestampRaw)
      ? timestampRaw
      : typeof timestampRaw === 'string' && /^\d{1,13}$/.test(timestampRaw.trim())
        ? Number(timestampRaw.trim())
        : undefined;
  return {
    channelId: (str(body, 'channel_id') ?? '').trim(),
    messageId: (str(body, 'message_id') ?? '').trim(),
    authorPubkey: (str(body, 'author_pubkey') ?? str(body, 'author') ?? '').trim(),
    text: Buffer.byteLength(text, 'utf8') > BUZZ_TEXT_MAX_BYTES ? truncateUtf8(text, BUZZ_TEXT_MAX_BYTES) : text,
    ...(timestamp !== undefined ? { timestamp } : {}),
    ...(str(body, 'emoji') ? { emoji: str(body, 'emoji') } : {}),
    ...(str(body, 'trigger') ? { trigger: str(body, 'trigger') } : {}),
    raw: body,
  };
}

/** Words in a message that propose `sev2` rather than the `sev3` default. */
const BUZZ_SEV2_KEYWORDS = /\b(p1|sev1|outage|down)\b/i;

/**
 * Normalize a Buzz message into a trigger (contracts/buzz-trigger-webhook.md).
 *
 * `externalRef.id` is the Buzz message's event id — the ATTACH identity: a
 * second `call_webhook` delivery for the same message finds the same room.
 * `deliveryId` is a content hash and `deliveryIdSource` is ALWAYS `'derived'`,
 * because Buzz's workflow runner exposes no per-run id (research.md R6). The
 * consequence is spelled out rather than hidden: a repeat delivery is recorded
 * as a repeat on the open room, never classified as a provider replay.
 *
 * The channel id rides in `externalRef.url` (`buzz://message?channel=…&id=…`)
 * so the Story 3 reactor can find the thread to reply into from the
 * `incident.triggered` payload alone.
 */
export function normalizeBuzz(body: BuzzWebhookBody): NormalizedTrigger {
  const firstLine = (body.text.split(/\r?\n/, 1)[0] ?? '').trim();
  const headline = firstLine.length > 0 ? firstLine : `message ${body.messageId.slice(0, 8)}`;
  const title = `Buzz: ${headline.length > 120 ? `${headline.slice(0, 119)}…` : headline}`;
  const keyword = BUZZ_SEV2_KEYWORDS.exec(body.text)?.[1];
  const occurredAt =
    body.timestamp !== undefined ? (fromEpoch(body.timestamp) ?? new Date().toISOString()) : new Date().toISOString();

  const rawPayload: Record<string, unknown> = { ...body.raw, text: body.text };

  return {
    source: 'buzz',
    title,
    occurredAt,
    entityHints: [`channel:${body.channelId}`],
    severityHints: keyword ? { priority: 'sev2', state: keyword.toLowerCase() } : { priority: 'sev3' },
    rawSummary: body.text.length > 500 ? `${body.text.slice(0, 499)}…` : body.text,
    rawPayload,
    externalRef: {
      system: 'buzz',
      id: body.messageId,
      deliveryId: contentHash(rawPayload),
      url: `buzz://message?channel=${encodeURIComponent(body.channelId)}&id=${encodeURIComponent(body.messageId)}`,
    },
    deliveryIdSource: 'derived',
    kind: 'trigger',
  };
}

/** Cut a string to at most `max` UTF-8 bytes without splitting a code point. */
function truncateUtf8(value: string, max: number): string {
  const buf = Buffer.from(value, 'utf8').subarray(0, max);
  return buf.toString('utf8').replace(/�+$/u, '');
}

/** A usable Buzz delivery: the two ids the whole route keys on. */
export function isBuzzWebhook(body: Record<string, unknown>): boolean {
  const parsed = readBuzzWebhookBody(body);
  return parsed.channelId.length > 0 && parsed.messageId.length > 0;
}

/**
 * `normalizeBuzz` has already decided `sev2` (a P1/SEV1/outage/down keyword in
 * the message, kept in `state`) or the `sev3` default; this only carries that
 * decision and its provenance through.
 */
export function buzzTriggerSeverity(trigger: NormalizedTrigger): Severity {
  const { priority, state } = trigger.severityHints;
  if (priority === 'sev2') {
    return { severity: 'sev2', basis: `buzz keyword=${state ?? 'matched'}` };
  }
  return { severity: 'sev3', basis: 'buzz default' };
}

export const buzzProvider: TriggerProvider = {
  id: 'buzz',
  auth: {
    mode: 'shared-header',
    secretRef: 'organization.buzzWebhookSecretHash',
    header: BUZZ_SECRET_HEADER,
  },
  maxBodyBytes: BUZZ_MAX_BODY_BYTES,
  detects: (body) => isBuzzWebhook(asRecord(body)),
  normalize: (body) => normalizeBuzz(readBuzzWebhookBody(body)),
  resolveEntity: resolveEntityFromHints,
  severity: buzzTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: false, formBody: true, urlSlug: true }),
};
