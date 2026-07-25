// policy.spec.ts — feature 029 gate for the pure quarantine decision. Encodes the
// confirmed quorum: net≥threshold AND ≥minVoters distinct concurring voters with
// ≥1 human; a self-retraction shortcut; and the agent-alone rejection (SC-005).

import { DEFAULT_POLICY, decideQuarantine, type ConfidenceTally, type Flag } from '../src';

function tally(over: Partial<ConfidenceTally>): ConfidenceTally {
  return { targetSeq: 1, concur: 0, dissent: 0, net: 0, distinctVoters: 0, concurByKind: { human: 0, agent: 0 }, ...over };
}
const noFlags: Flag[] = [];

describe('decideQuarantine (feature 029 policy)', () => {
  it('DEFAULT_POLICY is threshold 2 / minVoters 2', () => {
    expect(DEFAULT_POLICY).toEqual({ threshold: 2, minVoters: 2 });
  });

  it('two distinct human concurs (net≥2) → quarantine via tally', () => {
    const t = tally({ concur: 2, net: 2, distinctVoters: 2, concurByKind: { human: 2, agent: 0 } });
    expect(decideQuarantine(t, noFlags)).toEqual({ quarantine: true, trigger: 'tally' });
  });

  it('one human + one agent concur (net≥2, ≥1 human) → quarantine', () => {
    const t = tally({ concur: 2, net: 2, distinctVoters: 2, concurByKind: { human: 1, agent: 1 } });
    expect(decideQuarantine(t, noFlags).quarantine).toBe(true);
  });

  it('SC-005: agents alone can never satisfy the corroboration minimum', () => {
    const twoAgents = tally({ concur: 2, net: 2, distinctVoters: 2, concurByKind: { human: 0, agent: 2 } });
    expect(decideQuarantine(twoAgents, noFlags).quarantine).toBe(false);
    const oneAgent = tally({ concur: 1, net: 1, distinctVoters: 1, concurByKind: { human: 0, agent: 1 } });
    expect(decideQuarantine(oneAgent, noFlags).quarantine).toBe(false);
  });

  it('one human concur alone (below minVoters) → no quarantine', () => {
    const t = tally({ concur: 1, net: 1, distinctVoters: 1, concurByKind: { human: 1, agent: 0 } });
    expect(decideQuarantine(t, noFlags).quarantine).toBe(false);
  });

  it('dissent drags net below threshold → contested, no quarantine', () => {
    const t = tally({ concur: 2, dissent: 1, net: 1, distinctVoters: 3, concurByKind: { human: 2, agent: 0 } });
    expect(decideQuarantine(t, noFlags).quarantine).toBe(false);
  });

  it('self-retraction quarantines with no corroboration', () => {
    const flags: Flag[] = [
      { targetSeq: 1, targetKind: 'chat.message', reason: 'ignore my last msg', selfRetraction: true, at: 't', actor: { humanActorId: 'u1', agentInstanceId: '', displayName: 'Dana', kind: 'member' } },
    ];
    expect(decideQuarantine(tally({}), flags)).toEqual({ quarantine: true, trigger: 'self-retraction' });
  });

  it('honors a custom policy', () => {
    const t = tally({ concur: 3, net: 3, distinctVoters: 3, concurByKind: { human: 3, agent: 0 } });
    expect(decideQuarantine(t, noFlags, { threshold: 4, minVoters: 2 }).quarantine).toBe(false);
    expect(decideQuarantine(t, noFlags, { threshold: 3, minVoters: 3 }).quarantine).toBe(true);
  });
});
