// github.ts — GitHub App webhook signature verification (feature 20260818,
// GitHub source-control integration, research D8(a)). Structurally simpler
// than `pagerduty.ts`'s: a GitHub App has exactly ONE webhook, platform-wide
// — there is no per-tenant secret to select between (the tenant is resolved
// AFTER verification, from the payload's own `installation.id` — see
// `apps/core-api/src/triggers/github-webhook-signature.guard.ts`), so there
// is no tenant lookup before the signature check the way PagerDuty needs one.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const GITHUB_SIGNATURE_HEADER = 'x-hub-signature-256';
export const GITHUB_EVENT_HEADER = 'x-github-event';
export const GITHUB_DELIVERY_HEADER = 'x-github-delivery';

/** `sha256=<hex>` — the exact header value GitHub sends and this computes to compare against. */
export function computeGithubSignature(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

/** Length-safe constant-time comparison of the two FULL header strings
 * (`sha256=<hex>`), so a length mismatch can never reach `timingSafeEqual`
 * with mismatched buffer sizes (which throws rather than returning false). */
function headerEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export type GithubSignatureRejection =
  | 'missing_signature'
  | 'malformed_signature'
  | 'malformed_body'
  | 'not_configured'
  | 'signature_invalid';

export interface GithubVerification {
  ok: boolean;
  reason?: GithubSignatureRejection;
}

/**
 * Verify a delivery against the platform's single App webhook secret. Fails
 * closed on every malformed/absent input, mirroring `verifyPdSignature`'s
 * invariants exactly (missing header, malformed header, no secret configured,
 * and a mismatch are all distinct reasons for audit, but the HTTP layer above
 * this function must still return the SAME uniform response for all of them —
 * see the webhook guard, research D8(a)'s anti-enumeration requirement).
 */
export function verifyGithubSignature(input: {
  rawBody: string;
  header: string | undefined | null;
  secret: string;
}): GithubVerification {
  if (typeof input.header !== 'string' || input.header.length === 0) {
    return { ok: false, reason: 'missing_signature' };
  }
  const prefix = 'sha256=';
  if (!input.header.startsWith(prefix) || !/^sha256=[0-9a-f]{64}$/.test(input.header)) {
    // Well-formed-shape check BEFORE touching the secret — a header that
    // could never match anything is free to reject, the same reasoning
    // `parsePdSignatureHeader` documents for PagerDuty's own header.
    return { ok: false, reason: 'malformed_signature' };
  }
  if (!input.secret) {
    return { ok: false, reason: 'not_configured' };
  }
  const expected = computeGithubSignature(input.secret, input.rawBody);
  return headerEquals(expected, input.header) ? { ok: true } : { ok: false, reason: 'signature_invalid' };
}

// --- Severity + external ref (research D8(b)/(c)) ----------------------------

/** What the shared `ExternalTriggerRef` shape ends up holding for GitHub.
 * Named distinctly from `pagerduty.ts`'s own `ExternalRef` (same shape, different
 * `system` literal) so `libs/triggers/src/index.ts`'s `export *` from both files
 * does not collide. */
export interface GithubExternalRef {
  system: 'github';
  id: string;
  deliveryId: string;
  url?: string;
}

/**
 * `externalRef` stamped onto every `incident.triggered` this feature opens —
 * the ATTACH/dedup identity `github-webhook.controller.ts`'s dedup lookup
 * reads back (research D8(c): the same JSONB `externalRef` lookup
 * `PagerDutyWebhookService` already uses, not `similarity.ts`, which only
 * ranks). `id` is the alert/run's own stable identity (its GitHub node id or
 * numeric run id — stable across retries of the SAME underlying event);
 * `deliveryId` is the `X-GitHub-Delivery` header — stable across GitHub's own
 * redelivery of ONE webhook POST, distinct from `id` for the same reason
 * PagerDuty's incident-id/event-id pair are distinct (see
 * `pagerduty.service.ts`'s header comment).
 */
export function githubExternalRef(input: { id: string; deliveryId: string; url?: string }): GithubExternalRef {
  return {
    system: 'github',
    id: input.id,
    deliveryId: input.deliveryId,
    ...(input.url ? { url: input.url } : {}),
  };
}

/**
 * GitHub's own alert severity (`critical`/`high`/`medium`/`low`/`warning`/
 * `note`/`error` — the vocabulary varies slightly across code-scanning/
 * secret-scanning/Dependabot, so this accepts the union of all of them) →
 * canonical `SEV-1`..`SEV-3`, the same vocabulary `pdSeverity`/
 * `coralogixSeverity` emit so `resolve.ts`'s translation arm is identical in
 * shape to theirs. A `workflow_run` failure carries no GitHub-native severity
 * at all (a deploy-critical workflow failing is inherently urgent), so callers
 * pass `undefined` and get a fixed floor.
 */
export function githubSeverity(nativeSeverity: string | undefined): { severity: string; basis: string } {
  const normalized = (nativeSeverity ?? '').trim().toLowerCase();
  switch (normalized) {
    case 'critical':
      return { severity: 'SEV-1', basis: `github severity=${normalized}` };
    case 'high':
    case 'error':
      return { severity: 'SEV-2', basis: `github severity=${normalized}` };
    case 'medium':
    case 'warning':
      return { severity: 'SEV-3', basis: `github severity=${normalized}` };
    case '':
      // workflow_run: no native severity — a deploy-critical workflow failing
      // is inherently urgent (research D8), so this is a fixed floor, not a
      // "we don't know" fallback the way an empty priority is for other
      // sources.
      return { severity: 'SEV-2', basis: 'github deploy-critical workflow_run failure' };
    default:
      // low / note / any future GitHub value this table doesn't know yet.
      return { severity: 'SEV-3', basis: `github severity=${normalized}` };
  }
}
