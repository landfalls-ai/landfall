// escalation-outstanding.ts — PURE: is a paged responder still outstanding past
// the org's configured escalation timeout? (feature 056, research.md R3.)
//
// Deliberately the ONLY new pure predicate this feature adds beyond what
// escalation.ts already ships. An earlier draft of this feature's research
// proposed a second pair, `outstandingPages()`/`isExhausted()` — both are
// unnecessary: `resolveNextEscalation()` (escalation.ts) already returns
// `outcome: 'chain-exhausted'` as one of its three first-class outcomes, so a
// second, separately-named predicate asking the same question would be pure
// duplication. This file answers a narrower, genuinely new question:
// "for ONE responder's ONE page, has enough time passed with no ack/join?" —
// the sweep composes this per-responder against the already-assembled
// `JoinState[]` (join-state.ts) rather than a second bulk projection.

import type { JoinStatus } from './types';

/**
 * Is this paged responder still outstanding — not joined, not acknowledged —
 * past the organization's configured timeout, as of `now`?
 *
 * Pure: no I/O, no internal clock read. `now` is always passed in explicitly so
 * a test can exercise exact-boundary and just-past-boundary timing
 * deterministically, and so this function can never itself be the reason two
 * replicas disagree (Principle III).
 *
 * `sentAt` MUST be the page's SEND timestamp (`comms.message.sent`'s `at`),
 * never its draft timestamp (FR-007a) — a page that was only drafted, never
 * actually sent (e.g. a `canSend` refusal mid-send-path), must not silently
 * start the escalation countdown for that responder. The caller (the sweep) is
 * responsible for sourcing the right timestamp; this function trusts whatever
 * it is given.
 *
 * Any `join` state other than `'not-joined'` — `'acknowledged'`,
 * `'joined-present'`, `'joined-left'` — means the responder answered in some
 * form, so they are never outstanding regardless of elapsed time.
 */
export function isOutstandingPastTimeout(
  join: JoinStatus,
  sentAt: string,
  timeoutMinutes: number,
  now: Date,
): boolean {
  if (join !== 'not-joined') return false;
  const sentAtMs = Date.parse(sentAt);
  if (!Number.isFinite(sentAtMs)) return false; // malformed timestamp — never claim outstanding on bad data
  const elapsedMs = now.getTime() - sentAtMs;
  const timeoutMs = Math.max(0, timeoutMinutes) * 60_000;
  return elapsedMs >= timeoutMs;
}
