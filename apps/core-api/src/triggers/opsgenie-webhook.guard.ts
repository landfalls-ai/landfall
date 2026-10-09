// opsgenie-webhook.guard.ts — since pluggable-core US4 a THIN SUBCLASS of
// `TriggerWebhookGuard` pinned to the `opsgenie` provider (`shared-header`:
// a static per-organization secret whose SHA-256 selects the tenant). The
// three-step check this file used to hold (task #381, story #207) lives in
// `trigger-webhook.guard.ts`'s `verifySharedHeader`, unchanged, together with
// the two invariants it documented (uniform reason-free 401; fails closed on a
// NULL `opsgenieWebhookSecretHash`) and the success-criteria coverage notes
// (SC-003 / SC-004 / SC-001) its specs still assert. The class, its
// constructor shape and the request type are kept so every existing route,
// spec and module registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { OPSGENIE_SECRET_HEADER } from './providers/opsgenie.provider';
import { defaultTriggerProviderRegistry } from './registry';
import {
  MAX_SECRET_HEADER_LENGTH,
  TriggerWebhookGuard,
  absent,
  type TriggerOrg,
} from './trigger-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

export { OPSGENIE_SECRET_HEADER, MAX_SECRET_HEADER_LENGTH };

/** Audit label for every rejection recorded here. */
export const OG_AUDIT_SOURCE = 'opsgenie';

/** The tenant resolved from a presented Opsgenie webhook secret. */
export type OpsgenieOrg = TriggerOrg;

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
export class OpsgenieWebhookGuard extends TriggerWebhookGuard {
  constructor(prisma: PrismaService, rejections: WebhookRejectionAudit) {
    super(defaultTriggerProviderRegistry(), prisma, rejections, absent(), absent(), absent(), absent());
    this.pin = { providerId: 'opsgenie' };
  }
}
