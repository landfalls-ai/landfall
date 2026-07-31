// canonical.ts — the SNS string-to-sign (feature 040, contracts/sns-ingest.md §4).
//
// This is the one function in the feature that must be byte-exact. Get a field
// order wrong and NOTHING verifies (loud, harmless). Get the `Subject` rule
// wrong and every alarm WITH a subject verifies while every alarm WITHOUT one
// fails — a bug that passes a careless test suite and only shows up on the alert
// you actually needed. `test/canonical.spec.ts` has one test of each shape.
//
// The production builder is deliberately exported and REUSED by the test signing
// fixture, so the tests cannot pass against a canonical string that differs from
// the one the verifier computes.

/**
 * Field order per message type. Each present field contributes
 * `"<name>\n<value>\n"`; an ABSENT field contributes nothing at all.
 */
const SIGNED_FIELD_ORDER = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
  UnsubscribeConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
} as const;

/** The message shape the canonical builder needs — a bag of string fields. */
export type SignableMessage = Record<string, unknown> & { Type: string };

/**
 * Builds the exact canonical string AWS signed.
 *
 * Returns `null` for an unknown `Type` rather than guessing an order — guessing
 * would produce a string that fails verification anyway, but with a confusing
 * "bad signature" instead of an honest "unknown message type".
 */
export function buildCanonicalString(message: SignableMessage): string | null {
  const order =
    SIGNED_FIELD_ORDER[message.Type as keyof typeof SIGNED_FIELD_ORDER];
  if (!order) {
    return null;
  }

  let canonical = '';
  for (const field of order) {
    const value = message[field];
    // The `Subject` rule: omit the WHOLE pair when the field is absent. Never
    // emit `Subject\n\n`. `undefined` covers both "key missing" and "key present
    // with an undefined value" (which is how Zod represents an absent optional).
    if (value === undefined || value === null) {
      continue;
    }
    canonical += `${field}\n${String(value)}\n`;
  }
  return canonical;
}
