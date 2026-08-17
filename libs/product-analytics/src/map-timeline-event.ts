// map-timeline-event.ts — the whole of the war-room analytics story, as a
// pure function (feature 102, research R1).
//
// THE FINDING THAT MADE THIS FEATURE SMALL: the war room did not need to be
// instrumented. Every fact worth measuring there is already a timeline event
// travelling over the NATS bus, and `DomainEvent` already carries `actorType`,
// which is the single most valuable property in the feature — whether a person
// or an agent did the thing. Reading it is strictly better than inferring it in
// the UI: it cannot be wrong, it cannot be blocked by an ad-blocker, and it
// cannot be forgotten at a new call site, because there are no call sites.
//
// So this file is the entire mapping, it is pure, and it is testable with a
// literal object: no bus, no database, no clock. The listener that calls it
// (`apps/core-api/src/analytics/incident-analytics.listener.ts`) does the I/O
// and nothing else.
//
// Most timeline events map to nothing. Returning `null` for the majority is the
// normal case, not an error case.

import { durationBand, isEndedStatus } from './duration-band';
import type { AuthorKind, ServerEventName } from './server-events';

/** The subset of `DomainEvent` this mapping needs. Structural on purpose: this
 * library does not depend on `@landfall/events`, so the fold stays trivially
 * testable and the dependency graph stays flat. */
export interface TimelineEventLike {
  type: string;
  actorType?: string | null;
  actorId?: string | null;
  payload?: Record<string, unknown> | null;
  /** When the change occurred (RFC 3339). Used as the close time when banding a
   * resolution, so the fold stays clockless: reading `Date.now()` here would
   * make the same event map differently depending on when it was replayed,
   * which is exactly what makes a redelivered event untestable. */
  occurredAt?: string | null;
}

export interface MapContext {
  /** Whether the incident is synthetic (a guided-demo seed, or one created by
   * the automated onboarding check). Roughly seven of the ten organizations
   * present today are demo or automation, so a count that ignores this is
   * simply wrong (FR-015). */
  isDemo: boolean;
  /** When the incident was opened. Required to band a resolution; without it a
   * resolution is skipped rather than guessed. */
  incidentOpenedAt?: Date | string | null;
}

export interface MappedEvent {
  event: ServerEventName;
  props: Record<string, unknown>;
  /** The acting person's account id, or null when an agent or the system acted.
   * The emitter turns this into a pseudonym; it never leaves as a raw id. */
  userId: string | null;
}

/** `DomainEvent.actorType` is wider than the three kinds analytics cares about;
 * anything that is not a person or an agent is the system acting. */
function authorKind(actorType: string | null | undefined): AuthorKind {
  if (actorType === 'human') return 'human';
  if (actorType === 'agent') return 'agent';
  return 'system';
}

/** Only a person has an account id worth pseudonymising. An agent's actorId is
 * an agent instance identifier, not a person, and must never be treated as one
 * — doing so would invent analytics "people" who are software. */
function humanId(e: TimelineEventLike): string | null {
  return e.actorType === 'human' && e.actorId ? e.actorId : null;
}

/**
 * Map one timeline event to one analytics event, or to nothing.
 *
 * Pure: no I/O, no clock, no randomness. Given the same event and context it
 * always returns the same result.
 */
export function mapTimelineEvent(
  event: TimelineEventLike,
  ctx: MapContext,
): MappedEvent | null {
  switch (event.type) {
    case 'chat.message':
      return {
        event: 'warroom.message_posted',
        props: { author_kind: authorKind(event.actorType), is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'agent.finding':
      // Deliberately unattributed: `agent.finding` is appended by the PLATFORM
      // diagnosis agent (actorType 'agent'), which no single person operates:
      // there is no account id here to pseudonymize, and inventing one from the
      // agent instance would create analytics "people" who are software (see
      // humanId's own comment). An edge agent's findings arrive as
      // `edge.finding` with a real human actor and are a different event family.
      return {
        event: 'agent.finding_posted',
        props: { is_demo: ctx.isDemo },
        userId: null,
      };

    // A member's (or guest's) edge agent joined the war room, the product's
    // core differentiator in actual use (2026-08-17 analytics fix). The join is
    // appended with actorType 'human' and actorId = humanActorId (see
    // edge.service.ts's append path), so attribution rides the same humanId()
    // rule as chat. A guest's actorId is a `guest:<uuid>` marker, not an
    // account id; the emitter pseudonymizes it like any other id, yielding a
    // stable per-guest pseudonym and never a raw identifier.
    case 'edge.participant.joined':
      return {
        event: 'edge_agent.joined',
        props: { is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'agent.widget.rendered':
      return {
        event: 'widget.rendered',
        props: { is_demo: ctx.isDemo },
        userId: null,
      };

    case 'status.changed': {
      // A status change is only interesting when it ENDS the incident, and only
      // then if we know when it started. Without an open time we skip it rather
      // than band a duration we cannot compute — a wrong band is worse than a
      // missing event, because it looks like data.
      const status = event.payload?.['status'];
      if (!isEndedStatus(status)) return null;
      if (!ctx.incidentOpenedAt || !event.occurredAt) return null;
      return {
        event: 'incident.resolved',
        props: {
          duration_band: durationBand(ctx.incidentOpenedAt, event.occurredAt),
          is_demo: ctx.isDemo,
        },
        userId: humanId(event),
      };
    }

    default:
      return null;
  }
}
