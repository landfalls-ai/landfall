// slack.ts — the PURE half of Slack's INBOUND interactivity surface (Landfall
// Edge US8, T197/T198/T199; `research.md` R10, FR-053).
//
// This is the first inbound chat code in the repository. Everything Landfall
// had for Slack before it was OUTBOUND (feature 028): a bot token, a
// `chat.postMessage`, a channel. Nothing here posts anything; this file exists
// to decide whether a delivery claiming to be Slack actually is, and to pull
// the one vote out of it that FR-053 is about.
//
// ── WHAT TRANSFERS FROM `pagerduty.ts`, AND WHAT DOES NOT ───────────────────
//
// The SHAPE transfers wholesale and is deliberately not re-argued here: pure,
// no I/O, no clock of its own (`nowMs` is injected), cost-ascending checks, and
// a reason that is for the AUDIT LOG only — every caller returns one uniform
// refusal, because a route that says "bad signature" versus "unknown tenant" is
// an oracle for which organizations have connected Slack.
//
// The FUNCTION does not transfer, and assuming it did would have produced a
// guard that refuses every genuine delivery:
//
//   PagerDuty  HMAC-SHA256(secret, rawBody)              no timestamp, no replay window
//   Slack      HMAC-SHA256(secret, "v0:" + ts + ":" + rawBody)   ~5-minute window
//
// `hexEquals` IS reused, imported from `pagerduty.ts` rather than copied — see
// its own header for why that one primitive travels and the rest does not.
//
// ── THE REPLAY WINDOW IS PART OF THE SIGNATURE CHECK, NOT AN EXTRA ──────────
//
// Slack's own guidance is to refuse a delivery whose `X-Slack-Request-Timestamp`
// is more than five minutes from now. It matters MORE here than it would for a
// notification sink, because the thing behind this route casts a VOTE: a
// captured delivery replayed later is a vote re-cast, at a moment its author did
// not choose, on a proposal whose standing has moved. The window is checked
// BEFORE the HMAC (it is a string compare against an integer, versus a
// keyed hash over the whole body) and the check is two-sided — a timestamp far
// in the FUTURE is refused too, since a clock an attacker controls is not a
// reason to accept a signature indefinitely.

import { createHmac } from 'node:crypto';
import { hexEquals } from './pagerduty';

/** The signature header Slack puts on every signed delivery (lower-cased). */
export const SLACK_SIGNATURE_HEADER = 'x-slack-signature';

/** The timestamp header the signature's base string is built from. */
export const SLACK_TIMESTAMP_HEADER = 'x-slack-request-timestamp';

/** The only signature version Slack emits today. */
export const SLACK_SIGNATURE_VERSION = 'v0';

/**
 * The replay tolerance, in milliseconds — Slack's own recommended five minutes,
 * applied in BOTH directions (see the header).
 */
export const SLACK_REPLAY_TOLERANCE_MS = 5 * 60 * 1000;

/** Why a delivery was refused. Recorded in the audit log, never returned. */
export type SlackRejectionReason =
  | 'missing_signature'
  | 'malformed_signature'
  | 'missing_timestamp'
  | 'malformed_timestamp'
  | 'stale_timestamp'
  | 'malformed_body'
  | 'not_configured'
  | 'signature_invalid';

export type SlackVerification =
  | { ok: true }
  | { ok: false; reason: SlackRejectionReason };

/**
 * `v0=<hex>` as Slack computes it. Exported because the locally-replayable
 * fixture (FR-059) has to be able to SIGN one — a fixture that cannot produce a
 * valid signature can only ever exercise the rejection path, which is the half
 * that already works.
 */
export function computeSlackSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  const base = `${SLACK_SIGNATURE_VERSION}:${timestamp}:${rawBody}`;
  return `${SLACK_SIGNATURE_VERSION}=${createHmac('sha256', secret).update(base, 'utf8').digest('hex')}`;
}

/**
 * The hex digest out of a `v0=<64 hex>` header, or `undefined` when the header
 * is not that shape at all.
 *
 * Rejecting a malformed header HERE, before any secret is resolved, is the same
 * ordering `PagerDutySignatureGuard` step 1 documents: a header of literal
 * garbage must be as cheap to refuse as a missing one, or an unauthenticated
 * flood buys a secret-store round trip per request.
 */
export function parseSlackSignatureHeader(
  header: string | undefined | null,
): string | undefined {
  if (typeof header !== 'string') return undefined;
  const trimmed = header.trim().toLowerCase();
  const prefix = `${SLACK_SIGNATURE_VERSION}=`;
  if (!trimmed.startsWith(prefix)) return undefined;
  const value = trimmed.slice(prefix.length);
  // Only well-formed lower-case hex reaches the comparison, so a malformed
  // value can never make the underlying `timingSafeEqual` throw on a length
  // mismatch — the same invariant `parsePdSignatureHeader` keeps.
  return /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

/**
 * The CHEAP half of verification: is this delivery even shaped like a Slack
 * one, and is it fresh?
 *
 * ⚠️ IT IS EXPORTED SO THE GUARD CAN RUN IT BEFORE ANY I/O, and it exists as
 * its own function so there is exactly ONE implementation of these rules rather
 * than a fast pre-check in the guard that can drift from the real check here.
 * {@link verifySlackSignature} calls it first, so a caller that skips it gets
 * the identical verdict — only later, and after paying for a tenant lookup and
 * a secret-store read it did not need. Found by
 * `slack-signature.guard.spec.ts`'s "costs ZERO tenant lookups" assertion,
 * which failed against a first version that deferred all of this to the full
 * verification: the guard's own header claimed the ordering and the code did
 * not have it.
 */
export function checkSlackDeliveryShape(input: {
  signature: string | undefined | null;
  timestamp: string | undefined | null;
  nowMs: number;
  toleranceMs?: number;
}): { ok: true; signature: string; timestamp: string } | { ok: false; reason: SlackRejectionReason } {
  const presented = parseSlackSignatureHeader(input.signature);
  if (presented === undefined) {
    return {
      ok: false,
      reason:
        typeof input.signature === 'string' && input.signature.length > 0
          ? 'malformed_signature'
          : 'missing_signature',
    };
  }

  const ts = typeof input.timestamp === 'string' ? input.timestamp.trim() : '';
  if (ts.length === 0) return { ok: false, reason: 'missing_timestamp' };
  // Slack sends whole SECONDS. A non-integer is not "close enough" — it would
  // change the base string and so could never verify anyway, and accepting it
  // here would only move the failure somewhere harder to read.
  if (!/^\d{1,15}$/.test(ts)) return { ok: false, reason: 'malformed_timestamp' };
  const tolerance = input.toleranceMs ?? SLACK_REPLAY_TOLERANCE_MS;
  if (Math.abs(input.nowMs - Number(ts) * 1000) > tolerance) {
    return { ok: false, reason: 'stale_timestamp' };
  }
  return { ok: true, signature: presented, timestamp: ts };
}

/**
 * Verify one delivery against every signing secret the tenant has configured.
 *
 * MORE THAN ONE SECRET IS NORMAL, for the same reason it is on the PagerDuty
 * route: an organization may hold several Slack connections (feature 046), each
 * its own Slack app with its own signing secret. Any one matching proves the
 * delivery came from a Slack app that tenant configured, which is exactly what
 * this endpoint needs to establish.
 *
 * FAILS CLOSED, unconditionally. An empty secret set — nobody configured Slack,
 * or the secret store is down — is `not_configured`, which the caller turns
 * into the same uniform refusal a forged signature gets. There is no branch
 * anywhere in this file that treats "could not verify" as "verified".
 *
 * Every candidate is evaluated with NO early exit on a match, so the time taken
 * depends on how many secrets the tenant configured rather than on which one
 * (or whether any) matched.
 */
export function verifySlackSignature(input: {
  rawBody: string;
  signature: string | undefined | null;
  timestamp: string | undefined | null;
  secrets: readonly string[];
  nowMs: number;
  toleranceMs?: number;
}): SlackVerification {
  const shape = checkSlackDeliveryShape(input);
  if (!shape.ok) return shape;
  const { signature: presented, timestamp: ts } = shape;

  if (input.secrets.length === 0) return { ok: false, reason: 'not_configured' };

  let matched = false;
  for (const secret of input.secrets) {
    const expected = computeSlackSignature(secret, ts, input.rawBody).slice(
      SLACK_SIGNATURE_VERSION.length + 1,
    );
    if (hexEquals(expected, presented)) matched = true;
  }
  return matched ? { ok: true } : { ok: false, reason: 'signature_invalid' };
}

/**
 * One Block Kit action a Landfall vote button carries.
 *
 * `action_id` is the VERB and `value` is the SUBJECT, split that way on
 * purpose: Slack surfaces `action_id` in its own tooling and caps `value` at
 * 2000 characters, and putting both in one opaque string is how a payload
 * becomes unreadable in a Slack support thread six months later.
 */
export interface SlackVoteAction {
  position: 'support' | 'oppose';
  proposalId: string;
}

/** The subset of a `block_actions` payload this feature reads. */
export interface SlackInteractivityPayload {
  type: string;
  teamId?: string;
  channelId?: string;
  userId?: string;
  action?: SlackVoteAction;
}

/**
 * The `action_id` prefix Landfall's own vote buttons carry. Namespaced because
 * a customer's Slack app may host other Landfall-unrelated interactivity, and a
 * bare `support`/`oppose` would claim it.
 */
export const SLACK_VOTE_ACTION_PREFIX = 'landfall-vote:';

/**
 * Pull the interactivity payload out of the form-encoded body Slack posts.
 *
 * Slack interactivity is `application/x-www-form-urlencoded` with the whole
 * event as a JSON string in a single `payload` field — NOT a JSON body. Parsing
 * it from the RAW BYTES rather than from Express's parsed object is deliberate:
 * the same bytes the signature was computed over are the only ones whose
 * meaning is established, and re-reading a parsed-then-re-serialized copy is
 * how a verified request quietly becomes an unverified one.
 */
export function parseSlackInteractivityBody(
  rawBody: string,
): SlackInteractivityPayload | null {
  let encoded: string | null;
  try {
    encoded = new URLSearchParams(rawBody).get('payload');
  } catch {
    return null;
  }
  if (!encoded) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(encoded);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const p = parsed as Record<string, unknown>;
  const type = typeof p.type === 'string' ? p.type : '';
  if (!type) return null;
  return {
    type,
    teamId: str(nested(p.team, 'id')) ?? str(p.team_id),
    channelId: str(nested(p.channel, 'id')) ?? str(p.channel_id),
    userId: str(nested(p.user, 'id')) ?? str(p.user_id),
    action: firstVoteAction(p.actions),
  };
}

/**
 * The FIRST Landfall vote action in the payload, or `undefined`.
 *
 * Slack sends `actions` as an array; a block_actions payload from a button
 * click carries exactly one. Taking the first RECOGNIZED one rather than
 * `actions[0]` means a payload from an unrelated Landfall-hosted button in the
 * same message does not make a genuine vote invisible — and an action whose
 * position is not one of the two known values yields `undefined` rather than
 * being coerced, because a vote whose position had to be guessed is a vote
 * nobody cast.
 */
function firstVoteAction(actions: unknown): SlackVoteAction | undefined {
  if (!Array.isArray(actions)) return undefined;
  for (const entry of actions) {
    if (entry === null || typeof entry !== 'object') continue;
    const a = entry as Record<string, unknown>;
    const id = str(a.action_id);
    if (!id || !id.startsWith(SLACK_VOTE_ACTION_PREFIX)) continue;
    const position = id.slice(SLACK_VOTE_ACTION_PREFIX.length);
    if (position !== 'support' && position !== 'oppose') continue;
    const proposalId = str(a.value);
    if (!proposalId) continue;
    return { position, proposalId };
  }
  return undefined;
}

function nested(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  return (value as Record<string, unknown>)[key];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
