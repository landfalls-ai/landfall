// pagerduty-signature.guard.ts — since pluggable-core US4 a THIN SUBCLASS of
// `TriggerWebhookGuard` pinned to the `pagerduty` provider (`hmac-sha256`,
// per-tenant secrets, tenant from the URL slug). The six-step verification
// this file used to hold (task #237, story #206) lives in
// `trigger-webhook.guard.ts`'s `verifyTenantHmac`, unchanged, together with the
// two invariants it documented (uniform reason-free 401; fails closed). The
// class, its constructor shape and the request type are kept so every existing
// route, spec and module registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import type { PdWebhookEvent } from '@landfall/triggers';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { PD_MAX_BODY_BYTES } from './providers/pagerduty.provider';
import { defaultTriggerProviderRegistry } from './registry';
import { TriggerWebhookGuard, absent } from './trigger-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

/** Audit label for every rejection recorded here. */
export const PD_AUDIT_SOURCE = 'pagerduty';

/**
 * Hard cap on the bytes this endpoint reads from an unauthenticated request —
 * the provider's `maxBodyBytes`. THIS CHECK IS THE BACKSTOP, NOT THE BOUND:
 * the route-scoped parser in `pagerduty-body-limit.ts` binds first; what
 * survives to reach this check is a body no parser handled at all.
 */
export const MAX_BODY_BYTES = PD_MAX_BODY_BYTES;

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
export class PagerDutySignatureGuard extends TriggerWebhookGuard {
  constructor(
    prisma: PrismaService,
    secrets: PagerDutyWebhookSecrets,
    rejections: WebhookRejectionAudit,
  ) {
    super(defaultTriggerProviderRegistry(), prisma, rejections, absent(), secrets, absent(), absent());
    this.pin = { providerId: 'pagerduty' };
  }
}
