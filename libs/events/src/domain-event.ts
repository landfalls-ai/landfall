/**
 * Actor that caused a domain event, per the events contract envelope
 * (`specs/001-base-infrastructure/contracts/events.md`).
 */
export type ActorType = 'human' | 'system' | 'agent';

/**
 * The immutable event envelope distributed over the internal bus.
 *
 * Mirrors the envelope defined in the events contract. Every committed domain
 * change is wrapped in this shape, written to the transactional outbox, and
 * relayed to NATS JetStream where projections, the realtime gateway and the
 * audit consumer pick it up.
 */
export interface DomainEvent<TPayload = Record<string, unknown>> {
  /** Globally unique event id (UUID). Consumers may dedupe on this. */
  id: string;
  /** Owning tenant/organization id (UUID). Carried in subject + envelope. */
  tenantId: string;
  /** Dotted event type, e.g. `incident.status_changed`. */
  type: string;
  /** Ordering key, e.g. `incident:{incidentId}`. `seq` is monotonic within it. */
  streamKey: string;
  /** Monotonic sequence within `streamKey`; preserves per-stream ordering. */
  seq: number;
  /** Kind of actor that triggered the event. */
  actorType: ActorType;
  /** Opaque identifier of the acting principal (user id, service name, agent id). */
  actorId: string;
  /** Event-specific body. */
  payload: TPayload;
  /** When the change occurred (RFC 3339 / ISO 8601). */
  occurredAt: string;
}

/**
 * Root prefix for all internal event subjects.
 */
const SUBJECT_ROOT = 'landfall.events';

/**
 * Derives the NATS subject for an event from its envelope, per the events
 * contract:
 *
 * ```
 * landfall.events.{tenantId}.incident.{incidentId}   # streamKey "incident:{id}"
 * landfall.events.{tenantId}.org                      # streamKey "org"
 * landfall.events.{tenantId}.billing                  # streamKey "billing"
 * ```
 *
 * A `streamKey` of the form `{kind}:{id}` maps to `...{kind}.{id}`; a bare
 * `{kind}` maps to `...{kind}`. Tenant scoping is always encoded in the subject.
 */
export function subjectForEvent(event: DomainEvent): string {
  const [kind, ...rest] = event.streamKey.split(':');
  const suffix = rest.length > 0 ? `${kind}.${rest.join(':')}` : kind;
  return `${SUBJECT_ROOT}.${event.tenantId}.${suffix}`;
}
