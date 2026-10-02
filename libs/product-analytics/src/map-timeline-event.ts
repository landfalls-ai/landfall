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
import type {
  AttachmentKind,
  AuthorKind,
  MappingStatus,
  MemoryProposalDecision,
  LearningGeneratedBy,
  MemoryProposalOrigin,
  ReactionKind,
  RelatedVerdict,
  ServerEventName,
} from './server-events';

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

/** A closed vocabulary read off a payload: the value when it is one of the
 * allowed literals, `'unknown'` otherwise. A payload is written by a client
 * and `POST …/events` does not validate `type`-specific fields, so a free
 * string must never reach a property as-is (server-events.ts header rule). */
function closed<T extends string>(value: unknown, allowed: readonly T[]): T | 'unknown' {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : 'unknown';
}

function count(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

const ATTACHMENT_KINDS: readonly AttachmentKind[] = ['repo', 'component', 'source', 'window', 'artifact', 'past_incident'];
const REACTION_KINDS: readonly ReactionKind[] = ['on_it', 'confirmed', 'ruled_out', 'pin'];
const MEMORY_ORIGINS: readonly MemoryProposalOrigin[] = ['resolution', 'agent'];
const MEMORY_DECISIONS: readonly MemoryProposalDecision[] = ['accepted', 'edited', 'rejected'];
const RELATED_VERDICTS: readonly RelatedVerdict[] = ['related', 'not_related'];
const MAPPING_STATUSES: readonly MappingStatus[] = ['confirmed', 'pending-confirmation', 'manual', 'attached'];
const LEARNING_GENERATED_BY: readonly LearningGeneratedBy[] = ['model', 'fallback'];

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

    // ------------------------------------------------------------------
    // War-room chat context (feature 20260921-101054, research R3 item 9).
    // Human-only types are appended with actorType 'human' and attributed
    // through humanId(); agent/system types are attributed to nobody, per
    // agent.finding's own comment above. Every property is a closed
    // vocabulary, a count or a boolean: never the label, the focus, a fact,
    // a title, a commit message or a repo name.
    // ------------------------------------------------------------------
    case 'context.attached':
      return {
        event: 'warroom.context_attached',
        props: { kind: closed(event.payload?.['kind'], ATTACHMENT_KINDS), is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'context.detached':
      return { event: 'warroom.context_detached', props: { is_demo: ctx.isDemo }, userId: humanId(event) };

    case 'steer.recorded':
      // `sourceSeq` names the chat message the steer was parsed from; its
      // absence means the focus came in on the diagnose request itself.
      return {
        event: 'warroom.beacon_steered',
        props: { from_chat: typeof event.payload?.['sourceSeq'] === 'number', is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'beacon.listening.changed':
      return {
        event: 'warroom.beacon_listening_changed',
        props: { listening: event.payload?.['listening'] === true, is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'chat.reaction':
      return {
        event: 'warroom.reaction_set',
        props: {
          kind: closed(event.payload?.['kind'], REACTION_KINDS),
          removed: event.payload?.['remove'] === true,
          is_demo: ctx.isDemo,
        },
        userId: humanId(event),
      };

    case 'agent.step':
      return { event: 'agent.step_posted', props: { is_demo: ctx.isDemo }, userId: null };

    case 'memory.proposed':
      return {
        event: 'memory.proposed',
        props: {
          fact_count: count(event.payload?.['facts']),
          origin: closed(event.payload?.['origin'], MEMORY_ORIGINS),
          is_demo: ctx.isDemo,
        },
        userId: null,
      };

    case 'memory.proposal.decided':
      return {
        event: 'memory.proposal_decided',
        props: {
          decision: closed(event.payload?.['decision'], MEMORY_DECISIONS),
          with_expiry: typeof event.payload?.['expiresAt'] === 'string',
          is_demo: ctx.isDemo,
        },
        userId: humanId(event),
      };

    // specs/20261002-second-brain-learning-cycle: one per close. How much was
    // learned and whether a model drafted it; never a lesson's title.
    case 'memory.learned':
      return {
        event: 'memory.learned',
        props: {
          lesson_count: count(event.payload?.['lessons']),
          improvement_count: typeof event.payload?.['improvements'] === 'number' ? (event.payload['improvements'] as number) : 0,
          generated_by: closed(event.payload?.['generatedBy'], LEARNING_GENERATED_BY),
          is_demo: ctx.isDemo,
        },
        userId: null,
      };

    case 'related.suggested':
      return {
        event: 'related.suggested',
        props: { candidate_count: count(event.payload?.['candidates']), is_demo: ctx.isDemo },
        userId: null,
      };

    case 'related.judged':
      return {
        event: 'related.judged',
        props: { verdict: closed(event.payload?.['verdict'], RELATED_VERDICTS), is_demo: ctx.isDemo },
        userId: humanId(event),
      };

    case 'changes.observed':
      return {
        event: 'changes.observed',
        props: {
          commit_count: count(event.payload?.['commits']),
          pull_count: count(event.payload?.['pulls']),
          mapping_status: closed(event.payload?.['mappingStatus'], MAPPING_STATUSES),
          is_demo: ctx.isDemo,
        },
        userId: null,
      };

    case 'repo.mapping.confirmed':
      return { event: 'repo.mapping_confirmed', props: { is_demo: ctx.isDemo }, userId: humanId(event) };

    default:
      return null;
  }
}
