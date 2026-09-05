// buzz-webhook.guard.ts — the trust boundary for `POST /triggers/buzz/:slug`
// (feature 20260905-104436-buzz-acp-integration, US4, FR-019/FR-020;
// contracts/buzz-trigger-webhook.md).
//
// The route is PUBLIC, carries no session and no bearer token, and can open an
// incident. It is authenticated by proof that the caller holds THIS
// organization's own Buzz trigger secret, and by nothing else. A Buzz workflow's
// `call_webhook` action cannot sign a request (research.md R1/R6) but can send
// a static header, so this is deliberately the Opsgenie/Alertmanager "pattern
// A" shape and NOT PagerDuty's HMAC shape.
//
// WHY A PER-PROVIDER SECRET, NOT THE EXISTING `triggerIngestTokenHash`: the
// same reason `opsgenie-webhook.guard.ts` records — the two credentials have
// different lifecycles and different blast radii. Rotating one must never
// silently revoke the other, and the Buzz secret admits Buzz workflow bodies
// on this one route only, never the general ingest surface.
//
// THE ORDER OF THE CHECKS IS THE CONTRACT, not an optimization:
//
//   1. Secret header present, non-empty, plausibly sized — pure string work, no I/O.
//   2. SHA-256 of the presented value                    — pure CPU, no I/O.
//   3. Hash matches an organization                      — one indexed Postgres read.
//   4. That organization IS the `:slug` in the URL       — pure comparison, no I/O.
//
// Step 4 is the one addition over Opsgenie's guard, because this route carries
// a slug (the docs give every team its own URL, which is what lets the
// per-org secret be pasted into the right workflow without ambiguity). The slug
// is UNTRUSTED input: the secret alone decides the tenant, and a valid secret
// presented against a different organization's URL is refused exactly like a
// wrong secret. The tenant handed downstream always comes from the secret.
//
// TWO INVARIANTS THIS GUARD MUST NEVER LOSE (verbatim from the Opsgenie guard,
// because they are properties of the endpoint class, not of the provider):
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE. A missing header, a malformed
//      one, a well-formed secret matching no organization, and a valid secret
//      against the wrong slug all return the byte-identical
//      `{"error":"unauthorized"}`. Anything else makes the endpoint an oracle
//      for which organizations exist or which have connected Buzz. The reason
//      goes to the audit log, never to the wire.
//   2. IT FAILS CLOSED. An organization whose `buzzWebhookSecretHash` is still
//      NULL — nobody has issued one — REFUSES every delivery, exactly as a
//      wrong secret does. The lookup matches on the presented hash rather than
//      resolving the slug first and comparing: a NULL column can never equal a
//      64-character hex digest, so "not configured" collapses into "no match"
//      with no special case to get wrong.
//
// EVERY REJECTION TAKES THE AGGREGATED AUDIT PATH. A Buzz secret, like an
// Opsgenie one, has no shape a forger must get right first, so every random
// string reaches step 3 and misses; auditing each miss individually would be
// the hash-chained-INSERT write amplifier `WebhookRejectionAudit` exists to
// prevent. Probing stays visible as a per-(ip, reason) pattern with a count.

import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PrismaService,
  resolveOrgByBuzzSecretHash,
} from '@landfall/persistence';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** The header the team's Buzz workflow `call_webhook` step presents. */
export const BUZZ_SECRET_HEADER = 'x-landfall-buzz-secret';

/** Audit label for every rejection recorded here. */
export const BUZZ_AUDIT_SOURCE = 'buzz';

/**
 * Hard cap on the header bytes this endpoint will hash for an unauthenticated
 * caller. Issued secrets are 64 hex characters; 4 KB leaves absurd headroom
 * while keeping the pre-authentication CPU cost bounded.
 */
export const MAX_BUZZ_SECRET_HEADER_LENGTH = 4096;

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;

/** The tenant resolved from a presented Buzz trigger secret. */
export interface BuzzOrg {
  id: string;
  slug: string;
}

/** The request shape this guard reads and augments. */
export interface BuzzWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Express route params; only `slug` is read, and only to compare. */
  params?: Record<string, string | undefined>;
  ip?: string;
  /** Attached by this guard once authentication has fully passed. */
  buzzOrg?: BuzzOrg;
}

/** Why a delivery was refused. Recorded in the audit log, never returned. */
export type BuzzRejectionReason =
  | 'missing_secret'
  | 'malformed_secret'
  | 'secret_invalid';

@Injectable()
export class BuzzWebhookGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BuzzWebhookRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Step 1: the secret header, before anything else ---------------------
    const raw = request.headers[BUZZ_SECRET_HEADER];
    const presented = Array.isArray(raw) ? raw[0] : raw;
    if (typeof presented !== 'string' || presented.length === 0) {
      await this.reject('missing_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }
    if (presented.length > MAX_BUZZ_SECRET_HEADER_LENGTH) {
      await this.reject('malformed_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 2: hash it -----------------------------------------------------
    const hash = createHash('sha256').update(presented).digest('hex');

    // --- Step 3: does that hash belong to anyone? ----------------------------
    // PRE-TENANT read, so it MUST go through the SECURITY DEFINER resolver
    // (migration 0056, the 0039 shape). A bare `organization.findFirst` here
    // matches ZERO rows under the least-privilege `landfall_app` role —
    // `organizations` is FORCE ROW LEVEL SECURITY and no `app.tenant_id` GUC is
    // set yet — which is the defect the Opsgenie and ingest-token guards both
    // shipped with once.
    const org = await resolveOrgByBuzzSecretHash(this.prisma, hash);
    if (!org) {
      await this.reject('secret_invalid', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 4: the URL's slug must be the secret's organization -----------
    // Same reason-free refusal as a wrong secret: distinguishing "right secret,
    // wrong URL" from "wrong secret" would confirm to a caller holding one
    // organization's secret that another slug exists.
    const slug = request.params?.slug;
    if (typeof slug !== 'string' || slug !== org.slug) {
      await this.reject('secret_invalid', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    request.buzzOrg = { id: org.id, slug: org.slug };
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   */
  private async reject(
    reason: BuzzRejectionReason,
    sourceIp: string,
  ): Promise<never> {
    // Best-effort, and belt-and-braces: the 401 must not DEPEND on the audit
    // promise. An audit store outage turning every refusal into a 500 would
    // both leak that something internal broke and teach Buzz's workflow runner
    // to retry.
    try {
      await this.rejections.record(BUZZ_AUDIT_SOURCE, reason, sourceIp);
    } catch {
      // Deliberately silent — see `WebhookRejectionAudit`'s header.
    }
    throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  private sourceIp(request: BuzzWebhookRequest): string {
    // Behind Caddy, so prefer the forwarded chain's first hop. Used ONLY as an
    // aggregation key for audit records — never for an authorization decision.
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
