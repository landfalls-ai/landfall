import { z } from 'zod';

/**
 * Actor that produced an event or timeline entry.
 * Shared by the domain event envelope and incident TimelineEvent.
 */
export const ActorTypeSchema = z.enum(['human', 'system', 'agent']);
export type ActorType = z.infer<typeof ActorTypeSchema>;

/**
 * Internal domain event envelope published over NATS JetStream via the
 * transactional outbox (FR-036, FR-028..FR-032). Ordering is preserved per
 * stream key (seq monotonic per incident); consumers are idempotent.
 */
export const DomainEventSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  /** e.g. "incident.status_changed" */
  type: z.string(),
  /** e.g. "incident:{incidentId}", "org", "billing" */
  streamKey: z.string(),
  seq: z.number().int(),
  actorType: ActorTypeSchema,
  actorId: z.string(),
  payload: z.record(z.string(), z.unknown()),
  /** RFC3339 timestamp */
  occurredAt: z.string().datetime(),
});
export type DomainEvent = z.infer<typeof DomainEventSchema>;

/** Subject prefix for all tenant-scoped domain events. */
export const EVENT_SUBJECT_PREFIX = 'landfall.events';
/** Platform-wide audit stream subject. */
export const AUDIT_SUBJECT = 'landfall.audit';

/**
 * Map a stream key + tenant to its NATS JetStream subject, per the subject
 * convention in events.md:
 *   landfall.events.{tenantId}.incident.{incidentId}
 *   landfall.events.{tenantId}.org
 *   landfall.events.{tenantId}.billing
 *
 * Stream keys are either the scoped form "incident:{incidentId}" or a bare
 * channel name ("org", "billing", or "incident.{incidentId}").
 */
export function subjectForEvent(streamKey: string, tenantId: string): string {
  const base = `${EVENT_SUBJECT_PREFIX}.${tenantId}`;
  const colon = streamKey.indexOf(':');
  if (colon !== -1) {
    const kind = streamKey.slice(0, colon);
    const rest = streamKey.slice(colon + 1);
    return rest ? `${base}.${kind}.${rest}` : `${base}.${kind}`;
  }
  return `${base}.${streamKey}`;
}
