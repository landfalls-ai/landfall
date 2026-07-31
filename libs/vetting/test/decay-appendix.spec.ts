// decay-appendix.spec.ts — feature 034 T034. Invariant 14 (decay MARKS by
// default and demotes only by an explicit, attributed event when the policy says
// so — never a silent disappearance) and invariant 4 / SC-009 (100% of
// non-admitted claims reach the close-out appendix; withdrawn ones as a count
// only; an explicit note when empty).
import {
  admittedEvent,
  buildConsideredNotAdmitted,
  demotedEvent,
  KIND_POLICIES,
  positionEvent,
  projectClaims,
  stagedEvent,
  verifiedEvent,
  withdrawnEvent,
  type ActorRef,
  type AdmissionPolicy,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): VettingEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 6, 31, 14, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

/** An admitted correlation claim: authored by a member, corroborated by another. */
function admittedTimeline(): VettingEvent[] {
  seq = 0;
  return [
    wrap(stagedEvent({ claimClass: 'correlation', statement: 'the 5xx spike tracks the rollback', actor: dana }, T(5))),
    wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
  ];
}

const DEMOTE_ON_STALE: AdmissionPolicy = { ...KIND_POLICIES.incident, demoteOnStale: true };

describe('INVARIANT 14 — decay marks; it never silently removes', () => {
  it('inside the freshness window nothing is stale', () => {
    const p = projectClaims(admittedTimeline(), { now: T(20) });
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.staleSeqs).toEqual([]);
    expect(p.claims[0].stale).toBeUndefined();
  });

  it('past the window (default policy) the claim is MARKED stale but stays admitted', () => {
    const p = projectClaims(admittedTimeline(), { now: T(50) });
    expect(p.admittedSeqs).toEqual([0]); // still in shared context
    expect(p.staleSeqs).toEqual([0]);
    expect(p.claims[0].stale).toBe(true);
    expect(p.claims[0].evidenceAgeMs).toBeGreaterThan(KIND_POLICIES.incident.freshnessMs!);
    expect(p.pendingDemotions).toEqual([]); // nothing to append — nothing removed
  });

  it('with demoteOnStale the projection produces an EXPLICIT demotion for the service to append', () => {
    const p = projectClaims(admittedTimeline(), { now: T(50), policy: DEMOTE_ON_STALE });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.claims[0].state).toBe('staged');
    expect(p.pendingDemotions).toEqual([
      { claimSeq: 0, trigger: 'decay', shortfall: { text: expect.stringContaining('Re-verify'), missing: { verification: true } } },
    ]);
    // the transition is recorded in the claim's own audit history — never silent
    expect(p.claims[0].history.some((h) => h.trigger === 'decay' && h.state === 'staged')).toBe(true);
  });

  it('a stale claim is RE-ADMITTABLE on fresh evidence', () => {
    seq = 0;
    const tl = [
      ...admittedTimeline(),
      wrap(demotedEvent({ claimSeq: 0, trigger: 'decay' }, T(40))),
      // fresh evidence arrives
      wrap(verifiedEvent({ claimSeq: 0, outcome: 'succeeded', descriptorRef: 'd1', detail: 're-resolved' }, T(55))),
    ];
    const p = projectClaims(tl, { now: T(56), policy: DEMOTE_ON_STALE });
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.claims[0].stale).toBeUndefined();
  });

  it('a demoted-by-decay claim does NOT re-admit itself on the same old evidence (no decay/admit loop)', () => {
    seq = 0;
    const tl = [...admittedTimeline(), wrap(demotedEvent({ claimSeq: 0, trigger: 'decay' }, T(40)))];
    const p = projectClaims(tl, { now: T(60), policy: DEMOTE_ON_STALE });
    expect(p.admittedSeqs).toEqual([]);
  });

  it('a FAILED re-verification demotes an admitted claim explicitly', () => {
    seq = 0;
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'cache hit ratio dropped', descriptorRef: 'd1', actor: bot }, T(5))),
      wrap(verifiedEvent({ claimSeq: 0, outcome: 'succeeded', descriptorRef: 'd1', detail: 'ok' }, T(6))),
    ];
    expect(projectClaims(tl, { now: T(10) }).admittedSeqs).toEqual([0]);
    // …which the service materializes as an auditable event (T014 reconciliation).
    tl.push(wrap(admittedEvent({ claimSeq: 0, trigger: 'auto-verified' }, T(7))));

    tl.push(wrap(verifiedEvent({ claimSeq: 0, outcome: 'failed', descriptorRef: 'd1', detail: 'descriptor no longer resolves' }, T(9))));
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.pendingDemotions[0]).toMatchObject({ claimSeq: 0, trigger: 'verification-failed' });
  });

  it('a policy with no freshness window never marks anything stale', () => {
    expect(projectClaims(admittedTimeline(), { now: T(9999), policy: KIND_POLICIES.feature }).staleSeqs).toEqual([]);
  });
});

describe('INVARIANT 4 / SC-009 — the close-out appendix loses nothing', () => {
  function mixed(): VettingEvent[] {
    seq = 0;
    return [
      // 0: admitted
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'admitted claim', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      // 2: staged, agent-only
      wrap(stagedEvent({ claimClass: 'causal', statement: 'agent-only causal claim', actor: bot }, T(7))),
      // 3: staged, contested
      wrap(stagedEvent({ claimClass: 'causal', statement: 'contested claim', actor: dana }, T(8))),
      wrap(positionEvent({ claimSeq: 3, position: 'contest', reason: 'timing is wrong', actor: ravi }, T(9))),
      // 5: withdrawn
      wrap(stagedEvent({ claimClass: 'directive', statement: 'SENSITIVE retracted directive', actor: sam }, T(10))),
      wrap(withdrawnEvent({ claimSeq: 5, actor: sam }, T(11))),
    ];
  }

  it('lists 100% of non-admitted claims with author, class, final level and final shortfall', () => {
    const section = buildConsideredNotAdmitted(projectClaims(mixed(), { now: T(12) }));
    expect(section.entries.map((e) => e.claimSeq)).toEqual([2, 3]);
    for (const e of section.entries) {
      expect(e.statement.length).toBeGreaterThan(0);
      expect(e.authoredBy).toBeTruthy();
      expect(e.class).toBeTruthy();
      expect(e.finalLevel).toBeTruthy();
      expect(e.finalShortfall?.text.length).toBeGreaterThan(0);
    }
    expect(section.entries.find((e) => e.claimSeq === 2)!.authoredBy).toBe('Diagnosis Agent');
    expect(section.entries.find((e) => e.claimSeq === 3)!.finalLevel).toBe('unsupported');
  });

  it('the ADMITTED claim never appears in the appendix', () => {
    const section = buildConsideredNotAdmitted(projectClaims(mixed(), { now: T(12) }));
    expect(section.entries.some((e) => e.claimSeq === 0)).toBe(false);
  });

  it('WITHDRAWN claims are a COUNT only — never content (FR-034)', () => {
    const section = buildConsideredNotAdmitted(projectClaims(mixed(), { now: T(12) }));
    expect(section.withdrawnCount).toBe(1);
    expect(JSON.stringify(section)).not.toContain('SENSITIVE');
  });

  it('never surfaces a raw id (FR-024)', () => {
    const section = buildConsideredNotAdmitted(projectClaims(mixed(), { now: T(12) }));
    const s = JSON.stringify(section);
    expect(s).not.toContain('u-dana');
    expect(s).not.toContain('guest:sam');
  });

  it('empty → an EXPLICIT note (FR-035), not an empty section the reader has to interpret', () => {
    const section = buildConsideredNotAdmitted(projectClaims([], {}));
    expect(section).toEqual({ entries: [], withdrawnCount: 0, note: 'No claims were left unadmitted.' });
  });

  it('withdrawals alone suppress the "nothing unadmitted" note — something WAS considered', () => {
    seq = 0;
    const tl = [wrap(stagedEvent({ claimClass: 'causal', statement: 'x', actor: dana }, T(5))), wrap(withdrawnEvent({ claimSeq: 0, actor: dana }, T(6)))];
    const section = buildConsideredNotAdmitted(projectClaims(tl, {}));
    expect(section.note).toBeUndefined();
    expect(section.withdrawnCount).toBe(1);
  });

  it('is total — a missing projection does not throw', () => {
    expect(() => buildConsideredNotAdmitted(undefined)).not.toThrow();
  });
});
