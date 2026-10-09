// cortex-xdr.ts — Palo Alto Cortex XDR: the severity mapper (research.md
// Decision 9) and the webhook signature verification (research.md Decision 7,
// M4/M5 senior-review correction). Cortex XDR signs every outbound webhook
// delivery with `X-XDR-HMAC-SHA256`, a per-tenant secret configured in Cortex
// XDR's own notification settings — the same `hmac-sha256` `TriggerAuthMode`
// PagerDuty/GitHub already use, deliberately NOT the shared ingest-token
// surface CloudWatch/Datadog/Coralogix/Sentry/Grafana/Remote authenticate
// with (a real Datadog field-collision the HMAC switch resolves structurally
// — see the trigger-webhook contract).
//
// `verifyCortexXdrSignature` mirrors `pagerduty.ts`'s `verifyPdSignature`
// exactly (a per-tenant delivery may need to be checked against MORE THAN ONE
// candidate secret — feature 046 allows several Cortex XDR connections — and
// every candidate is evaluated with no early exit, so timing does not leak
// which one matched); `hexEquals` is reused from there rather than duplicated
// (that file's own header explains why the constant-time compare is
// provider-neutral).

import { createHmac } from 'node:crypto';
import { hexEquals } from './pagerduty';

/**
 * The header Cortex XDR's webhook-forwarding docs name for its HMAC-SHA256
 * signature. Assumed to carry the raw lower-case hex digest with no scheme
 * prefix (unlike GitHub's `sha256=<hex>`) — Palo Alto's docs do not publish a
 * byte-for-byte example, so this is an owed live-verification item (plan.md
 * Deferred Work T045), the same class of debt this repo already tracks for
 * the webhook FIELD shape (research.md Decision 4).
 */
export const CORTEX_XDR_SIGNATURE_HEADER = 'x-xdr-hmac-sha256';

/** `HMAC-SHA256(secret, rawBody)` as lower-case hex — what Cortex XDR signs. */
export function computeCortexXdrSignature(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export type CortexXdrSignatureRejection =
  | 'missing_signature'
  | 'malformed_signature'
  | 'not_configured'
  | 'signature_invalid';

export interface CortexXdrVerification {
  ok: boolean;
  reason?: CortexXdrSignatureRejection;
}

/**
 * Verify a delivery against every Cortex XDR webhook secret the tenant has
 * configured (one per connection, per `CortexXdrWebhookSecrets.forTenant`).
 * Fails closed on every malformed/absent input, mirroring
 * `verifyPdSignature`'s/`verifyGithubSignature`'s invariants: a missing
 * header, a malformed one, no secret configured, and a mismatch are all
 * distinct reasons for audit, but the webhook guard above this function
 * returns the SAME uniform 401 for all of them.
 */
/**
 * Is this header value even SHAPED like a SHA-256 hex digest? Exported so the
 * webhook guard can reject a malformed header BEFORE resolving a tenant —
 * "pure string work first" (trigger-webhook.guard.ts's own ordering
 * invariant), the same reasoning `parsePdSignatureHeader`'s pre-check
 * documents for PagerDuty.
 */
export function isWellFormedCortexXdrSignature(header: string): boolean {
  return /^[0-9a-f]{64}$/.test(header.trim().toLowerCase());
}

export function verifyCortexXdrSignature(input: {
  rawBody: string;
  header: string | undefined | null;
  secrets: readonly string[];
}): CortexXdrVerification {
  if (typeof input.header !== 'string' || input.header.length === 0) {
    return { ok: false, reason: 'missing_signature' };
  }
  const header = input.header.trim().toLowerCase();
  if (!isWellFormedCortexXdrSignature(header)) {
    // Well-formed-shape check before touching any secret — a header that
    // could never be a SHA-256 hex digest is free to reject, the same
    // reasoning `verifyGithubSignature`'s prefix/shape check documents.
    return { ok: false, reason: 'malformed_signature' };
  }
  const secrets = input.secrets.filter((s) => typeof s === 'string' && s.length > 0);
  if (secrets.length === 0) {
    return { ok: false, reason: 'not_configured' };
  }

  let matched = false;
  for (const secret of secrets) {
    const expected = computeCortexXdrSignature(secret, input.rawBody);
    // Bitwise-or rather than `||` so a match does not short-circuit the rest —
    // every candidate is checked, so timing does not depend on which (or
    // whether any) secret matched.
    matched = hexEquals(expected, header) || matched;
  }
  return matched ? { ok: true } : { ok: false, reason: 'signature_invalid' };
}

/**
 * Cortex XDR's documented severity enum (`informational`/`low`/`medium`/
 * `high`/`critical`, on both alerts and incidents) → the shared `SEV-1`..
 * `SEV-4` vocabulary (research.md Decision 9). Lives beside the provider file
 * per this repo's one-function-per-source-file pattern
 * (`sentry.ts`'s `sentrySeverity`, `alertmanager.ts`'s `alertmanagerSeverity`,
 * `github.ts`'s `githubSeverity`) so a second inline copy in `resolve.ts`
 * cannot silently drift.
 */
export function cortexXdrSeverity(nativeSeverity: string | undefined): { severity: string; basis: string } {
  const normalized = (nativeSeverity ?? '').trim().toLowerCase();
  switch (normalized) {
    case 'critical':
      return { severity: 'SEV-1', basis: `cortex-xdr severity=${normalized}` };
    case 'high':
      return { severity: 'SEV-2', basis: `cortex-xdr severity=${normalized}` };
    case 'medium':
      return { severity: 'SEV-3', basis: `cortex-xdr severity=${normalized}` };
    case 'low':
    case 'informational':
      return { severity: 'SEV-4', basis: `cortex-xdr severity=${normalized}` };
    default:
      // Unrecognized or absent — the same conservative floor every other
      // mapper in this file uses for a value it does not know.
      return { severity: 'SEV-4', basis: normalized ? `cortex-xdr severity=${normalized}` : 'cortex-xdr severity unstated' };
  }
}
