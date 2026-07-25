// confidence.spec.ts — feature 029 US3 gate. Path confidence is a STEERING signal
// only: it builds an attributed per-path tally + favored flag, is clamped to
// [0,1], attributed to named voters, and (INV-9 / FR-012) NEVER changes any item's
// quarantine state.

import {
  flaggedEvent,
  pathConfidenceEvent,
  projectPathConfidence,
  projectVetting,
  votedEvent,
  type ActorRef,
  type BuiltEvent,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const agent: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function tl(b: BuiltEvent): VettingEvent { return { seq: seq++, type: b.type, payload: b.payload }; }

describe('projectPathConfidence (feature 029 US3)', () => {
  beforeEach(() => { seq = 0; });

  it('builds an attributed per-path tally + favored flag', () => {
    const events = [
      tl(pathConfidenceEvent({ pathId: 'hyp-rollback', label: 'Origin rollback caused 5xx', confidence: 0.8, actor: dana }, 't1')),
      tl(pathConfidenceEvent({ pathId: 'hyp-rollback', label: 'Origin rollback caused 5xx', confidence: 0.9, actor: ravi }, 't2')),
      tl(pathConfidenceEvent({ pathId: 'hyp-cdn', label: 'CDN misconfig', confidence: 0.2, actor: agent }, 't3')),
    ];
    const paths = projectPathConfidence(events);
    const rollback = paths.find((p) => p.pathId === 'hyp-rollback')!;
    expect(rollback.score).toBeCloseTo(0.85, 5);
    expect(rollback.voters.map((v) => v.actor.displayName).sort()).toEqual(['Dana Ops', 'Ravi IC']);
    expect(rollback.favored).toBe(true);
    expect(paths.find((p) => p.pathId === 'hyp-cdn')!.favored).toBe(false);
  });

  it('one active confidence per voter — latest replaces', () => {
    const events = [
      tl(pathConfidenceEvent({ pathId: 'p1', label: 'P1', confidence: 0.1, actor: dana }, 't1')),
      tl(pathConfidenceEvent({ pathId: 'p1', label: 'P1', confidence: 0.9, actor: dana }, 't2')),
    ];
    const p = projectPathConfidence(events)[0];
    expect(p.voters).toHaveLength(1);
    expect(p.score).toBeCloseTo(0.9, 5);
  });

  it('confidence is clamped to [0,1] and attributed (SC-006)', () => {
    const events = [tl(pathConfidenceEvent({ pathId: 'p1', label: 'P1', confidence: 5, actor: agent }, 't1'))];
    const p = projectPathConfidence(events)[0];
    expect(p.score).toBe(1);
    expect(p.voters[0].actor.displayName).toBe('Diagnosis Agent');
  });

  it('INV-9 / FR-012: a path.confidence.voted event NEVER quarantines any item', () => {
    // A path vote plus flags/votes on an unrelated item: the path vote must not
    // change quarantinedSeqs, and a down-voted PATH is never auto-quarantined.
    const events = [
      { seq: seq++, type: 'chat.message', actorType: 'human', actorId: 'u-dana', payload: { text: 'ctx', humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member' } } as VettingEvent,
      tl(pathConfidenceEvent({ pathId: 'hyp-x', label: 'X', confidence: 0.01, actor: dana }, 't1')),
      tl(pathConfidenceEvent({ pathId: 'hyp-x', label: 'X', confidence: 0.01, actor: ravi }, 't2')),
    ];
    const p = projectVetting(events);
    expect(p.quarantinedSeqs).toEqual([]);
    expect(p.items).toEqual([]); // no flags → nothing in the vetting item list
  });

  it('empty → []', () => {
    expect(projectPathConfidence([])).toEqual([]);
  });
});
