// github-webhook-signature.guard.ts — the trust boundary for the GitHub App
// webhook (feature 20260818, US6, research D8(a)).
//
// `POST /triggers/github` is PUBLIC, carries no bearer token, and can create
// an incident. It is authenticated by proof that the caller holds the
// PLATFORM's own App webhook secret — not a per-tenant one, because a GitHub
// App has exactly ONE webhook URL and ONE webhook secret, platform-wide.
// This is the load-bearing difference from `pagerduty-signature.guard.ts`:
// PagerDuty's tenant is named in the URL (`/triggers/pagerduty/:slug`), so it
// resolves slug→tenant BEFORE checking a per-tenant secret. GitHub's tenant
// is only discoverable from `installation.id` INSIDE the (still unverified at
// that point) body, so this guard verifies the signature FIRST, against the
// one platform secret, and only THEN resolves which tenant the now-trusted
// `installation.id` belongs to.
//
// THE ORDER OF THE CHECKS IS THE CONTRACT, same discipline
// `pagerduty-signature.guard.ts` documents:
//   1. Signature header present and well-formed  — pure string work, no I/O.
//   2. Raw body read, under a hard byte cap       — bounded memory, no I/O.
//   3. HMAC verified against the platform secret  — one AppConfigService read
//                                                    (in-process, no I/O).
//   4. Body parsed as JSON, installation.id read  — pure, no I/O.
//   5. installation.id → tenant, via the migration `0041` SECURITY DEFINER
//      resolver — one indexed Postgres read, ONLY reached once the delivery
//      is already proven authentic.
//
// TWO INVARIANTS THIS GUARD MUST NEVER LOSE (identical to PagerDuty's own):
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE. A bad signature and a
//      signature-valid-but-unresolvable installation.id return the IDENTICAL
//      401 — never a distinguishing 404 — so the endpoint cannot be used to
//      enumerate which installations/tenants are connected. The reason goes
//      to `webhook-rejection-audit.ts` only.
//   2. IT FAILS CLOSED. A missing platform secret, an unparseable body, an
//      unresolvable installation — all of them REFUSE.
//
// `ping` IS THE ONE DELIBERATE EXCEPTION TO STEP 5: GitHub sends a `ping`
// event the moment the webhook URL is saved on the App itself — BEFORE any
// org has installed it, so there is no `installation.id` to resolve yet, and
// requiring one would make the App's own initial webhook test fail. A `ping`
// still has to pass steps 1-3 (it is still a real HMAC-verified delivery from
// GitHub), it just never reaches step 5.

import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveGithubInstallation, orgByTenantId } from '@landfall/persistence';
import {
  GITHUB_DELIVERY_HEADER,
  GITHUB_EVENT_HEADER,
  GITHUB_SIGNATURE_HEADER,
  verifyGithubSignature,
  type GithubSignatureRejection,
} from '@landfall/triggers';
import { WebhookRejectionAudit } from './webhook-rejection-audit';
import type { GithubTriggerOrg } from './github-webhook.types';

/** Audit label for every rejection recorded here. */
export const GITHUB_AUDIT_SOURCE = 'github';

/**
 * Hard cap on the bytes this endpoint reads from an unauthenticated request.
 * GitHub webhook payloads run larger than PagerDuty's (a `pull_request`-shaped
 * event embeds a full PR body), but the events this feature actually routes
 * (alerts, workflow runs) are small; 1 MB is generous headroom while keeping
 * the pre-authentication memory cost bounded. Mirrors `MAX_BODY_BYTES` in
 * `pagerduty-signature.guard.ts`. MUST stay in step with
 * `GITHUB_WEBHOOK_BODY_LIMIT` in `github-body-limit.ts` — that is the bound
 * that binds first; this one is the backstop for a body no parser handled.
 */
export const MAX_BODY_BYTES = 1024 * 1024;

const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;
const UNIFORM_BAD_REQUEST = { error: 'bad_request' } as const;

/** The request shape this guard reads and augments. */
export interface GithubWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  rawBody?: Buffer;
  body?: unknown;
  /** Attached once verification has fully passed. Absent for a `ping`. */
  githubOrg?: GithubTriggerOrg;
  githubEventType?: string;
  githubDeliveryId?: string;
  githubBody?: Record<string, unknown>;
  /** True for a `ping` delivery — verified, but with no installation to resolve. */
  githubPing?: boolean;
}

@Injectable()
export class GithubWebhookSignatureGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly rejections: WebhookRejectionAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GithubWebhookRequest>();
    const sourceIp = this.sourceIp(request);

    // --- Step 1: the signature header, before anything else -----------------
    const rawHeader = request.headers[GITHUB_SIGNATURE_HEADER];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (typeof header !== 'string' || header.length === 0) {
      await this.reject('missing_signature', sourceIp, 'unauthorized');
      return false; // unreachable; keeps control flow explicit for readers
    }

    // --- Step 2: the raw body, under a hard cap ------------------------------
    const rawBody = await this.readRawBody(request);
    if (rawBody === undefined) {
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false;
    }

    // --- Step 3: HMAC against the platform's single App webhook secret ------
    const secret = this.config.githubApp.webhookSecret;
    const result = verifyGithubSignature({ rawBody, header, secret });
    if (!result.ok) {
      await this.reject(result.reason ?? 'signature_invalid', sourceIp, 'unauthorized');
      return false;
    }

    // --- Step 4: parse the now-TRUSTED body ----------------------------------
    const parsed = this.parseJson(rawBody);
    if (parsed === undefined) {
      // Verified-but-not-JSON should not happen for a real GitHub delivery;
      // fail closed rather than guess.
      await this.reject('malformed_body', sourceIp, 'bad_request');
      return false;
    }

    const eventType = this.headerValue(request, GITHUB_EVENT_HEADER) ?? '';
    const deliveryId = this.headerValue(request, GITHUB_DELIVERY_HEADER) ?? '';

    if (eventType === 'ping') {
      request.githubPing = true;
      request.githubEventType = eventType;
      request.githubDeliveryId = deliveryId;
      request.githubBody = parsed;
      return true;
    }

    // --- Step 5: installation.id → tenant, only now that it's trustworthy ---
    const installation = this.asRecord(parsed.installation);
    const installationId = typeof installation.id === 'number' || typeof installation.id === 'string'
      ? String(installation.id)
      : '';
    const resolved = installationId ? await resolveGithubInstallation(this.prisma, installationId) : undefined;
    // `orgByTenantId` reads the org row inside the tenant's own RLS scope
    // (issue #1303's by-id resolver) — a second, tiny read, but the alternative
    // (embedding the slug in the resolver function itself) would require the
    // migration to join `organizations`, which the narrow-exposure precedent
    // every other resolver in this family follows deliberately avoids.
    const org = resolved ? await orgByTenantId(this.prisma, resolved.tenantId, { slug: true }) : null;
    if (!resolved || !org) {
      // Same uniform 401 as a bad signature — an unresolvable installation
      // must not be distinguishable from a forged one (research D8(a)); the
      // reason goes to the audit trail only.
      await this.reject('unknown_installation', sourceIp, 'unauthorized', {
        installationId,
      });
      return false;
    }

    request.githubOrg = { id: resolved.tenantId, slug: org.slug, connectionId: resolved.connectionId };
    request.githubEventType = eventType;
    request.githubDeliveryId = deliveryId;
    request.githubBody = parsed;
    return true;
  }

  private async reject(
    reason: GithubSignatureRejection | 'unknown_installation',
    sourceIp: string,
    kind: 'unauthorized' | 'bad_request',
    metadata: Record<string, unknown> = {},
  ): Promise<never> {
    await this.rejections.record(GITHUB_AUDIT_SOURCE, reason, sourceIp, metadata);
    throw kind === 'bad_request'
      ? new BadRequestException(UNIFORM_BAD_REQUEST)
      : new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  private async readRawBody(request: GithubWebhookRequest): Promise<string | undefined> {
    if (request.rawBody && request.rawBody.length > 0) {
      return request.rawBody.length > MAX_BODY_BYTES ? undefined : request.rawBody.toString('utf8');
    }
    if (typeof request.body === 'string' && request.body.length > 0) {
      return request.body.length > MAX_BODY_BYTES ? undefined : request.body;
    }
    return this.readStream(request);
  }

  private async readStream(request: GithubWebhookRequest): Promise<string | undefined> {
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

  private parseJson(raw: string): Record<string, unknown> | undefined {
    try {
      const value: unknown = JSON.parse(raw);
      return this.asRecord(value);
    } catch {
      return undefined;
    }
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private headerValue(request: GithubWebhookRequest, name: string): string | undefined {
    const raw = request.headers[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private sourceIp(request: GithubWebhookRequest): string {
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
