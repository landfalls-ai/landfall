// envelope.ts — the SNS message envelope schemas (feature 040, T018).
//
// contracts/sns-ingest.md §2. This is check #3 of the ordered pipeline: a
// malformed payload is rejected cleanly HERE, before any state is touched
// (FR-008), and before the endpoint does one byte of I/O.
//
// Deliberate design notes:
//
//   * `Timestamp` and every other signed field stay RAW STRINGS. They are inputs
//     to the canonical string-to-sign, so coercing (e.g. `z.coerce.date()`)
//     would verify a signature over a value AWS never signed.
//   * `SignatureVersion` accepts `'1'` and `'2'` at the schema level and `'1'` is
//     rejected LATER, at pipeline step 5, with a 401. Schema-rejecting it would
//     return 400 and leak "your version was the problem" as a distinguishable
//     status; the contract's §7 table puts every authentication failure at 401.
//   * Unknown keys are stripped, which is safe: the canonical string is built
//     from the enumerated signed fields only, never from whatever arrived.

import { z } from 'zod';

/** Fields common to all three SNS message types (contracts/sns-ingest.md §2). */
const BaseEnvelope = {
  MessageId: z.string().uuid(),
  TopicArn: z.string().min(1).max(2048),
  Message: z.string(),
  Timestamp: z.string().min(1).max(64),
  SignatureVersion: z.enum(['1', '2']),
  Signature: z.string().min(1).max(4096),
  SigningCertURL: z.string().min(1).max(2048),
};

/** A `Notification` — the shape an alarm actually arrives in. */
export const NotificationEnvelopeSchema = z.object({
  Type: z.literal('Notification'),
  ...BaseEnvelope,
  // OPTIONAL, and its presence changes the canonical string (§4). It must stay
  // optional-and-absent rather than defaulted to '' — emitting `Subject\n\n` for
  // an absent Subject is the single most common implementation bug here.
  Subject: z.string().max(1024).optional(),
  UnsubscribeURL: z.string().max(2048).optional(),
});

/** A `SubscriptionConfirmation` — SNS's first delivery to a new subscriber. */
export const SubscriptionConfirmationEnvelopeSchema = z.object({
  Type: z.literal('SubscriptionConfirmation'),
  ...BaseEnvelope,
  Token: z.string().min(1).max(4096),
  SubscribeURL: z.string().min(1).max(2048),
});

/** An `UnsubscribeConfirmation` — recorded, never acted on (§8). */
export const UnsubscribeConfirmationEnvelopeSchema = z.object({
  Type: z.literal('UnsubscribeConfirmation'),
  ...BaseEnvelope,
  Token: z.string().min(1).max(4096),
  SubscribeURL: z.string().min(1).max(2048),
});

/** Any accepted SNS envelope, discriminated on `Type`. */
export const SnsEnvelopeSchema = z.discriminatedUnion('Type', [
  NotificationEnvelopeSchema,
  SubscriptionConfirmationEnvelopeSchema,
  UnsubscribeConfirmationEnvelopeSchema,
]);

export type NotificationEnvelope = z.infer<typeof NotificationEnvelopeSchema>;
export type SubscriptionConfirmationEnvelope = z.infer<
  typeof SubscriptionConfirmationEnvelopeSchema
>;
export type UnsubscribeConfirmationEnvelope = z.infer<
  typeof UnsubscribeConfirmationEnvelopeSchema
>;
export type SnsEnvelope = z.infer<typeof SnsEnvelopeSchema>;

/** The three values `x-amz-sns-message-type` may legitimately carry (step 2). */
export const SNS_MESSAGE_TYPES = [
  'Notification',
  'SubscriptionConfirmation',
  'UnsubscribeConfirmation',
] as const;

export type SnsMessageType = (typeof SNS_MESSAGE_TYPES)[number];

/** True when `value` is one of the three known `x-amz-sns-message-type` values. */
export function isSnsMessageType(value: unknown): value is SnsMessageType {
  return (
    typeof value === 'string' &&
    (SNS_MESSAGE_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Parses an already-JSON-decoded body into an envelope. Returns `null` rather
 * than throwing so the caller can map it to a single, reason-free 400 without a
 * try/catch around a hot path.
 */
export function parseSnsEnvelope(body: unknown): SnsEnvelope | null {
  const result = SnsEnvelopeSchema.safeParse(body);
  return result.success ? result.data : null;
}
