// pagerduty-signature.guard.ts — the trust boundary for PagerDuty Webhooks v3
// (task #237, story #206).
//
// `POST /triggers/pagerduty/:slug` is PUBLIC, carries no bearer token, and can
// create an incident. It is authenticated by proof that the caller holds the
// tenant's own webhook signing secret, and by nothing else.
//
// THE ORDER OF THE CHECKS IS THE CONTRACT, not an optimization:
//
//   1. Signature header present and parseable  — pure string work, no I/O.
//   2. Raw body read, under a hard byte cap    — bounded memory, no I/O.
//   3. Envelope parses as PagerDuty v3         — pure string work, no I/O.
//   4. Slug resolves to an organization        — one indexed Postgres read.
//   5. Tenant has ≥1 webhook secret configured — cached 60s (see
//                                                pagerduty-secrets.ts).
//   6. HMAC-SHA256 matches one of them         — constant-time.
//
// Steps 1-3 cost nothing but CPU, so an unauthenticated flood is shed before it
// reaches Postgres or the secret store. Steps 4-5 are the unavoidable cost of a
// PER-TENANT secret: we cannot know which secret to check against until we know
// which tenant is being addressed. That is why the secret lookup is cached and
// why the route is throttled at the controller.
//
// TWO INVARIANTS THIS GUARD MUST NEVER LOSE:
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE, and an unknown slug is
//      indistinguishable from a real slug with a wrong signature. Otherwise the
//      endpoint is a customer-enumeration oracle: anyone could probe slugs and
//      read off which organizations exist from the difference in responses. The
//      reason goes to the audit log.
//   2. IT FAILS CLOSED. No configured secret, an unresolvable slug, a secret
//      store that is down — all of them REFUSE. There is no branch anywhere that
//      treats "could not verify" as "verified".

import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  PD_SIGNATURE_HEADER,
  parsePdSignatureHeader,
  parsePdWebhookEnvelope,
  verifyPdSignature,
  type PdRejectionReason,
  type PdWebhookEvent,
} from '@landfall/triggers';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** Audit label for every rejection recorded here. */
export const PD_AUDIT_SOURCE = 'pagerduty';

/**
 * Hard cap on the bytes this endpoint reads from an unauthenticated request.
 * PagerDuty v3 payloads are a few KB; 512 KB leaves generous headroom while
 * keeping the pre-authentication memory cost bounded.
 *
 * THIS CHECK IS THE BACKSTOP, NOT THE BOUND. By the time a guard runs, Express
 * has already buffered whatever its body parser accepted — a check here can
 * refuse bytes, it cannot un-allocate them. The bound that binds first is the
 * route-scoped parser registered ahead of the global 12 MB one in `main.ts`;
 * see `pagerduty-body-limit.ts`. What survives to reach this check is a body no
 * parser handled at all (a non-JSON content type, read through `readStream`),
 * which is exactly the case the cap below still has to cover.
 */
export const MAX_BODY_BYTES = 512 * 1024;

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;
const UNIFORM_BAD_REQUEST = { error: 'bad_request' } as const;

/** The request shape this guard reads and augments. */
export interface PagerDutyIngestRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string>;
  ip?: string;
  rawBody?: Buffer;
  body?: unknown;
  /** Attached by this guard once verification has fully passed. */
  pdEvent?: PdWebhookEvent | { unsupported: true };
  /** The verified tenant — resolved here so the controller never re-resolves. */
  pdOrg?: { id: string; slug: string };
}

@Injectable()
export class PagerDutySignatureGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: PagerDutyWebhookSecrets,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PagerDutyIngestRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Step 1: the signature header, before anything else ------------------
    // PRESENT *AND PARSEABLE*, both here, because the whole point of step 1 is
    // that a trivially-rejectable request costs nothing but string work. A
    // header of literal garbage is as free to reject as a missing one, and
    // deferring the shape check to `verifyPdSignature` (step 6) would buy the
    // sender a Postgres read and a secret-store resolution first.
    const rawHeader = request.headers[PD_SIGNATURE_HEADER];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (typeof header !== 'string' || header.length === 0) {
      await this.reject('missing_signature', sourceIp, 'unauthorized');
      return false; // unreachable; keeps control flow explicit for readers
    }
    if (parsePdSignatureHeader(header).length === 0) {
      // Zero syntactically-valid `v1=<64 hex>` candidates: nothing here could
      // ever match, whoever sent it. Same uniform 401 as every other refusal.
      await this.reject('malformed_signature', sourceIp, 'unauthorized');
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 2: the raw body, under a hard cap ------------------------------
    // MUST be the exact bytes PagerDuty signed. A re-serialized parsed object
    // would differ in key order and whitespace, and every signature would fail.
    const rawBody = await this.readRawBody(request);
    if (rawBody === undefined) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 3: is it even a PagerDuty v3 envelope? -------------------------
    // Checked BEFORE the tenant lookup so junk never costs a database read.
    const parsed = parsePdWebhookEnvelope(this.parseJson(rawBody));
    if (parsed === null) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false;
    }

    // --- Step 4: the addressed organization ----------------------------------
    // The slug is ATTACKER-SUPPLIED TEXT and authenticates nothing. It selects
    // which secret the signature is checked against; the signature is the proof.
    const slug = request.params?.slug ?? '';
    // #1166: pre-tenant resolution via the SECURITY DEFINER helper — a bare
    // by-slug read matches zero rows under the landfall_app FORCE-RLS role,
    // which would uniformly reject every correctly-signed delivery.
    const resolvedId =
      slug.length > 0 && slug.length <= 100
        ? await resolveTenantIdBySlug(this.prisma, slug)
        : undefined;
    const org = resolvedId ? { id: resolvedId, slug } : null;
    if (org === null) {
      // NOTE the reason recorded is `unknown_org` but the RESPONSE is the same
      // uniform 401 a wrong signature gets. That symmetry is the anti-enumeration
      // property — do not "improve" this into a 404.
      await this.reject('unknown_org', sourceIp, 'unauthorized');
      return false;
    }

    // --- Steps 5-6: the secret, then the signature ---------------------------
    const secrets = await this.secrets.forTenant(org.id);
    const result = verifyPdSignature({ rawBody, header, secrets });
    if (!result.ok) {
      await this.reject(result.reason, sourceIp, 'unauthorized', { slug: org.slug });
      return false;
    }

    // Verified. Hand the parsed envelope and the resolved org downstream so the
    // controller never re-parses, and so it cannot accidentally read the
    // unverified body.
    request.pdEvent = parsed;
    request.pdOrg = org;
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   */
  private async reject(
    reason: PdRejectionReason | 'unknown_org',
    sourceIp: string,
    kind: 'unauthorized' | 'bad_request',
    metadata: Record<string, unknown> = {},
  ): Promise<never> {
    await this.rejections.record(PD_AUDIT_SOURCE, reason, sourceIp, metadata);
    throw kind === 'bad_request'
      ? new BadRequestException(UNIFORM_BAD_REQUEST)
      : new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  /**
   * The exact bytes of the request, as a string; `undefined` when absent or over
   * the cap.
   *
   * `rawBody: true` in `main.ts` captures the bytes for any content type a
   * registered parser handled, which covers PagerDuty's `application/json`. The
   * stream fallback exists for the same reason feature 040 needed one — a body
   * no parser touched is otherwise invisible — and it carries the same hard cap,
   * because an unbounded read on a public endpoint is a memory-exhaustion vector
   * reachable before any authentication.
   */
  private async readRawBody(request: PagerDutyIngestRequest): Promise<string | undefined> {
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

  private async readStream(request: PagerDutyIngestRequest): Promise<string | undefined> {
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

  private parseJson(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }

  private sourceIp(request: PagerDutyIngestRequest): string {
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
