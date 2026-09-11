// buzz-webhook.guard.ts — since pluggable-core US4 a THIN SUBCLASS of
// `TriggerWebhookGuard` pinned to the `buzz` provider (`shared-header`, the
// Opsgenie/Alertmanager "pattern A" — a Buzz `call_webhook` step cannot sign a
// request; plus the one addition this route made, that the URL's `:slug` must
// BE the secret's organization, declared as `capabilities().urlSlug`). The
// four-step check lives in `trigger-webhook.guard.ts`'s `verifySharedHeader`,
// unchanged, together with the invariants this file documented (uniform
// reason-free 401 — including a valid secret against the wrong slug; fails
// closed on a NULL `buzzWebhookSecretHash`). The class, its constructor shape
// and the request type are kept so every existing route, spec and module
// registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { BUZZ_SECRET_HEADER } from './providers/buzz.provider';
import { defaultTriggerProviderRegistry } from './registry';
import {
  MAX_SECRET_HEADER_LENGTH,
  TriggerWebhookGuard,
  absent,
  type TriggerOrg,
} from './trigger-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

export { BUZZ_SECRET_HEADER };

/** Audit label for every rejection recorded here. */
export const BUZZ_AUDIT_SOURCE = 'buzz';

/** Same bound as every shared-header route: 64-hex secrets, 4 KB of headroom. */
export const MAX_BUZZ_SECRET_HEADER_LENGTH = MAX_SECRET_HEADER_LENGTH;

/** The tenant resolved from a presented Buzz trigger secret. */
export type BuzzOrg = TriggerOrg;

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
export class BuzzWebhookGuard extends TriggerWebhookGuard {
  constructor(prisma: PrismaService, rejections: WebhookRejectionAudit) {
    super(defaultTriggerProviderRegistry(), prisma, rejections, absent(), absent(), absent(), absent());
    this.pin = { providerId: 'buzz' };
  }
}
