// room.ts — the pure fold behind `get_room` (specs/20261008-150000-edge-components,
// FR-10): one incident's room as a card a manager can read in a chat window.
//
// Like `buildManagerBrief`, this takes inputs core-api has already read and
// filtered (one bounded timeline read, the connector's visibility rule applied,
// quarantined rows removed, claims classified) and does no I/O itself, so every
// bound and every label is unit-testable here.
//
// It adds nothing the connector does not already say elsewhere. Established and
// open items are the same classification `read_shared_context` labels rows with;
// people are the same activity projection `get_investigation_summary` reports as
// "who is doing what"; the timeline is the same row shape. What is new is the
// arrangement: one card, bounded, newest things first where a reader looks.

import type {
  BriefCoverage,
  ClassifiedClaim,
  ContextEvent,
  IncidentLifecycle,
  IncidentRef,
  ParticipantKind,
  RoomClaimView,
  RoomPersonView,
  RoomView,
} from './types';
import { formatElapsed } from './brief';

/** At most this many items in each of the established and open lists. */
export const ROOM_CLAIMS_MAX = 5;
/** At most this many people on the card. */
export const ROOM_PEOPLE_MAX = 12;
/** At most this many timeline rows. */
export const ROOM_TIMELINE_MAX = 8;
/** Free text on the card is cut to this many characters. */
export const ROOM_TEXT_MAX = 280;

/**
 * Event types that are machine background rather than something a person or an
 * agent said to the room. They stay out of the timeline excerpt and are never a
 * person's "latest contribution": a Beacon checklist step or a summarized capture
 * would bury the one finding a manager came to read.
 */
const BACKGROUND_TYPES: ReadonlySet<string> = new Set([
  'agent.step',
  'edge.capture.summarized',
  'edge.participant.heartbeat',
  'edge.participant.joined',
  'edge.participant.left',
]);

export interface RoomPersonInput {
  name: string;
  kind: ParticipantKind;
  via?: string;
  presence?: 'here' | 'away';
  doing?: string;
}

export interface RoomInput {
  incident: IncidentRef;
  lifecycle: IncidentLifecycle;
  status: string | null;
  severity: string | null;
  phase: string;
  focus?: { text: string; by?: string };
  startedAt: string;
  lastUpdated: string;
  now: string;
  /** Classified claims from the rows this reader may see, quarantined ones already removed. */
  claims: readonly ClassifiedClaim[];
  /** People the room's presence and activity projections know about. */
  people: readonly RoomPersonInput[];
  /** Visible, non-quarantined rows, oldest first, labelled with confidence where they are claims. */
  events: readonly ContextEvent[];
  coverage: BriefCoverage;
}

/** Cut free text to the card's bound, on a character boundary, with three dots. */
export function clipRoomText(text: string, max = ROOM_TEXT_MAX): string {
  const chars = Array.from(text.trim());
  return chars.length > max ? `${chars.slice(0, max - 3).join('').trimEnd()}...` : chars.join('');
}

function isContribution(e: ContextEvent): boolean {
  return !BACKGROUND_TYPES.has(e.type) && e.text.trim() !== '';
}

function toClaim(c: ClassifiedClaim): RoomClaimView {
  return {
    seq: c.seq,
    statement: clipRoomText(c.statement),
    basis: c.basis,
    ...(c.whatWouldEstablishIt ? { whatWouldEstablishIt: c.whatWouldEstablishIt } : {}),
  };
}

/** Build the room card. Pure and total. */
export function buildRoomView(input: RoomInput): RoomView {
  const established = input.claims.filter((c) => c.confidence === 'established').slice(-ROOM_CLAIMS_MAX).map(toClaim);
  const open = input.claims.filter((c) => c.confidence !== 'established').slice(-ROOM_CLAIMS_MAX).map(toClaim);

  const contributions = input.events.filter(isContribution);

  // The latest thing each name put into the room. Attribution on this connector is
  // by display name only, so that is the key: the card never carries an id.
  const latestByName = new Map<string, ContextEvent>();
  for (const e of contributions) latestByName.set(e.who, e);

  const people: RoomPersonView[] = [];
  const seen = new Set<string>();
  const add = (p: RoomPersonInput): void => {
    if (!p.name || seen.has(p.name)) return;
    seen.add(p.name);
    const latest = latestByName.get(p.name);
    people.push({
      name: p.name,
      kind: p.kind,
      ...(p.via ? { via: p.via } : {}),
      ...(p.presence ? { presence: p.presence } : {}),
      ...(p.doing ? { doing: clipRoomText(p.doing, 120) } : {}),
      ...(latest
        ? {
            latest: {
              type: latest.type,
              text: clipRoomText(latest.text),
              at: latest.at,
              seq: latest.seq,
              ...(latest.confidence ? { confidence: latest.confidence } : {}),
              ...(latest.basis ? { basis: latest.basis } : {}),
            },
          }
        : {}),
    });
  };
  // Present people first, in the order the projection ranked them (most recent
  // activity first); then anyone seen only through what they wrote, most recent first.
  for (const p of input.people) add(p);
  for (const e of [...contributions].reverse()) add({ name: e.who, kind: e.kind });

  const timeline = contributions.slice(-ROOM_TIMELINE_MAX).map((e) => ({ ...e, text: clipRoomText(e.text) }));

  return {
    incident: input.incident.displayId,
    title: input.incident.title,
    lifecycle: input.lifecycle,
    ...(input.status ? { status: input.status } : {}),
    phase: input.phase,
    ...(input.severity ? { severity: input.severity } : {}),
    ...(input.focus ? { focus: { text: clipRoomText(input.focus.text, 200), ...(input.focus.by ? { by: input.focus.by } : {}) } } : {}),
    startedAt: input.startedAt,
    elapsed: formatElapsed(input.startedAt, input.now),
    lastUpdated: input.lastUpdated,
    established,
    open,
    people: people.slice(0, ROOM_PEOPLE_MAX),
    timeline,
    coverage: input.coverage,
  };
}
