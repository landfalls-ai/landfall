// alertmanager-webhook.guard.ts — the trust boundary for `POST /triggers/alertmanager`
// (20260824-otel-collector, US3, FR-008b). MIRRORS `opsgenie-webhook.guard.ts` almost verbatim —
// same credential model (research.md R4: Opsgenie's static-shared-secret-header shape is the
// only one Alertmanager's `http_config` can actually produce; it cannot compute an HMAC the way
// PagerDuty's guard verifies), same invariants, same check ordering. Divergences from that file
// are called out explicitly below; everything else is deliberately identical.
//
// The route is PUBLIC (per FR-008a it must be — the same public integration surface a real
// external customer's own Prometheus/Alertmanager deployment would call), carries no session and
// no bearer token, and can open an incident. It is authenticated by proof that the caller holds
// THIS organization's own Alertmanager webhook shared secret, and by nothing else.
//
// WHY A PER-ORGANIZATION SECRET, NOT THE EXISTING `triggerIngestTokenHash` OR
// `opsgenieWebhookSecretHash`: each of the three has its own lifecycle and serves a different
// caller. Rotating one must never silently revoke another, and this one admits Alertmanager
// payloads only, never the general ingest surface or Opsgenie's own webhook.
//
// THE ORDER OF THE CHECKS IS THE CONTRACT, not an optimization:
//
//   1. Secret header present, non-empty, plausibly sized — pure string work, no I/O.
//   2. SHA-256 of the presented value                    — pure CPU, no I/O.
//   3. Hash matches an organization                      — one indexed Postgres read, through
//      migration 0047's SECURITY DEFINER resolver (a bare pre-tenant read matches zero rows under
//      the FORCE-RLS `landfall_app` role — the exact defect `opsgenie-webhook.guard.ts`'s own
//      header records having already broken this endpoint's sibling twice).
//
// TWO INVARIANTS THIS GUARD MUST NEVER LOSE (identical to Opsgenie's):
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE — contracts/alertmanager-webhook.md.
//   2. IT FAILS CLOSED — a NULL `alertmanagerWebhookSecretHash` refuses every delivery exactly as
//      a wrong secret does, because a NULL column can never equal a 64-character hex digest.

import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PrismaService,
  resolveOrgByAlertmanagerSecretHash,
} from '@landfall/persistence';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** The header Alertmanager's `http_config` is configured to present on every delivery. */
export const ALERTMANAGER_SECRET_HEADER = 'x-landfall-alertmanager-secret';

/** Audit label for every rejection recorded here. */
export const AM_AUDIT_SOURCE = 'alertmanager';

/** Same bound as `OpsgenieWebhookGuard`'s — issued secrets are 64 hex characters (32 random
 * bytes); this leaves absurd headroom while keeping the pre-authentication CPU cost bounded. */
export const MAX_SECRET_HEADER_LENGTH = 4096;

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;

/** The tenant resolved from a presented Alertmanager webhook secret. */
export interface AlertmanagerOrg {
  id: string;
  slug: string;
}

/** The request shape this guard reads and augments. */
export interface AlertmanagerWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  /** Attached by this guard once authentication has fully passed. */
  alertmanagerOrg?: AlertmanagerOrg;
}

/** Why a delivery was refused. Recorded in the audit log, never returned. */
export type AlertmanagerRejectionReason =
  | 'missing_secret'
  | 'malformed_secret'
  | 'secret_invalid';

@Injectable()
export class AlertmanagerWebhookGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AlertmanagerWebhookRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Step 1: the secret header, before anything else ---------------------
    const raw = request.headers[ALERTMANAGER_SECRET_HEADER];
    const presented = Array.isArray(raw) ? raw[0] : raw;
    if (typeof presented !== 'string' || presented.length === 0) {
      await this.reject('missing_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }
    if (presented.length > MAX_SECRET_HEADER_LENGTH) {
      await this.reject('malformed_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 2: hash it -----------------------------------------------------
    const hash = createHash('sha256').update(presented).digest('hex');

    // --- Step 3: does that hash belong to anyone? ----------------------------
    // PRE-TENANT read, so it MUST go through the SECURITY DEFINER resolver (migration 0047).
    const org = await resolveOrgByAlertmanagerSecretHash(this.prisma, hash);
    // `!org`, NOT `=== null`: the resolver returns `undefined` for an unknown hash.
    if (!org) {
      await this.reject('secret_invalid', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // Authenticated. Hand the resolved tenant downstream so the controller never re-resolves it,
    // and so it cannot read a tenant from the untrusted body.
    request.alertmanagerOrg = { id: org.id, slug: org.slug };
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so TypeScript
   * understands control flow does not continue past a rejection.
   *
   * Every reason goes through `WebhookRejectionAudit`'s AGGREGATED path, matching
   * `OpsgenieWebhookGuard`'s own reasoning exactly: a random header string has no shape to get
   * right, so EVERY forged value reaches step 3 and misses, and auditing each one individually
   * would turn a flood into the hash-chained-INSERT write amplifier that class was written to
   * prevent.
   */
  private async reject(
    reason: AlertmanagerRejectionReason,
    sourceIp: string,
  ): Promise<never> {
    try {
      await this.rejections.record(AM_AUDIT_SOURCE, reason, sourceIp);
    } catch {
      // Deliberately silent: logging here would re-introduce the per-request log line the
      // aggregation in WebhookRejectionAudit exists to remove.
    }
    throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  private sourceIp(request: AlertmanagerWebhookRequest): string {
    // Behind Caddy, so prefer the forwarded chain's first hop. Used ONLY as an aggregation key
    // for audit records — never for an authorization decision — so its spoofability is not a
    // weakness. Alertmanager itself calls this endpoint from the SAME instance (FR-008a's
    // hairpin), so its own source IP is this instance's own — a fact for the audit log, not a
    // trust decision.
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
