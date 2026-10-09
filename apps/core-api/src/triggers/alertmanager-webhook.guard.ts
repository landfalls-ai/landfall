// alertmanager-webhook.guard.ts — since pluggable-core US4 a THIN SUBCLASS of
// `TriggerWebhookGuard` pinned to the `alertmanager` provider (`shared-header`,
// the only shape Alertmanager's `http_config` can produce — research.md R4 of
// 20260824-otel-collector). The check itself lives in
// `trigger-webhook.guard.ts`'s `verifySharedHeader`, unchanged, together with
// the invariants this file documented (uniform reason-free 401; fails closed
// on a NULL `alertmanagerWebhookSecretHash`). The class, its constructor shape
// and the request type are kept so every existing route, spec and module
// registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { ALERTMANAGER_SECRET_HEADER } from './providers/alertmanager.provider';
import { defaultTriggerProviderRegistry } from './registry';
import {
  MAX_SECRET_HEADER_LENGTH,
  TriggerWebhookGuard,
  absent,
  type TriggerOrg,
} from './trigger-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

export { ALERTMANAGER_SECRET_HEADER, MAX_SECRET_HEADER_LENGTH };

/** Audit label for every rejection recorded here. */
export const AM_AUDIT_SOURCE = 'alertmanager';

/** The tenant resolved from a presented Alertmanager webhook secret. */
export type AlertmanagerOrg = TriggerOrg;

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
export class AlertmanagerWebhookGuard extends TriggerWebhookGuard {
  constructor(prisma: PrismaService, rejections: WebhookRejectionAudit) {
    super(defaultTriggerProviderRegistry(), prisma, rejections, absent(), absent(), absent(), absent());
    this.pin = { providerId: 'alertmanager' };
  }
}
