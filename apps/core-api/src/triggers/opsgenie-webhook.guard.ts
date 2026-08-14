// opsgenie-webhook.guard.ts — the trust boundary for `POST /triggers/opsgenie`
// (task #381 / tasks.md T005, story #207).
//
// The route is PUBLIC, carries no session and no bearer token, and can open an
// incident. It is authenticated by proof that the caller holds THIS
// organization's own Opsgenie webhook shared secret, and by nothing else.
//
// WHY A PER-PROVIDER SECRET, NOT THE EXISTING `triggerIngestTokenHash`:
// research.md Decision 1 — that token has its own lifecycle and serves a
// different caller. Rotating one must never silently revoke the other, and the
// Opsgenie secret admits Opsgenie action payloads only, never the general
// ingest surface.
//
// THE ORDER OF THE CHECKS IS THE CONTRACT, not an optimization:
//
//   1. Secret header present, non-empty, plausibly sized — pure string work, no I/O.
//   2. SHA-256 of the presented value                    — pure CPU, no I/O.
//   3. Hash matches an organization                      — one indexed Postgres read.
//
// Step 1 costs nothing, so an unauthenticated flood is shed before it reaches
// Postgres at all (T025). Step 3 is unavoidable: with a per-tenant secret we
// cannot know which tenant is being addressed until the hash resolves it, which
// is also what makes a presented secret intrinsically bound to exactly one
// tenant — it cannot act cross-tenant.
//
// TWO INVARIANTS THIS GUARD MUST NEVER LOSE:
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE. A missing header, a malformed
//      one, and a well-formed secret matching no organization all return the
//      byte-identical `{"error":"unauthorized"}` (FR-003, T026). Anything else
//      makes the endpoint an oracle for which organizations exist or which have
//      configured Opsgenie. The reason goes to the audit log, never to the wire.
//   2. IT FAILS CLOSED. An organization whose `opsgenieWebhookSecretHash` is
//      still NULL — nobody has issued one — REFUSES every delivery, exactly as a
//      wrong secret does. That is why the lookup matches on the presented hash
//      rather than resolving an organization first and then comparing: a NULL
//      column can never equal a 64-character hex digest, so "not configured"
//      collapses into "no match" with no special case to get wrong.
//
// ─── SUCCESS-CRITERIA COVERAGE (T030/#408) ──────────────────────────────────
// Two of spec.md's success criteria are claims about THIS guard, and one is a
// claim about the path behind it. Recorded here rather than in a closing
// comment on an issue, so the evidence and the thing it is evidence for cannot
// drift apart without both being in the same diff.
//
// SC-003 — every rejection is byte-identical.
//   Unit:        `opsgenie-webhook.guard.spec.ts` → "the uniform refusal
//                (FR-003 / T026)": one body compared across all three causes,
//                plus a check that the reason reaches the audit log and never
//                the wire.
//   Integration: `test/integration/opsgenie-ingest.integration-spec.ts` → the
//                T022 block, which additionally compares header NAMES and
//                `content-length` between causes — the part "byte-identical"
//                means that a deep-equal on a parsed body does not establish.
//   DIVERGENCE: SC-003 enumerates its causes as "bad secret, malformed body,
//   unknown org". A malformed BODY is not a rejection on this route at all — it
//   is `202 {outcome:"ignored"}` by design (contracts/opsgenie-webhook.md,
//   asserted by T024), because a 4xx would provoke Opsgenie's own retry storm.
//   The three causes actually compared are the guard's own three:
//   `missing_secret`, `malformed_secret`, `secret_invalid` — the last being
//   SC-003's "unknown org", since with a per-tenant secret an unknown
//   organization and a wrong secret are the same miss.
//
// SC-004 — a burst is rejected before any database query executes.
//   Unit:        the same file's "cheap checks run before the database (T025)"
//                block, plus the #430/#431 blocks that resolve the guard from a
//                real Nest container over a recording Prisma double — including
//                an explicit CONTROL asserting the recorder DOES see a query
//                when one is issued, without which every "zero" proves nothing.
//   Integration: the T023 block, which measures the same property through the
//                whole real pipeline rather than the guard alone.
//   DIVERGENCE: SC-004's literal wording — "asserting zero DB calls on the
//   invalid-secret path" — is not true of the shipped design, and asserting it
//   would be asserting a bug. Two costs are deliberate and are pinned as
//   ceilings instead of driven to zero: (a) the FIRST refusal from a given
//   (source, ip, reason) flushes one aggregated `WebhookRejectionAudit` record,
//   which is the brake that keeps probing visible as a pattern; (b) a
//   well-formed secret matching no organization spends EXACTLY ONE indexed
//   read, unavoidably — see "step 3 is unavoidable" above. What is genuinely
//   zero, and is asserted as `toEqual([])`, is the steady state of a burst: the
//   structural rejection an actual flood runs in.
//
// SC-001 — under 5 seconds, webhook delivery to attributed incident.
//   VERIFIED BY INHERITANCE, deliberately, with NO dedicated timing assertion —
//   stated here so it is acknowledged rather than silently unverified. A
//   `Create` reaches `TriggersService`/incident creation, the same path every
//   other trigger source has used since feature 011 and already sub-second in
//   production; this feature adds one indexed hash lookup and one link-row read
//   in front of it. A new wall-clock assertion would measure CI's scheduler
//   rather than Landfall — the class of test that fails on a busy runner and is
//   then muted, leaving less signal than none. If this budget is ever genuinely
//   in doubt, the honest instrument is the existing OpenTelemetry span on the
//   ingest path, not a threshold in a test.
//
// ONE CAVEAT ON "GREEN", which the criteria's wording invites getting wrong.
// "Automated" and "executed" are not the same claim here, and the gap runs in
// both directions:
//
//   * The UNIT evidence runs through `verify` — on every push to `dev`/`main`
//     and on every PR that is READY FOR REVIEW. `ci.yml`'s `verify` job carries
//     `if: … github.event.pull_request.draft == false`, so it is skipped while
//     a PR is still a draft. A draft PR showing no red is showing nothing.
//   * The INTEGRATION evidence does not run automatically on any branch at all
//     — `integration` is `workflow_dispatch`-only on both `dev` and `main`
//     (PRs #364/#365), so even a merge into `dev` does not execute it.
//
// Both bodies of evidence are automated; neither is continuously executed by
// default. Anyone treating a green check as proof of SC-003/SC-004 should
// confirm which of the two actually ran.

import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PrismaService,
  resolveOrgByOpsgenieSecretHash,
} from '@landfall/persistence';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** The header Opsgenie is configured to present on every delivery. */
export const OPSGENIE_SECRET_HEADER = 'x-landfall-opsgenie-secret';

/** Audit label for every rejection recorded here. */
export const OG_AUDIT_SOURCE = 'opsgenie';

/**
 * Hard cap on the header bytes this endpoint will hash for an unauthenticated
 * caller. Issued secrets are 64 hex characters (32 random bytes); 4 KB leaves
 * absurd headroom while keeping the pre-authentication CPU cost bounded, so a
 * multi-megabyte header cannot buy an attacker a large SHA-256 per request.
 */
export const MAX_SECRET_HEADER_LENGTH = 4096;

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;

/** The tenant resolved from a presented Opsgenie webhook secret. */
export interface OpsgenieOrg {
  id: string;
  slug: string;
}

/** The request shape this guard reads and augments. */
export interface OpsgenieWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  /** Attached by this guard once authentication has fully passed. */
  opsgenieOrg?: OpsgenieOrg;
}

/** Why a delivery was refused. Recorded in the audit log, never returned. */
export type OpsgenieRejectionReason =
  | 'missing_secret'
  | 'malformed_secret'
  | 'secret_invalid';

@Injectable()
export class OpsgenieWebhookGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<OpsgenieWebhookRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Step 1: the secret header, before anything else ---------------------
    const raw = request.headers[OPSGENIE_SECRET_HEADER];
    const presented = Array.isArray(raw) ? raw[0] : raw;
    if (typeof presented !== 'string' || presented.length === 0) {
      await this.reject('missing_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }
    if (presented.length > MAX_SECRET_HEADER_LENGTH) {
      // Nothing this long could ever be an issued secret, and rejecting it here
      // keeps the hash below bounded. Same uniform 401 as every other refusal.
      await this.reject('malformed_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 2: hash it -----------------------------------------------------
    // Stored at rest as a SHA-256 hex digest, exactly as `triggerIngestTokenHash`
    // already is, so a database disclosure does not hand over live secrets.
    const hash = createHash('sha256').update(presented).digest('hex');

    // --- Step 3: does that hash belong to anyone? ----------------------------
    // PRE-TENANT read, so it MUST go through the SECURITY DEFINER resolver
    // (migration 0039). A bare
    // `organization.findFirst({ where: { opsgenieWebhookSecretHash } })` here
    // matches ZERO rows under the least-privilege `landfall_app` role —
    // `organizations` is FORCE ROW LEVEL SECURITY and no `app.tenant_id` GUC is
    // set yet — so every delivery was rejected as an invalid secret regardless
    // of what was actually presented. Same defect, same day, as the trigger
    // ingest guard next door.
    const org = await resolveOrgByOpsgenieSecretHash(this.prisma, hash);
    // `!org`, NOT `=== null`: the resolver returns `undefined` for an unknown
    // hash. A `=== null` test would be false for `undefined` and let an
    // unrecognized secret through this gate entirely.
    if (!org) {
      // NOTE: the RESPONSE is identical to a missing header's. Do not "improve"
      // this into a 403, or a distinct message — see invariant 1 above.
      await this.reject('secret_invalid', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }

    // Authenticated. Hand the resolved tenant downstream so the controller never
    // re-resolves it, and so it cannot read a tenant from the untrusted body.
    request.opsgenieOrg = { id: org.id, slug: org.slug };
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   *
   * Every reason goes through `WebhookRejectionAudit`'s AGGREGATED path
   * deliberately. Its individual-record path is reserved for PagerDuty's
   * `signature_invalid`, which is rare by construction because a forger must
   * first produce a syntactically valid HMAC header. An Opsgenie secret has no
   * such shape to get right: EVERY random string reaches step 3 and misses, so
   * auditing each one individually would turn a forged flood into precisely the
   * hash-chained-INSERT write amplifier that class was written to prevent.
   * Probing still stays visible as a per-(ip, reason) pattern with a count.
   */
  private async reject(
    reason: OpsgenieRejectionReason,
    sourceIp: string,
  ): Promise<never> {
    // Best-effort, and belt-and-braces: `WebhookRejectionAudit.record()` already
    // swallows its own failures, but the 401 must not DEPEND on that promise. An
    // audit store outage turning every refusal into a 500 would both leak that
    // something internal broke and hand Opsgenie a reason to retry the delivery.
    try {
      await this.rejections.record(OG_AUDIT_SOURCE, reason, sourceIp);
    } catch {
      // Deliberately silent: logging here would re-introduce the per-request
      // log line the aggregation in WebhookRejectionAudit exists to remove.
    }
    throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  private sourceIp(request: OpsgenieWebhookRequest): string {
    // Behind Caddy, so prefer the forwarded chain's first hop. Used ONLY as an
    // aggregation key for audit records — never for an authorization decision —
    // so its spoofability is not a weakness.
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
