// delta.ts — classifyDelta(): addressed / substantive / routine (research.md D8).
//
// `events` is expected to already be the viewer's VISIBLE set (quarantine +
// admission already applied by the caller, exactly as `incidents.controller.ts`'s
// `GET :id/events` already does for an edge viewer) — this function does not
// re-derive visibility, only relevance.
//
// FR-009 is checked FIRST and unconditionally: the viewer's own activity is
// always `routine`, even when its type would otherwise be `substantive`.
import { projectAttention, type ActorRef, type ProjectAttentionOptions, type VettingEvent } from '@landfall/vetting';
import type { DeltaClass, DeltaItem, FrameDelta, FrameEvent } from './types';

const ADDRESSED_INCIDENT_TYPES: ReadonlySet<string> = new Set([
  'incident.triggered',
  'status.changed',
  'severity.changed',
]);

const SUBSTANTIVE_TYPES: ReadonlySet<string> = new Set([
  'edge.finding',
  'agent.finding',
  'claim.staged',
  'agent.hypothesis.raised',
  'artifact.shared',
  // ⚠️ LANDFALL EDGE T069 — A CORRECTNESS TRAP, NOT MERELY AN ADDITION.
  // This set and `ADDRESSED_INCIDENT_TYPES` above are HARDCODED ALLOW-LISTS and
  // `classifyEvent` returns `routine` for anything unlisted, so EVERY new event
  // type defaults to invisible-in-the-delta. An omission here produces no error,
  // no warning and no visible misclassification — it produces capture entries
  // that land on the timeline correctly, attributed correctly, and are never
  // surfaced to a teammate. That is SC-002 failing silently while every other
  // test passes (`contracts/control-plane.md` §9, gap 3). Any future capture
  // event type must be added here in the change that introduces it.
  'edge.capture.summarized',
  // ⚠️ LANDFALL EDGE T083/T084 — THE SAME TRAP, CAUGHT ON THE WAY IN THIS TIME.
  // The `line.*` family is what FR-023's exclusionary-first preference is MADE
  // OF: "somebody already owns this", "this was ruled out", "that line is free
  // again". Left off this list they classify as `routine`, and the router — which
  // composes `classifyEvent` rather than forking it — would resolve every one of
  // them to `available-on-read`. FR-023 would then be code that runs, passes its
  // own unit tests, and can never prefer anything, because nothing exclusionary
  // ever reaches a tier where a preference applies.
  'line.claimed',
  'line.released',
  'line.transferred',
  'line.ruled_out',
]);

/**
 * FR-017's author check, and it is EXPORTED rather than private because
 * `route.ts` must apply the identical one (T084 rule 0).
 *
 * Two copies of "is this the viewer's own event" is how an edge agent ends up
 * matching its owner's web session: this compares `humanActorId` AND
 * `agentInstanceId`, so a member with no agent instance matches only an event
 * that also carries none, and an edge agent matches only its OWN instance —
 * never a sibling agent and never its owner's browser tab.
 */
export function isOwnEvent(e: FrameEvent, viewer: ActorRef): boolean {
  const p = e.payload ?? {};
  const eventHuman = typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined;
  const eventAgent = typeof p['agentInstanceId'] === 'string' ? p['agentInstanceId'] : undefined;
  if (!viewer.humanActorId) return false;
  if (eventHuman !== viewer.humanActorId) return false;
  // A member with no agent instance (a plain web session) only matches an
  // event that also carries no agent instance; an edge agent only matches its
  // OWN instance, never its owner's other sessions or a sibling agent.
  return (eventAgent ?? '') === (viewer.agentInstanceId ?? '');
}

function mentionsViewer(text: string, names: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return names.some((n) => n.trim().length > 0 && lower.includes(`@${n.trim().toLowerCase()}`));
}

function summaryOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  const text = p['text'] ?? p['statement'] ?? p['description'] ?? p['doing'] ?? '';
  const s = typeof text === 'string' ? text : '';
  return s.length > 140 ? `${s.slice(0, 139)}…` : s;
}

function byNameOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  const name = p['displayName'];
  const label = p['edgeAgentLabel'];
  if (typeof name === 'string' && name) return typeof label === 'string' && label ? `${name} · ${label}` : name;
  return 'Participant';
}

export interface ClassifyDeltaOptions {
  /** The viewer's own display name(s) an `@mention` may use — display name and,
   * for an edge agent, its label too, so either form addresses it. */
  viewerNames: readonly string[];
}

/**
 * Classify one already-visible timeline event relative to `viewer` and the
 * room's current `attention` projection (vote requests / flagged own content —
 * `@landfall/vetting`'s existing `projectAttention`, reused verbatim rather than
 * re-derived). Pure and total.
 */
export function classifyEvent(
  e: FrameEvent,
  viewer: ActorRef,
  addressedSeqs: ReadonlySet<number>,
  opts: ClassifyDeltaOptions,
): DeltaClass {
  if (isOwnEvent(e, viewer)) return 'routine'; // FR-009, checked first, unconditionally
  if (typeof e.seq === 'number' && addressedSeqs.has(e.seq)) return 'addressed';
  if (ADDRESSED_INCIDENT_TYPES.has(e.type)) return 'addressed';
  if (e.type === 'chat.message' && mentionsViewer(summaryOfRaw(e), opts.viewerNames)) return 'addressed';
  if (SUBSTANTIVE_TYPES.has(e.type)) return 'substantive';
  return 'routine';
}

function summaryOfRaw(e: FrameEvent): string {
  const t = e.payload?.['text'];
  return typeof t === 'string' ? t : '';
}

/** Build the full `FrameDelta` for events strictly newer than `sinceSeq`. */
export function buildDelta(
  events: FrameEvent[],
  viewer: ActorRef,
  sinceVersion: number,
  toVersion: number,
  opts: ClassifyDeltaOptions & { admission?: ProjectAttentionOptions },
): FrameDelta {
  const attention = projectAttention(events as unknown as VettingEvent[], viewer, opts.admission);
  const addressedSeqs = new Set<number>([
    ...attention.votesAwaited.map((v) => v.claimSeq),
    ...attention.flaggedOwnContext.map((f) => f.targetSeq),
  ]);

  const items: DeltaItem[] = [];
  let routineCount = 0;
  for (const e of events) {
    const cls = classifyEvent(e, viewer, addressedSeqs, opts);
    if (cls === 'routine') {
      routineCount += 1;
      continue;
    }
    items.push({ seq: e.seq ?? -1, type: e.type, by: byNameOf(e), class: cls, summary: summaryOf(e) });
  }

  return { sinceVersion, toVersion, items, routineCount };
}
