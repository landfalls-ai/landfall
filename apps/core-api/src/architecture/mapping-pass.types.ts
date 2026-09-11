// mapping-pass.types.ts — 20260825-architecture-auto-mapping.
//
// Shared view/event types used across the core-api-safe read/trigger surface and the
// background-worker-only executor. Kept in one file so both halves of the process-boundary
// split (mapping-pass-lifecycle.md) agree on shape without importing from each other's
// heavier files.

export type MappingPassTrigger = 'scheduled' | 'connection-changed' | 'on-demand';
export type MappingPassStatus = 'running' | 'completed' | 'partial' | 'failed';

/** contracts/on-demand-rescrape-api.md. */
export interface MappingPassView {
  id: string;
  trigger: MappingPassTrigger;
  status: MappingPassStatus;
  startedAt: string;
  finishedAt: string | null;
  providerBudgets: Record<string, { callsUsed: number; budget: number }>;
  skipped: Array<{ reason: string; detail: string }>;
  summary?: { elementsWritten: number; relationshipsWritten: number; conflictsRaised: number };
}

/** contracts/on-demand-rescrape-api.md — added during this implementer's own
 * `/speckit.analyze` self-review to close an SC-003 gap (an attestation's `observationId`
 * had nothing to resolve it back to). */
export interface ObservationView {
  id: string;
  mappingPassId: string;
  source: string;
  operation: string;
  params: Record<string, unknown>;
  observedSummary: Record<string, unknown>;
  matchScore: number;
  mapSubjectRef: string | null;
  createdAt: string;
}

/** research R16: the domain event `IntegrationsService.configureForTenant` publishes after a
 * successful aws/github connection save. */
export const INTEGRATION_CONNECTED_EVENT = 'integration.connected';

export interface IntegrationConnectedPayload {
  tenantId: string;
  integrationId: string;
  connectionId: string;
}

/** research R16: the job envelope the on-demand controller outbox-enqueues, and
 * `MappingPassConsumerService` dequeues durably. */
export const MAPPING_PASS_REQUESTED_EVENT = 'architecture.mapping-pass.requested';

export interface MappingPassRequestedPayload {
  tenantId: string;
  mappingPassId: string;
}

export const mappingPassStreamKey = (mappingPassId: string): string => `mapping-pass:${mappingPassId}`;

/** research R13: the per-organization lock TTL, sized for a whole pass's realistic worst
 * case (up to 1,000 provider calls across both providers) — its own constant, not
 * ScheduledJobRegistry's shorter, unrelated job-level default (S2). Also reused as the
 * SharedRateWindow window for this feature's per-connection budget (research R15). */
export const MAPPING_PASS_LOCK_TTL_MS = 30 * 60 * 1000;

/** Clarifications 2026-09-10, revised for M5 (per-connection, not per-organization). */
export const DEFAULT_PROVIDER_BUDGET = 500;

/** data-model.md §2: a 90-day default Observation retention window (senior design review S6). */
export const OBSERVATION_RETENTION_DAYS = 90;

/** research R10/S3: the real ActorType value + the colon-namespaced actorId this feature's
 * background jobs use, matching VoiceRetentionService/TriggersService's own convention. */
export const SYSTEM_ACTOR_ID = 'system:architecture-mapper';
