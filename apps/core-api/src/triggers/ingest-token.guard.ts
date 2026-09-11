// ingest-token.guard.ts — since pluggable-core US4 a THIN SUBCLASS of
// `TriggerWebhookGuard` pinned to the `ingest-token` auth mode (the shared
// `POST /triggers` surface, which names no provider). The verification logic
// this file used to hold (feature 002, T014) lives in
// `trigger-webhook.guard.ts`'s `verifyIngestToken`, unchanged; the class, its
// constructor shape and the request types are kept so every existing route,
// spec and module registration resolves exactly as before.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { defaultTriggerProviderRegistry } from './registry';
import { TriggerWebhookGuard, absent, type TriggerOrg } from './trigger-webhook.guard';

export type { TriggerOrg };

/** Request shape the trigger ingest controller reads after the guard runs. */
export interface TriggerIngestRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Populated by {@link IngestTokenGuard} on successful authentication. */
  triggerOrg?: TriggerOrg;
}

/**
 * Authenticates automated trigger ingest (`POST /triggers`) with a per-tenant
 * ingest token. See `TriggerWebhookGuard.verifyIngestToken` for the contract.
 */
@Injectable()
export class IngestTokenGuard extends TriggerWebhookGuard {
  constructor(prisma: PrismaService, audit: AuditService) {
    super(defaultTriggerProviderRegistry(), prisma, absent(), audit, absent(), absent(), absent());
    this.pin = { mode: 'ingest-token' };
  }
}
