// github-webhook-signature.guard.ts — since pluggable-core US4 a THIN SUBCLASS
// of `TriggerWebhookGuard` pinned to the `github` provider (`hmac-sha256`, ONE
// platform-wide secret, tenant from the verified body's `installation.id`).
// The five-step verification this file used to hold (feature 20260818, US6,
// research D8(a)) lives in `trigger-webhook.guard.ts`'s `verifyPlatformHmac`,
// unchanged, together with its invariants (uniform reason-free 401 — an
// unresolvable installation is indistinguishable from a forged signature;
// fails closed; `ping` passes steps 1-3 and never reaches the tenant lookup).
// The class, its constructor shape and the request type are kept so every
// existing route, spec and module registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import type { GithubTriggerOrg } from './github-webhook.types';
import { GITHUB_MAX_BODY_BYTES } from './providers/github.provider';
import { defaultTriggerProviderRegistry } from './registry';
import { TriggerWebhookGuard, absent } from './trigger-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** Audit label for every rejection recorded here. */
export const GITHUB_AUDIT_SOURCE = 'github';

/**
 * Hard cap on the bytes this endpoint reads from an unauthenticated request —
 * the provider's `maxBodyBytes` (1 MB). MUST stay in step with
 * `GITHUB_WEBHOOK_BODY_LIMIT` in `github-body-limit.ts` — that is the bound
 * that binds first; this one is the backstop for a body no parser handled.
 */
export const MAX_BODY_BYTES = GITHUB_MAX_BODY_BYTES;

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
export class GithubWebhookSignatureGuard extends TriggerWebhookGuard {
  constructor(
    config: AppConfigService,
    prisma: PrismaService,
    rejections: WebhookRejectionAudit,
  ) {
    super(defaultTriggerProviderRegistry(), prisma, rejections, absent(), absent(), config, absent());
    this.pin = { providerId: 'github' };
  }
}
