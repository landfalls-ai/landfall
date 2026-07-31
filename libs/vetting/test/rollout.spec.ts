// rollout.spec.ts — feature 034 T040 / SC-014. The property this suite defends
// is the one that makes the feature safe to ship at all:
//
//   with the gate OFF, behavior is INDISTINGUISHABLE from before the feature
//   existed; and turning it ON mid-engagement REMOVES NOTHING.
//
// Both halves matter. The first is why this can land on `main` default-OFF. The
// second is why an admin can flip the switch during a live outage without the
// room watching context vanish underneath them — every pre-existing claim is
// grandfathered as admitted, and says so in its own explanation rather than
// silently appearing to have passed a bar it never faced.
import { positionEvent, projectClaims, stagedEvent, type ActorRef, type VettingEvent } from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };

let seq = 0;
const wrap = (b: { type: string; payload: Record<string, unknown> }): VettingEvent => ({ seq: seq++, type: b.type, payload: b.payload });
const T = (m: number): string => new Date(Date.UTC(2026, 6, 31, 14, m, 0)).toISOString();

/** A mixed engagement: claims that WOULD be admitted, and claims that would not. */
function engagement(): VettingEvent[] {
  seq = 0;
  return [
    wrap(stagedEvent({ claimClass: 'observation', statement: 'cache hit ratio dropped', actor: bot }, T(1))),
    wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: bot }, T(2))),
    wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: bot2 }, T(3))), // agent-only — would NOT admit
    wrap(stagedEvent({ claimClass: 'correlation', statement: 'latency tracks the deploy', actor: dana }, T(4))),
    wrap(positionEvent({ claimSeq: 3, position: 'corroborate', actor: bot2 }, T(5))), // WOULD admit (human author)
  ];
}

describe('SC-014 — gate OFF is indistinguishable from pre-034', () => {
  it('EVERY claim is in the shared context, regardless of what the bar would have said', () => {
    const p = projectClaims(engagement(), { gateEnabled: false, now: T(10) });
    expect(p.admittedSeqs).toEqual([0, 1, 3]);
    expect(p.claims.every((c) => c.state === 'admitted')).toBe(true);
  });

  it('NOTHING is staged, so no staging area, no pending count, no withheld context', () => {
    const p = projectClaims(engagement(), { gateEnabled: false, now: T(10) });
    expect(p.stagedSeqsByAuthorKey).toEqual({});
    expect(p.claims.filter((c) => c.state === 'staged')).toHaveLength(0);
  });

  it('no demotion is ever pending — nothing can be taken away when nothing is gated', () => {
    const p = projectClaims(engagement(), { gateEnabled: false, now: T(9999) });
    expect(p.pendingDemotions).toEqual([]);
  });

  it('the OFF projection is stable — the same events always yield the same result', () => {
    expect(projectClaims(engagement(), { gateEnabled: false, now: T(10) })).toEqual(projectClaims(engagement(), { gateEnabled: false, now: T(10) }));
  });
});

describe('SC-014 / FR-038 — enabling MID-ENGAGEMENT removes nothing', () => {
  const before = (): ReturnType<typeof projectClaims> => projectClaims(engagement(), { gateEnabled: false, now: T(10) });
  const after = (): ReturnType<typeof projectClaims> => projectClaims(engagement(), { gateEnabled: true, gateEnabledAt: T(6), now: T(10) });

  it('ZERO already-shared claims disappear at the moment the switch is flipped', () => {
    expect(after().admittedSeqs).toEqual(before().admittedSeqs);
  });

  it('each grandfathered claim SAYS SO — it is a visible decision, not an invisible default', () => {
    for (const c of after().claims) {
      expect(c.outcome!.trigger).toBe('grandfathered');
      const why = c.outcome!.contributions.find((x) => x.signal === 'grandfathered');
      expect(why).toBeDefined();
      expect(why!.why).toContain('predates');
    }
  });

  it('claims made AFTER the switch face the real bar — including the agent-only one', () => {
    seq = 0;
    const events = [
      ...engagement(),
      wrap(stagedEvent({ claimClass: 'causal', statement: 'a new agent-only causal claim', actor: bot }, T(20))),
      wrap(positionEvent({ claimSeq: 5, position: 'corroborate', actor: bot2 }, T(21))),
    ];
    const p = projectClaims(events, { gateEnabled: true, gateEnabledAt: T(6), now: T(22) });
    expect(p.admittedSeqs).toEqual([0, 1, 3]); // the grandfathered three, and only those
    expect(p.claims.find((c) => c.seq === 5)!.state).toBe('staged');
    expect(p.claims.find((c) => c.seq === 5)!.outcome!.shortfall!.missing.humanInChain).toBe(true);
  });

  it('turning the gate back OFF restores the pass-through — the switch is reversible', () => {
    expect(projectClaims(engagement(), { gateEnabled: false, now: T(10) }).admittedSeqs).toEqual([0, 1, 3]);
  });
});
