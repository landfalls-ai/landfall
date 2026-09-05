// buzz-events.ts — the timeline events the Buzz integration appends
// (feature 20260905-104436-buzz-acp-integration, data-model.md §4).
//
// Both are SYSTEM-actor events that record what happened to one outbound Buzz
// delivery — a comms message drafted through the comms gate and sent (or not)
// by the Buzz comms adapter. The `buzz_deliveries` table is a derived index
// over these; the events are the truth (Principle IV). Neither event ever
// carries a key, a secret, or the relay's raw response body.

import { z } from 'zod';

/** The dotted event types the Buzz integration appends to an incident timeline. */
export const BUZZ_EVENT_TYPES = {
  /** A delivery reached the relay (or was simulated when real egress is off). */
  postRecorded: 'buzz.post.recorded',
  /** A delivery attempt failed; `abandoned` says whether the sweep gave up. */
  postFailed: 'buzz.post.failed',
} as const;
export type BuzzEventType = (typeof BUZZ_EVENT_TYPES)[keyof typeof BUZZ_EVENT_TYPES];

/**
 * What one outbound Buzz post is about. Mirrors the `BuzzDeliveryKind` enum on
 * `buzz_deliveries` and the comms kinds in contracts/buzz-relay-events.md.
 */
export const BuzzDeliveryKindSchema = z.enum([
  'root',
  'status',
  'severity',
  'ack',
  'claim',
  'retraction',
  'canvas',
]);
export type BuzzDeliveryKind = z.infer<typeof BuzzDeliveryKindSchema>;

/** A 64-hex Nostr event id / pubkey. */
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** `buzz.post.recorded` payload. */
export const BuzzPostRecordedPayloadSchema = z.object({
  deliveryId: z.string().uuid(),
  kind: BuzzDeliveryKindSchema,
  /** The Nostr event id the relay accepted; absent when `simulated`. */
  externalEventId: hex64.optional(),
  /** The incident's thread root, once one exists. */
  rootEventId: hex64.optional(),
  /** True when the simulation adapter answered instead of a relay (dry run). */
  simulated: z.boolean(),
  channelId: z.string().min(1),
  /** The template version the standing approval covered at send time. */
  templateVersion: z.string().min(1),
  /**
   * For a `root` post of a Buzz-triggered incident: whether the originating
   * message's thread was resolved so the root could be posted as a reply.
   */
  replyResolved: z.boolean().optional(),
});
export type BuzzPostRecordedPayload = z.infer<typeof BuzzPostRecordedPayloadSchema>;

/** `buzz.post.failed` payload. */
export const BuzzPostFailedPayloadSchema = z.object({
  deliveryId: z.string().uuid(),
  kind: BuzzDeliveryKindSchema,
  /** 1-based attempt number that failed. */
  attempt: z.number().int().positive(),
  /** When the sweep will try again (ISO-8601); absent once abandoned. */
  nextAttemptAt: z.string().datetime().optional(),
  abandoned: z.boolean(),
  /** Redacted, provider-neutral error summary. Never the raw relay body. */
  error: z.string().max(500),
});
export type BuzzPostFailedPayload = z.infer<typeof BuzzPostFailedPayloadSchema>;
