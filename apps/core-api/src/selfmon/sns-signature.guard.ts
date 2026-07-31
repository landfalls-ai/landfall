// sns-signature.guard.ts — the trust boundary (feature 040, T021, FR-005/FR-008).
//
// Implements steps 1-9 of contracts/sns-ingest.md §6, in that exact order.
// The ORDERING IS THE CONTRACT, not an optimization: it is what makes a public,
// unauthenticated-by-URL, incident-creating endpoint safe to expose. Steps 2-6
// are pure in-process string work with no I/O of ANY kind, so an unauthenticated
// flood is rejected on string comparisons and never reaches the network or the
// database.
//
// TWO invariants this guard must never lose:
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE. Distinguishing "bad topic ARN"
//      from "bad signature" hands an attacker an oracle for probing our
//      configuration one bit at a time. The reason goes to the audit log.
//   2. IT FAILS CLOSED. An unset `SELFMON_SNS_TOPIC_ARN` or `SELFMON_ORG_SLUG`
//      yields 503, never "accept everything". A misconfiguration must be a
//      visible outage of the feature, not a silent removal of its guard.

import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  CertCache,
  fetchCertificate,
  isSnsMessageType,
  parseSnsEnvelope,
  verifySnsEnvelope,
  type CertFetcher,
  type SnsEnvelope,
} from '@landfall/self-monitoring';
import { SelfMonRejectionAudit, type RejectionReason } from './rejection-audit';

/**
 * DI token for the signing-certificate transport, bound to the real HTTPS
 * fetcher in `selfmon.module.ts`.
 *
 * This is a provider, NOT a test bypass. Integration tests override the
 * TRANSPORT that retrieves a public key; the canonical-string construction, the
 * host allow-list, the ARN pin, the freshness window and the RSA-SHA256
 * verification all still run for real against a real signature. There is no code
 * path anywhere that skips verification.
 */
export const SELFMON_CERT_FETCHER = Symbol('SELFMON_CERT_FETCHER');

/**
 * Hard cap on the bytes this endpoint will read from an unauthenticated request.
 * SNS caps a message at 256 KB; 512 KB leaves headroom for the envelope while
 * keeping the pre-authentication memory cost bounded.
 */
export const MAX_BODY_BYTES = 512 * 1024;

/** The request shape this guard reads and augments. */
export interface SnsIngestRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  rawBody?: Buffer;
  body?: unknown;
  /** Attached by this guard once verification has fully passed. */
  snsEnvelope?: SnsEnvelope;
}

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;
const UNIFORM_BAD_REQUEST = { error: 'bad_request' } as const;
const UNIFORM_UNAVAILABLE = { error: 'unavailable' } as const;

@Injectable()
export class SnsSignatureGuard implements CanActivate {
  /**
   * One bounded cache for the whole process. The signing-cert host is pinned to
   * a single value, so this holds effectively one entry.
   */
  private readonly certCache = new CertCache();

  constructor(
    private readonly config: AppConfigService,
    private readonly rejections: SelfMonRejectionAudit,
    @Inject(SELFMON_CERT_FETCHER)
    private readonly fetchCert: CertFetcher = fetchCertificate,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SnsIngestRequest>();
    const sourceIp = this.sourceIp(request);
    const selfmon = this.config.selfMonitoring;

    // --- Step 2: the zero-cost header pre-filter -----------------------------
    // Headers are attacker-settable and NEVER trusted for anything
    // authoritative; this is purely a free way to shed obvious junk before we
    // spend a JSON parse on it. Every real check below reads the BODY.
    const headerType = request.headers['x-amz-sns-message-type'];
    const headerValue = Array.isArray(headerType) ? headerType[0] : headerType;
    if (!isSnsMessageType(headerValue)) {
      await this.reject('missing_header', sourceIp, 'bad_request');
    }

    // --- Step 3: parse + schema-validate the envelope (FR-008) ---------------
    const parsedBody = await this.readBody(request);
    if (parsedBody === undefined) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
    }
    const envelope = parseSnsEnvelope(parsedBody);
    if (envelope === null) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false; // unreachable; keeps the control flow explicit for readers
    }

    // The header must agree with the (authoritative) body. A mismatch is not
    // something a genuine SNS delivery ever produces.
    if (envelope.Type !== headerValue) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
    }

    // --- Fail closed BEFORE any verification when unconfigured ---------------
    // Checked here rather than at step 9 so an unconfigured deployment cannot
    // reach the cert fetch at all. `verifySnsEnvelope` also refuses an empty
    // expected ARN independently — two independent reasons it cannot fall open.
    if (selfmon.topicArn === '' || selfmon.orgSlug === '') {
      await this.rejections.record('not_configured', sourceIp);
      throw new ServiceUnavailableException(UNIFORM_UNAVAILABLE);
    }

    // --- Steps 4-8: ARN pin, version, freshness, cert URL, signature ---------
    const result = await verifySnsEnvelope(envelope as Record<string, unknown> & { Type: string }, {
      expectedTopicArn: selfmon.topicArn,
      region: selfmon.region,
      fetchCert: this.fetchCert,
      cache: this.certCache,
    });

    if (!result.ok) {
      await this.reject(result.reason as RejectionReason, sourceIp, 'unauthorized', {
        messageType: envelope.Type,
      });
    }

    // Verified. Hand the parsed envelope downstream so the controller never
    // re-parses (and so it can never accidentally read the unverified body).
    request.snsEnvelope = envelope;
    return true;
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   */
  private async reject(
    reason: RejectionReason,
    sourceIp: string,
    kind: 'unauthorized' | 'bad_request',
    metadata: Record<string, unknown> = {},
  ): Promise<never> {
    await this.rejections.record(reason, sourceIp, metadata);
    throw kind === 'bad_request'
      ? new BadRequestException(UNIFORM_BAD_REQUEST)
      : new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  /**
   * JSON-decodes the request body; `undefined` when it is absent or not JSON.
   *
   * SNS SENDS JSON WITH `Content-Type: text/plain`. Express's JSON parser will
   * not touch that content type, and no `text/*` parser is registered
   * app-wide — so for a genuine SNS delivery there is NO parsed `body` AND NO
   * `rawBody` (Nest's `rawBody: true` only captures bytes that a registered
   * parser actually processed). Getting this wrong is silent and total: every
   * real message becomes an empty body and a confusing "malformed payload",
   * while every hand-crafted `application/json` test passes.
   *
   * Three sources, in order of preference, so the route works no matter which
   * parser did or did not run:
   *   1. `req.rawBody`         — a parser ran and captured the bytes.
   *   2. `req.body`            — a parser ran and produced an object/string.
   *   3. the raw stream        — nothing ran; read it here, WITH A HARD CAP.
   *
   * The cap matters: this is a public endpoint, so an unbounded read would be a
   * memory-exhaustion vector reachable before any authentication.
   */
  private async readBody(request: SnsIngestRequest): Promise<unknown | undefined> {
    if (request.rawBody && request.rawBody.length > 0) {
      return this.parseJson(request.rawBody.toString('utf8'));
    }
    if (request.body !== undefined && request.body !== null && typeof request.body === 'object') {
      // An empty `{}` from a parser that ran on a bodyless request is not a body.
      if (Object.keys(request.body as Record<string, unknown>).length > 0) {
        return request.body;
      }
    }
    if (typeof request.body === 'string' && request.body.length > 0) {
      return this.parseJson(request.body);
    }

    const raw = await this.readStream(request);
    return raw === undefined ? undefined : this.parseJson(raw);
  }

  /** Reads the unconsumed request stream, capped at {@link MAX_BODY_BYTES}. */
  private async readStream(request: SnsIngestRequest): Promise<string | undefined> {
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

  private parseJson(raw: string): unknown | undefined {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }

  private sourceIp(request: SnsIngestRequest): string {
    // Behind Caddy, so prefer the forwarded chain's first hop; fall back to the
    // socket address. Used ONLY as an aggregation key for audit records — never
    // for an authorization decision — so its spoofability is not a weakness.
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
