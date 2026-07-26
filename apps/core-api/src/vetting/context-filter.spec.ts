// context-filter.spec.ts — feature 029 unit gate (T015). Proves the agent-context
// EXCLUSION filter drops every quarantinedSeqs member and keeps everything else,
// so the SC-001 safety property holds at the enforcement point. The filter never
// mutates events (hide-not-delete) and items that pass are unchanged (still
// untrusted data — FR-007/SC-004: the filter decides membership only).
import { excludeQuarantined, quarantinedSeqSet, type SeqRow } from './context-filter';
import { flaggedEvent, votedEvent, type ActorRef } from '@landfall/vetting';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const guest: ActorRef = { humanActorId: 'guest:g1', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): SeqRow { return { seq: seq++, type: b.type, payload: b.payload }; }
function chat(text: string, actor: ActorRef): SeqRow {
  return { seq: seq++, type: 'chat.message', actorType: 'human', actorId: actor.humanActorId, payload: { text, humanActorId: actor.humanActorId, displayName: actor.displayName, kind: actor.kind } };
}

describe('agent-context exclusion filter (feature 029, SC-001)', () => {
  beforeEach(() => { seq = 0; });

  it('drops the quarantined seq and keeps every other event', () => {
    const wrong = chat('stale log from a different incident', dana); // seq 0 — will be quarantined
    const good = chat('real finding: origin 5xx spiking', ravi); // seq 1 — must survive
    const timeline: SeqRow[] = [
      wrong,
      good,
      wrap(flaggedEvent({ targetSeq: wrong.seq!, targetKind: 'chat.message', reason: 'wrong incident', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: guest }, 't3')),
    ];

    const quarantined = quarantinedSeqSet(timeline);
    expect(quarantined.has(wrong.seq!)).toBe(true);
    expect(quarantined.has(good.seq!)).toBe(false);

    const filtered = excludeQuarantined(timeline);
    expect(filtered.some((e) => e.seq === wrong.seq!)).toBe(false); // excluded
    expect(filtered.some((e) => e.seq === good.seq!)).toBe(true); // kept
    // hide-not-delete: the original timeline is untouched (event still present).
    expect(timeline.some((e) => e.seq === wrong.seq!)).toBe(true);
  });

  it('a merely-flagged item (not yet quarantined) is NOT excluded', () => {
    const item = chat('maybe wrong', dana);
    const timeline: SeqRow[] = [item, wrap(flaggedEvent({ targetSeq: item.seq!, targetKind: 'chat.message', reason: 'unsure', actor: ravi }, 't1'))];
    expect(quarantinedSeqSet(timeline).size).toBe(0);
    expect(excludeQuarantined(timeline).some((e) => e.seq === item.seq!)).toBe(true);
  });

  it('an agent-only down-vote can never exclude a human message (SC-005)', () => {
    const item = chat('human context', dana);
    const agent: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
    const agent2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };
    const timeline: SeqRow[] = [
      item,
      wrap(flaggedEvent({ targetSeq: item.seq!, targetKind: 'chat.message', reason: 'agent disagrees', actor: agent }, 't1')),
      wrap(votedEvent({ targetSeq: item.seq!, stance: 'concur', actor: agent }, 't2')),
      wrap(votedEvent({ targetSeq: item.seq!, stance: 'concur', actor: agent2 }, 't3')),
    ];
    expect(quarantinedSeqSet(timeline).size).toBe(0);
    expect(excludeQuarantined(timeline).some((e) => e.seq === item.seq!)).toBe(true);
  });

  it('empty/clean timeline returns unchanged', () => {
    const timeline: SeqRow[] = [chat('hello', dana)];
    expect(excludeQuarantined(timeline)).toBe(timeline);
  });
});
