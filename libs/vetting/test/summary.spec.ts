// summary.spec.ts — feature 029 US4 gate. buildWrongContextSummary lists 100% of
// flagged/down-voted items (SC-003) with poster/outcome/reason; a restored item is
// honest about the reversal (contested); an empty incident yields an explicit note
// (FR-016).

import {
  buildWrongContextSummary,
  flaggedEvent,
  overrideEvent,
  projectVetting,
  restoredEvent,
  votedEvent,
  type ActorRef,
  type BuiltEvent,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const guest: ActorRef = { humanActorId: 'guest:g1', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };

let seq = 0;
function tl(b: BuiltEvent): VettingEvent { return { seq: seq++, type: b.type, payload: b.payload }; }
function posted(actor: ActorRef, text = 'ctx'): VettingEvent {
  return { seq: seq++, type: 'chat.message', actorType: 'human', actorId: actor.humanActorId, payload: { text, humanActorId: actor.humanActorId, displayName: actor.displayName, kind: actor.kind } };
}

describe('buildWrongContextSummary (feature 029 US4)', () => {
  beforeEach(() => { seq = 0; });

  it('empty → explicit note (FR-016)', () => {
    expect(buildWrongContextSummary(projectVetting([]))).toEqual({ entries: [], note: 'No context was flagged.' });
  });

  it('SC-003: lists a quarantined item with poster, outcome, and reason', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'stale log from another incident', actor: ravi }, 't1')),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, 't2')),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: guest }, 't3')),
    ];
    const section = buildWrongContextSummary(projectVetting(events));
    expect(section.entries).toHaveLength(1);
    expect(section.entries[0]).toMatchObject({
      targetSeq: src.seq!,
      postedBy: 'Dana Ops',
      outcome: 'quarantined',
      rejectionReason: 'stale log from another incident',
      contested: false,
    });
    expect(section.entries[0].voteOutcome).toBe('2 concur / 0 dissent');
  });

  it('a restored item shows outcome:restored + contested:true (honest about reversals)', () => {
    const src = posted(dana);
    const events = [
      src,
      tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, 't1')),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: ravi }, 't2')),
      tl(votedEvent({ targetSeq: src.seq!, stance: 'concur', actor: guest }, 't3')),
      tl(restoredEvent({ targetSeq: src.seq!, actor: dana }, 't4')),
    ];
    const e = buildWrongContextSummary(projectVetting(events)).entries[0];
    expect(e.outcome).toBe('restored');
    expect(e.contested).toBe(true);
  });

  it('a flagged-but-not-quarantined item is listed as contested (never dropped)', () => {
    const src = posted(dana);
    const events = [src, tl(flaggedEvent({ targetSeq: src.seq!, targetKind: 'chat.message', reason: 'maybe wrong', actor: ravi }, 't1'))];
    const e = buildWrongContextSummary(projectVetting(events)).entries[0];
    expect(e.outcome).toBe('contested');
    expect(e.contested).toBe(false);
  });

  it('lists 100% of flagged items across a mixed incident', () => {
    const a = posted(dana, 'ctx-a');
    const b = posted(ravi, 'ctx-b');
    const events = [
      a,
      b,
      tl(flaggedEvent({ targetSeq: a.seq!, targetKind: 'chat.message', reason: 'a wrong', actor: ravi }, 't1')),
      tl(overrideEvent({ targetSeq: a.seq!, decision: 'quarantine', reason: 'IC', actor: ravi }, 't2')),
      tl(flaggedEvent({ targetSeq: b.seq!, targetKind: 'finding', reason: 'b wrong', actor: dana }, 't3')),
    ];
    const entries = buildWrongContextSummary(projectVetting(events)).entries;
    expect(entries.map((e) => e.targetSeq).sort((x, y) => x - y)).toEqual([a.seq!, b.seq!].sort((x, y) => x - y));
  });
});
