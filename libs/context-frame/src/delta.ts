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
import { decisionSummaryOf, leadTextOf, RULE_OUT_TARGET_TYPES, ruledOutReactionOf, type RuledOutReaction } from './room-decisions';

const ADDRESSED_INCIDENT_TYPES: ReadonlySet<string> = new Set([
  'incident.triggered',
  'status.changed',
  'severity.changed',
  // 2026-09-29: the lifecycle stage is the same class of fact as the status
  // (a person advanced the whole incident), and it used to fall through to
  // routine: an agent never heard the room move to mitigation.
  'stage.changed',
]);

const SUBSTANTIVE_TYPES: ReadonlySet<string> = new Set([
  'edge.finding',
  'agent.finding',
  'claim.staged',
  // 2026-09-28: the moment a staged claim enters the main context is news for
  // every agent, the author's included (it learns its finding now stands). It
  // used to be routine, so an agent polling get_updates saw "+1 routine" and
  // never learned who vouched for what (room 160).
  'claim.admitted',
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
  // 2026-09-13: what the humans SAID in the voice room. A final transcript
  // segment is a substantive contribution from a named speaker; left off this
  // list every agent working at task boundaries never heard the conversation
  // (observed live: three segments on the timeline, zero in any delta).
  'voice.segment',
  // Feature 20260921-101054 (contracts/events.md "Delivery classification").
  // What a human pinned to or unpinned from the room changes every agent's
  // scope; a steer changes what Beacon is asked to look at; a memory proposal,
  // a related-incident suggestion and a decision on a proposal are each a
  // claim-shaped contribution a teammate must see. The rest of that feature's
  // vocabulary is in KNOWN_ROUTINE_TYPES below — listed, not left to fall through.
  'context.attached',
  'context.detached',
  'steer.recorded',
  'memory.proposed',
  'related.suggested',
  'memory.proposal.decided',
  // 2026-09-29: a person recording that they applied a suggestion outside
  // Landfall changes what every agent should check next (did it work?) and
  // what it should stop suggesting. It fell through to routine.
  'remediation.applied-externally',
  // specs/20261003-020000-k8s-cluster-agent: a Kubernetes cluster joining or
  // leaving the investigation changes what every agent can query for it
  // (`get_signal_catalog` gains or loses that cluster). News, like a source
  // being attached or detached.
  'cluster.involved',
  'cluster.uninvolved',
  // A link from the room to a view of the incident elsewhere (a dashboard, a saved search, a
  // trace): evidence a teammate should know exists, like a source being attached.
  'external.view.linked',
]);

/**
 * Types classified `routine` ON PURPOSE. This set changes nothing in
 * `classifyEvent` (an unlisted type is routine anyway); it exists so the
 * fall-through trap documented above cannot swallow a type silently: the test
 * asserts every type a feature introduces is in exactly one of the two sets,
 * so a new type either got a decision or fails the build.
 */
export const KNOWN_ROUTINE_TYPES: ReadonlySet<string> = new Set([
  // Feature 20260921-101054: run progress, reactions, the listening toggle,
  // a change card and the two in-place card updates (a judgment on a related
  // incident, a confirmed repo mapping) — visible in the room, not worth an
  // interrupt (contracts/events.md).
  // `chat.reaction` stays routine AS A TYPE: 👀, ✅ and 📌 are room
  // housekeeping. The one kind that is news, a person's ❌ on a lead, is
  // promoted by `buildDelta` (it needs the target row's words, which a
  // type-level decision cannot see) and never by `classifyEvent`, so the
  // relevance router, which delivers the raw row, is unchanged.
  'agent.step',
  'chat.reaction',
  'beacon.listening.changed',
  'changes.observed',
  'related.judged',
  'repo.mapping.confirmed',
  // specs/20261002-second-brain-learning-cycle: what the organization memory
  // learned from this incident, appended once after it is resolved. It is
  // news for the second brain, not for an agent still in the room: the
  // incident is over, the card has no controls, and the lessons themselves
  // reach the next investigation through `query_org_memory`. Decided, not
  // left to fall through.
  'memory.learned',
  // 2026-09-29: the rest of the human-only vocabulary
  // (`HUMAN_ONLY_EVENT_TYPES`), decided rather than left to fall through: the
  // incident's category, what is pinned to or arranged on the canvas, and the
  // declaration row at seq 0 (whose title and severity the brief carries).
  'category.changed',
  'widget.pinned',
  'widget.unpinned',
  'canvas.layout.saved',
  'incident.opened',
]);

/** Read-only view of the addressed-by-type set, for the classification test. */
export const ADDRESSED_EVENT_TYPES: ReadonlySet<string> = ADDRESSED_INCIDENT_TYPES;

/** Read-only view of the substantive set, for the classification test. */
export const SUBSTANTIVE_EVENT_TYPES: ReadonlySet<string> = SUBSTANTIVE_TYPES;

/** The name an agent reads for the central agent's own rows. The web shows
 * "Beacon" for every `agent.*` row; agents used to read "[Participant]". */
export const CENTRAL_AGENT_NAME = 'Beacon';

/** Display names the platform stamps on the central agent's staged claims. */
const CENTRAL_AGENT_ALIASES: ReadonlySet<string> = new Set(['Diagnosis Agent', 'diagnosis-agent', 'Beacon']);

/**
 * Who an agent should read as the author of a row: the human (with their
 * agent's label), the speaker of a voice segment, or Beacon for the central
 * agent's own rows. Never a raw id. Shared by the delta, the search hits and
 * the brief so the three surfaces cannot disagree.
 */
export function authorNameOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  if (e.type === 'voice.segment') {
    const speaker = p['speaker'];
    return typeof speaker === 'string' && speaker.trim() ? speaker.trim() : 'a speaker';
  }
  const name = p['displayName'];
  const label = p['edgeAgentLabel'];
  if (typeof name === 'string' && name) {
    if (CENTRAL_AGENT_ALIASES.has(name)) return CENTRAL_AGENT_NAME;
    return typeof label === 'string' && label ? `${name} · ${label}` : name;
  }
  if (typeof label === 'string' && label) return label;
  if (e.type.startsWith('agent.')) return CENTRAL_AGENT_NAME;
  if (e.actorType === 'system' && !p['humanActorId']) return CENTRAL_AGENT_NAME;
  return 'Participant';
}

/**
 * 2026-09-13: rows that became visible to this viewer since `sinceVersion`
 * although their own seq is at or below it — a gated finding or a staged claim
 * that a human ADMITTED after the viewer's cursor had already passed it.
 * Without this, an agent that polled while the item was still staged never
 * receives it: the delta filtered on `seq > sinceVersion` alone, so the one
 * kind of item the admission gate exists to deliver was the one it dropped
 * (observed live 2026-09-13; a real agent's transcript shows the finding in
 * `get_brief` and never in `get_updates`).
 *
 * `raw` is the full timeline (admission events included); `visible` is the
 * viewer's admission-filtered projection. Returns visible rows, seq-ordered.
 */
export function newlyVisibleSince(raw: readonly FrameEvent[], visible: readonly FrameEvent[], sinceVersion: number): FrameEvent[] {
  const admittedSince = new Set<number>();
  for (const e of raw) {
    if (e.type !== 'claim.admitted' || typeof e.seq !== 'number' || e.seq <= sinceVersion) continue;
    const claimSeq = Number(e.payload?.['claimSeq']);
    if (Number.isFinite(claimSeq)) admittedSince.add(claimSeq);
  }
  if (admittedSince.size === 0) return [];
  // The rows an admitted claim unlocks: the claim's own staged row, and every
  // gated source row its provenance cites (the finding the agent shared).
  const unlocked = new Set<number>(admittedSince);
  for (const e of raw) {
    if (e.type !== 'claim.staged' || typeof e.seq !== 'number' || !admittedSince.has(e.seq)) continue;
    const provenance = e.payload?.['provenance'];
    if (!Array.isArray(provenance)) continue;
    for (const ref of provenance) {
      const src = (ref as { sourceSeq?: unknown })?.sourceSeq;
      if (typeof src === 'number') unlocked.add(src);
    }
  }
  return visible
    .filter((e) => typeof e.seq === 'number' && e.seq <= sinceVersion && unlocked.has(e.seq))
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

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

function titlesOf(list: unknown): string {
  if (!Array.isArray(list)) return '';
  return list
    .map((it) => (it && typeof it === 'object' ? (it as Record<string, unknown>)['title'] : undefined))
    .filter((t): t is string => typeof t === 'string' && t.length > 0)
    .join('; ');
}

function summaryOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  let text: unknown = p['text'] ?? p['statement'] ?? p['description'] ?? p['doing'];
  // Feature 20260921-101054: the words each new substantive row carries.
  if (typeof text !== 'string' || !text) {
    if (e.type === 'context.attached') text = p['label'] ?? '';
    else if (e.type === 'context.detached') text = Number.isFinite(Number(p['attachedSeq'])) ? `detached #${Number(p['attachedSeq'])}` : '';
    else if (e.type === 'steer.recorded') text = p['focus'] ?? '';
    else if (e.type === 'memory.proposed') text = titlesOf(p['facts']);
    else if (e.type === 'related.suggested') text = titlesOf(p['candidates']);
    else if (e.type === 'memory.proposal.decided') text = typeof p['decision'] === 'string' ? `${p['decision']} #${Number(p['proposedSeq'])}/${String(p['factKey'] ?? '')}` : '';
    // The view's label and its address, so an agent can open it.
    else if (e.type === 'external.view.linked') text = [p['label'], p['url']].filter((v) => typeof v === 'string' && v).join(' ');
    // 2026-09-29: the lifecycle rows ("resolved: <note>", "severity set to
    // sev1") and a suggestion applied outside Landfall.
    else text = decisionSummaryOf(e);
  }
  const s = typeof text === 'string' ? text : '';
  return s.length > 140 ? `${s.slice(0, 139)}…` : s;
}

const byNameOf = authorNameOf;

export interface ClassifyDeltaOptions {
  /** The viewer's own display name(s) an `@mention` may use — display name and,
   * for an edge agent, its label too, so either form addresses it. */
  viewerNames: readonly string[];
  /** Statements of staged claims by seq, so a `claim.admitted` item can say
   * WHAT was admitted even when the claim itself is older than the cursor. */
  claimStatements?: ReadonlyMap<number, string>;
  /** 2026-09-29: the viewer's WHOLE visible timeline (the same projection the
   * delta's `events` were cut from, with hidden claim rows removed), so a ❌
   * can name the row it rules out even when that row is older than the
   * cursor. Absent, only the rows in `events` can be named. A row this viewer
   * cannot read is never named: a ❌ on it stays routine, so an agent is never
   * told a lead it cannot see was ruled out. */
  visibleRows?: readonly FrameEvent[];
}

/** Who admitted a claim, read from the `claim.admitted` payload: the admin on a
 * direct admission, else the corroborators whose votes counted (from the
 * outcome snapshot), else "the room". */
function admittedByOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  // `admittedEvent` flattens the deciding actor onto the payload (`base()` in
  // @landfall/vetting's events.ts): a direct admission carries the admin's
  // `displayName` at the top level.
  const admin = p['displayName'];
  if (p['trigger'] === 'human-override' && typeof admin === 'string' && admin) {
    return admin;
  }
  const snapshot = p['outcomeSnapshot'] as { contributions?: unknown } | undefined;
  const names = new Set<string>();
  if (snapshot && Array.isArray(snapshot.contributions)) {
    for (const c of snapshot.contributions as Array<Record<string, unknown>>) {
      if (c?.['signal'] !== 'corroboration') continue;
      const who = (c['actor'] as { displayName?: unknown } | undefined)?.displayName;
      if (typeof who === 'string' && who) names.add(who);
    }
  }
  return names.size ? [...names].join(', ') : 'the room';
}

const SUMMARY_MAX = 140;

function clip(text: string): string {
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX - 1)}…` : text;
}

/**
 * 2026-09-29: a person's ❌ (or its removal) on a lead, as a delta item. The
 * summary names who and what: "<name> ruled out: <the row's words>". It is
 * `addressed` when the ruled-out row is the viewer's OWN (its lead was just
 * closed, the same news FR-019's `own-line-ruled-out` exists for), else
 * `substantive`. `undefined` (counted routine) when the target is not a lead
 * this viewer can read, or carries no words to repeat.
 */
function ruledOutItemOf(
  e: FrameEvent,
  reaction: RuledOutReaction,
  rows: ReadonlyMap<number, FrameEvent>,
  viewer: ActorRef,
): DeltaItem | undefined {
  // FR-009, first. A reaction carries its author as the row's actor, not on
  // the payload, so a reader with no agent instance (the person's own
  // session) is matched on that too: nobody is told about their own ❌.
  if (isOwnEvent(e, viewer)) return undefined;
  if (!viewer.agentInstanceId && viewer.humanActorId && reaction.actorKey === viewer.humanActorId) return undefined;
  const target = rows.get(reaction.targetSeq);
  if (!target || !RULE_OUT_TARGET_TYPES.has(target.type)) return undefined;
  const text = leadTextOf(target);
  if (!text) return undefined;
  const verb = reaction.removed ? 'no longer rules out' : 'ruled out';
  return {
    seq: e.seq ?? -1,
    type: e.type,
    by: reaction.by,
    class: isOwnEvent(target, viewer) ? 'addressed' : 'substantive',
    summary: clip(`${reaction.by} ${verb}: ${text}`),
  };
}

function admittedSummaryOf(e: FrameEvent, statements: ReadonlyMap<number, string> | undefined): string {
  const p = e.payload ?? {};
  const claimSeq = Number(p['claimSeq']);
  const how = p['trigger'] === 'human-override' ? 'admitted directly' : 'corroborated and admitted';
  const statement = Number.isFinite(claimSeq) ? statements?.get(claimSeq) ?? '' : '';
  const head = Number.isFinite(claimSeq) ? `#${claimSeq} ${how}` : how;
  const text = statement ? `${head}: ${statement}` : head;
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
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
  // A claim admitted in this window is reported once, by its `claim.admitted`
  // item (which carries the statement and who vouched); the unlocked
  // `claim.staged` row for the same claim would say the same thing twice.
  const admittedHere = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.admitted') continue;
    const claimSeq = Number(e.payload?.['claimSeq']);
    if (Number.isFinite(claimSeq) && opts.claimStatements?.has(claimSeq)) admittedHere.add(claimSeq);
  }
  // What a ❌ may name: the viewer's whole visible timeline when the caller
  // passes it (its hide-not-delete filter then holds even for a row inside
  // this window), else only this window's own rows.
  const rowsBySeq = new Map<number, FrameEvent>();
  for (const r of opts.visibleRows ?? events) if (typeof r.seq === 'number') rowsBySeq.set(r.seq, r);
  for (const e of events) {
    if (e.type === 'claim.staged' && typeof e.seq === 'number' && admittedHere.has(e.seq)) {
      routineCount += 1;
      continue;
    }
    const reaction = ruledOutReactionOf(e);
    if (reaction) {
      const item = ruledOutItemOf(e, reaction, rowsBySeq, viewer);
      if (item) items.push(item);
      else routineCount += 1;
      continue;
    }
    const cls = classifyEvent(e, viewer, addressedSeqs, opts);
    if (cls === 'routine') {
      routineCount += 1;
      continue;
    }
    if (e.type === 'claim.admitted') {
      items.push({ seq: e.seq ?? -1, type: e.type, by: admittedByOf(e), class: cls, summary: admittedSummaryOf(e, opts.claimStatements) });
      continue;
    }
    items.push({ seq: e.seq ?? -1, type: e.type, by: byNameOf(e), class: cls, summary: summaryOf(e) });
  }

  return { sinceVersion, toVersion, items, routineCount };
}
