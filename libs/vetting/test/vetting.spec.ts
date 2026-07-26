// vetting.spec.ts — feature 029 gate for projectVetting. Covers the data-model
// invariants 1–8, 11: empty/total, flag-alone stays flagged, corroborated
// quarantine (SC-005), one-active-vote-per-voter flood immunity, self-retraction,
// reversible restore/override, human-override beats a weak tally, latest-decision-
// wins, and full attribution (no raw id surfaced).

import {
  flaggedEvent,
  overrideEvent,
  projectVetting,
  quarantinedEvent,
  restoredEvent,
  votedEvent,
  type ActorRef,
  type BuiltEvent,
  type VettingEvent,
} from '../src';

// ---- fixtures ----
const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const guest: ActorRef = { humanActorId: 'guest:g1', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const agent: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const agent2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };

let seq = 0;
function reset(): void { seq = 0; }
function at(n: number): string { return new Date(Date.parse('2026-07-26T12:00:00Z') + n * 1000).toISOString(); }
/** Wrap a built event as a timeline event with the next seq. */
function tl(b: BuiltEvent): VettingEvent { const s = seq++; return { seq: s, type: b.type, payload: b.payload }; }
/** A flaggable source item posted by someone (so the projection can resolve poster). */
function posted(actor: ActorRef, type = 'chat.message', text = 'some context'): VettingEvent {
  const s = seq++;
  return { seq: s, type, actorType: actor.kind === 'agent' ? 'system' : 'human', actorId: actor.kind === 'agent' ? actor.agentInstanceId : actor.humanActorId, payload: { text, humanActorId: actor.humanActorId, agentInstanceId: actor.agentInstanceId, displayName: actor.displayName, kind: actor.kind } };
}

describe('projectVetting (feature 029)', () => {
  beforeEach(reset);

  it('INV-1: empty timeline → empty + total; never throws on unknown events', () => {
    expect(projectVetting([])).toEqual({ items: [], quarantinedSeqs: [], incidentOpen: true });
    const junk: VettingEvent[] = [{ seq: 0, type: 'some.unknown', payload: {} }, { seq: 1, type: 'chat.message', payload: { text: 'hi' } }];
    expect(() => projectVetting(junk)).not.toThrow();
    expect(projectVetting(junk).quarantinedSeqs).toEqual([]);
  });

  it('INV-2: a flag alone (no corroborated votes) → flagged, NOT quarantined', () => {
    const src = posted(dana);
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'stale log', actor: ravi }, at(1)))];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('flagged');
    expect(p.quarantinedSeqs).toEqual([]);
  });

  it('INV-3 / SC-005: net≥threshold AND ≥2 distinct human voters → quarantined; seq in quarantinedSeqs', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong incident log', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: guest }, at(3))),
    ];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('quarantined');
    expect(p.quarantinedSeqs).toContain(src.seq!);
    expect(p.items[0].rejectionReason).toBe('wrong incident log');
  });

  it('SC-005: agents voting alone can NEVER quarantine a human', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'agent thinks wrong', actor: agent }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: agent }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: agent2 }, at(3))),
    ];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('flagged');
    expect(p.quarantinedSeqs).toEqual([]);
  });

  it('one human + one agent CAN quarantine (≥1 human corroborator)', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: agent }, at(3))),
    ];
    expect(projectVetting(events).quarantinedSeqs).toContain(src.seq!);
  });

  it('INV-4 / SC-005: one voter flooding → one active vote, no lone-actor quarantine', () => {
    const src = posted(dana);
    const floods = [1, 2, 3, 4, 5].map((n) => tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(n))));
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'x', actor: ravi }, at(0))), ...floods];
    const p = projectVetting(events);
    expect(p.items[0].tally.concur).toBe(1); // deduped to a single active vote
    expect(p.items[0].state).toBe('flagged');
    expect(p.quarantinedSeqs).toEqual([]);
  });

  it('re-vote replaces stance (concur→dissent), one active vote per voter', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'x', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'dissent', actor: ravi }, at(3))),
    ];
    const t = projectVetting(events).items[0].tally;
    expect(t.concur).toBe(0);
    expect(t.dissent).toBe(1);
    expect(t.distinctVoters).toBe(1);
  });

  it('INV-5: self-retraction by the poster → quarantined, no corroboration', () => {
    const src = posted(dana);
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'ignore my last message', selfRetraction: true, actor: dana }, at(1)))];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('quarantined');
    expect(p.items[0].history.some((h) => h.trigger === 'self-retraction')).toBe(true);
    expect(p.quarantinedSeqs).toContain(src.seq!);
  });

  it('INV-6 / SC-007: human restore after quarantine → restored, seq removed', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: guest }, at(3))),
      tl(restoredEvent({ targetSeq: src.seq!, reason: 'was actually relevant', actor: dana }, at(4))),
    ];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('restored');
    expect(p.quarantinedSeqs).not.toContain(src.seq!);
  });

  it('INV-7 / FR-009: human override{quarantine} with a weak tally → quarantined', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'clearly misleading', actor: ravi }, at(1))),
      tl(overrideEvent({ targetSeq: src.seq!, decision: 'quarantine', reason: 'IC call', actor: ravi }, at(2))),
    ];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('quarantined');
    expect(p.quarantinedSeqs).toContain(src.seq!);
    expect(p.items[0].history.some((h) => h.trigger === 'human-override')).toBe(true);
  });

  it('INV-8: latest-decision-wins — quarantine → restore → override{quarantine}', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: guest }, at(3))),
      tl(restoredEvent({ targetSeq: src.seq!, actor: dana }, at(4))),
      tl(overrideEvent({ targetSeq: src.seq!, decision: 'quarantine', reason: 're-quarantine', actor: dana }, at(5))),
    ];
    const p = projectVetting(events);
    expect(p.items[0].state).toBe('quarantined');
    expect(p.quarantinedSeqs).toContain(src.seq!);
  });

  it('an explicit context.quarantined event is honored (service-appended)', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, at(1))),
      tl(quarantinedEvent({ targetSeq: src.seq!, trigger: 'tally', rejectionReason: 'wrong' }, at(2))),
    ];
    expect(projectVetting(events).quarantinedSeqs).toContain(src.seq!);
  });

  it('INV-11 / SC-006: every flag/vote carries a resolved displayName/kind — no raw id', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, at(1))),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: agent }, at(2))),
    ];
    const item = projectVetting(events).items[0];
    expect(item.poster.displayName).toBe('Dana Ops');
    expect(item.flags[0].actor.displayName).toBe('Ravi IC');
    expect(item.flags[0].actor.kind).toBe('member');
  });

  it('incidentOpen freezes when a resolved status.changed is present', () => {
    const src = posted(dana);
    const closed: VettingEvent = { seq: seq++, type: 'status.changed', payload: { status: 'resolved' } };
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'x', actor: ravi }, at(1))), closed];
    expect(projectVetting(events).incidentOpen).toBe(false);
    expect(projectVetting(events, { incidentOpen: true }).incidentOpen).toBe(true); // explicit opt wins
  });

  it('is deterministic — same events → same projection', () => {
    const src = posted(dana);
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'x', actor: ravi }, at(1))), tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, at(2)))];
    expect(projectVetting(events)).toEqual(projectVetting(events));
  });
});
