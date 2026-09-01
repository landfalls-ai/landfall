// slack-signature.guard.ts — the trust boundary for
// `POST /triggers/slack/:slug` (Landfall Edge US8, T197/T198).
//
// The route is PUBLIC, carries no session and no bearer token, and it CASTS A
// VOTE on a live incident. It is authenticated by proof that the caller holds
// this organization's own Slack app signing secret, and by nothing else.
//
// ── WHAT TRANSFERS FROM `PagerDutySignatureGuard`, AND WHAT DOES NOT ────────
//
// The GUARD SHAPE transfers wholesale, and every part of it is load-bearing:
// ordered cheap-checks-first, a uniform reason-free 401 that makes the route
// non-enumerable, unconditional fail-closed, `WebhookRejectionAudit`
// aggregation, and a raw-body read under a hard cap. Those properties are not
// re-derived here; see `pagerduty-signature.guard.ts`'s header for why each one
// is a contract rather than a preference.
//
// The HMAC HELPER DOES NOT TRANSFER, and assuming it did would produce a guard
// that refuses every genuine delivery:
//
//   PagerDuty  HMAC-SHA256(secret, rawBody)
//   Slack      HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody), ~5 min
//
// `verifySlackSignature` (`libs/triggers/src/slack.ts`) is the Slack half.
// `hexEquals` IS shared, exported from `pagerduty.ts` rather than copied.
//
// ── THE ORDER OF THE CHECKS IS THE CONTRACT ────────────────────────────────
//
//   1. Signature header present and parseable   — pure string work, no I/O.
//   2. Timestamp header present, integer, fresh — pure string work, no I/O.
//   3. Raw body read, under a hard byte cap     — bounded memory, no I/O.
//   4. Body parses as a Slack interactivity     — pure string work, no I/O.
//   5. Slug resolves to an organization         — one indexed Postgres read.
//   6. Tenant has ≥1 signing secret configured  — cached 60s.
//   7. HMAC matches one of them                 — constant-time.
//
// Steps 1-4 cost nothing but CPU, so an unauthenticated flood is shed before it
// reaches Postgres or the secret store. Steps 5-6 are the unavoidable cost of a
// PER-TENANT secret: we cannot know which secret to check against until we know
// which tenant is being addressed.
//
// ⚠️ THE REPLAY WINDOW IS CHECKED BEFORE THE HMAC, AND IT MATTERS MORE HERE
// THAN ON A NOTIFICATION SINK. What is behind this route is a VOTE. A captured
// delivery replayed later re-casts it, at a moment its author did not choose,
// on a proposal whose standing has moved. Slack's own five-minute window is
// applied in BOTH directions — a timestamp far in the future is refused too,
// because a clock an attacker controls is not a reason to accept a signature
// indefinitely.
//
// ⚠️ IT FAILS CLOSED, AND THE COMMON CASE IS A REFUSAL. An organization that
// connected Slack for notifications and never configured a signing secret has
// an EMPTY secret set, and an empty set refuses every delivery exactly as a
// wrong signature does. That is what keeps this route inert for every tenant
// that has not deliberately opted into vote-from-chat — the same "not
// configured collapses into no match, with no special case to get wrong"
// property `OpsgenieWebhookGuard` invariant 2 documents.

import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  SLACK_SIGNATURE_HEADER,
  SLACK_TIMESTAMP_HEADER,
  checkSlackDeliveryShape,
  parseSlackInteractivityBody,
  verifySlackSignature,
  type SlackInteractivityPayload,
  type SlackRejectionReason,
} from '@landfall/triggers';
import { SlackWebhookSecrets } from './slack-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** Audit label for every rejection recorded here. */
export const SLACK_AUDIT_SOURCE = 'slack';

/**
 * Hard cap on the bytes this endpoint reads from an unauthenticated request.
 *
 * THIS CHECK IS THE BACKSTOP, NOT THE BOUND — the bound that binds first is the
 * route-scoped parser registered ahead of the global one in `main.ts` (see
 * `slack-body-limit.ts`), because Express has already buffered whatever its
 * parser accepted by the time any guard runs. What survives to reach this check
 * is a body no parser handled at all, read through `readStream`.
 */
export const MAX_BODY_BYTES = 512 * 1024;

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;
const UNIFORM_BAD_REQUEST = { error: 'bad_request' } as const;

/** The request shape this guard reads and augments. */
export interface SlackInteractivityRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string>;
  ip?: string;
  rawBody?: Buffer;
  body?: unknown;
  /** Attached by this guard once verification has fully passed. */
  slackPayload?: SlackInteractivityPayload;
  /** The verified tenant — resolved here so the controller never re-resolves. */
  slackOrg?: { id: string; slug: string };
}

@Injectable()
export class SlackSignatureGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SlackWebhookSecrets,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SlackInteractivityRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Steps 1-2: the two headers, before anything else ---------------------
    // PRESENT, PARSEABLE *AND FRESH*, all here, because the whole point of the
    // ordering is that a trivially-rejectable request costs nothing but string
    // work. A header of literal garbage is as free to reject as a missing one,
    // and a replayed delivery is free to reject too — deferring either to the
    // full verification below would buy the sender a Postgres read and a
    // secret-store resolution first. `checkSlackDeliveryShape` is the SAME
    // implementation `verifySlackSignature` runs, exported so this cannot drift
    // into a second, laxer copy of the rules.
    const signature = this.header(request, SLACK_SIGNATURE_HEADER);
    const timestamp = this.header(request, SLACK_TIMESTAMP_HEADER);
    const shape = checkSlackDeliveryShape({ signature, timestamp, nowMs: Date.now() });
    if (!shape.ok) {
      await this.reject(shape.reason, sourceIp, 'unauthorized');
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 3: the raw body, under a hard cap ------------------------------
    // MUST be the exact bytes Slack signed. A re-serialized form body differs in
    // field order and percent-encoding, and every signature would fail — which
    // would look, from the outside, like a signing-secret problem rather than
    // like a bug here.
    const rawBody = await this.readRawBody(request);
    if (rawBody === undefined) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 4: is it even a Slack interactivity payload? --------------------
    // Checked BEFORE the tenant lookup so junk never costs a database read.
    const payload = parseSlackInteractivityBody(rawBody);
    if (payload === null) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false;
    }

    // --- Step 5: the addressed organization ----------------------------------
    // The slug is ATTACKER-SUPPLIED TEXT and authenticates nothing. It selects
    // which secret the signature is checked against; the signature is the proof.
    const slug = request.params?.slug ?? '';
    // #1166 class: pre-tenant resolution via the SECURITY DEFINER helper — a
    // bare by-slug read matches zero rows under the `landfall_app` FORCE-RLS
    // role, which would uniformly reject every correctly-signed delivery.
    const resolvedId =
      slug.length > 0 && slug.length <= 100
        ? await resolveTenantIdBySlug(this.prisma, slug)
        : undefined;
    if (!resolvedId) {
      // NOTE the reason recorded is `unknown_org` but the RESPONSE is the same
      // uniform 401 a wrong signature gets. That symmetry is the
      // anti-enumeration property — do not "improve" this into a 404.
      //
      // ⚠️ AND THE SLUG IS NOT RECORDED HERE. For an unknown organization it is
      // arbitrary attacker-supplied text, and carrying it into audit metadata
      // would let anyone write chosen strings into the audit store one refusal
      // at a time. It is attached below only once it has resolved to a real
      // organization — the same distinction `PagerDutySignatureGuard` makes.
      await this.reject('unknown_org', sourceIp, 'unauthorized');
      return false;
    }

    // --- Steps 6-7: the secrets, then the signature ---------------------------
    const secrets = await this.secrets.forTenant(resolvedId);
    const result = verifySlackSignature({
      rawBody,
      signature,
      timestamp,
      secrets,
      nowMs: Date.now(),
    });
    if (!result.ok) {
      await this.reject(result.reason, sourceIp, 'unauthorized', { slug });
      return false;
    }

    // Verified. Hand the parsed payload and the resolved org downstream so the
    // controller never re-parses, and so it cannot accidentally read the
    // unverified body.
    request.slackPayload = payload;
    request.slackOrg = { id: resolvedId, slug };
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   *
   * `signature_invalid` reaches `WebhookRejectionAudit`'s INDIVIDUAL path (it is
   * in that class's own high-signal set) — rare by construction, because a
   * forger must first produce a syntactically valid `v0=<64 hex>` header AND a
   * timestamp inside the replay window. Everything else aggregates, so a forged
   * flood cannot become the hash-chained-INSERT write amplifier that class
   * exists to prevent.
   */
  private async reject(
    reason: SlackRejectionReason | 'unknown_org',
    sourceIp: string,
    kind: 'unauthorized' | 'bad_request',
    metadata: Record<string, unknown> = {},
  ): Promise<never> {
    // Best-effort, and belt-and-braces: `record()` already swallows its own
    // failures, but the 401 must not DEPEND on that promise.
    try {
      await this.rejections.record(SLACK_AUDIT_SOURCE, reason, sourceIp, metadata);
    } catch {
      // Deliberately silent: logging here would re-introduce the per-request
      // log line the aggregation in WebhookRejectionAudit exists to remove.
    }
    throw kind === 'bad_request'
      ? new BadRequestException(UNIFORM_BAD_REQUEST)
      : new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  private header(request: SlackInteractivityRequest, name: string): string | undefined {
    const raw = request.headers[name];
    return Array.isArray(raw) ? raw[0] : raw;
  }

  /**
   * The exact bytes of the request, as a string; `undefined` when absent or
   * over the cap.
   *
   * `rawBody: true` in `main.ts` installs a `verify` hook on every parser Nest
   * registers — including the urlencoded ones — so the bytes survive for
   * `application/x-www-form-urlencoded`. The stream fallback covers a body no
   * parser touched, and carries the same hard cap, because an unbounded read on
   * a public endpoint is a memory-exhaustion vector reachable before any
   * authentication.
   */
  private async readRawBody(request: SlackInteractivityRequest): Promise<string | undefined> {
    if (request.rawBody && request.rawBody.length > 0) {
      return request.rawBody.length > MAX_BODY_BYTES
        ? undefined
        : request.rawBody.toString('utf8');
    }
    if (typeof request.body === 'string' && request.body.length > 0) {
      return request.body.length > MAX_BODY_BYTES ? undefined : request.body;
    }
    return this.readStream(request);
  }

  private async readStream(request: SlackInteractivityRequest): Promise<string | undefined> {
    const stream = request as unknown as AsyncIterable<Buffer> & {
      readable?: boolean;
      readableEnded?: boolean;
    };
    if (stream.readableEnded === true || stream.readable === false) {
      return undefined;
    }
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          return undefined;
        }
        chunks.push(chunk);
      }
      return total === 0 ? undefined : Buffer.concat(chunks).toString('utf8');
    } catch {
      return undefined;
    }
  }

  private sourceIp(request: SlackInteractivityRequest): string {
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
