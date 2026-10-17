// native-policy.spec.ts — expandPolicy and the native additions to the
// escalation chain (specs/20261017-130858-native-oncall, review #2, #3, #5).
// The PagerDuty and fallback shapes are pinned byte for byte at the end.

import {
  ONCALL_EVENT_TYPES,
  attemptedEscalationLevels,
  buildEscalationChain,
  chainIdentity,
  escalationPagedEvent,
  escalationPolicyVersionOf,
  escalationSkippedEvent,
  expandPolicy,
  isOnCallEvent,
  nativeLevelNumber,
  resolveNextEscalation,
  type EscalationLevel,
  type NativePolicy,
  type NativePolicyTarget,
  type OnCallResponder,
} from '../src';

function responder(id: string): OnCallResponder {
  return {
    responderId: id,
    displayName: id,
    slackReachable: 'unmatched',
    role: 'other',
    escalationPolicyRef: 'POL',
    provenance: { lookupSeq: -1, query: 'q' },
  };
}

const policy: NativePolicy = {
  id: 'POL',
  steps: [
    { targets: [{ kind: 'schedule', id: 'primary' }], waitMinutes: 5 },
    { targets: [{ kind: 'schedule', id: 'secondary' }, { kind: 'user', id: 'manager' }], waitMinutes: 10 },
  ],
  repeat: 1,
};

describe('expandPolicy', () => {
  const onCall: Record<string, string[]> = { primary: ['alice'], secondary: ['bob'] };
  const resolve = (t: NativePolicyTarget) => (t.kind === 'user' ? [{ id: t.id }] : (onCall[t.id] ?? []).map((id) => ({ id })));

  it('unrolls repeat into stable levels with each step’s own wait', () => {
    const out = expandPolicy(policy, resolve, '2026-03-02T10:00:00.000Z');
    expect(out.stableLevels).toBe(true);
    expect(out.levels.map((l) => [l.level, l.step, l.waitMinutes, l.responders.map((r) => r.id)])).toEqual([
      [1, 1, 5, ['alice']],
      [2, 2, 10, ['bob', 'manager']],
      [3, 1, 5, ['alice']],
      [4, 2, 10, ['bob', 'manager']],
    ]);
    expect(out.levels[1].scheduleIds).toEqual(['secondary']);
  });

  it('keeps a step with nobody on call as a skipped level, never renumbering', () => {
    const out = expandPolicy(
      { ...policy, steps: [policy.steps[0], { targets: [{ kind: 'schedule', id: 'empty' }], waitMinutes: 10 }, policy.steps[0]] },
      resolve,
      '2026-03-02T10:00:00.000Z',
    );
    expect(out.levels.map((l) => l.level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(out.levels[1]).toMatchObject({ level: 2, responders: [], skipped: { reason: 'nobody-on-call', scheduleIds: ['empty'] } });
    expect(out.levels[4].skipped).toBeDefined();
  });

  it('de-duplicates a person reached by two targets of one step', () => {
    const out = expandPolicy(
      { id: 'P', repeat: 0, steps: [{ targets: [{ kind: 'schedule', id: 'primary' }, { kind: 'user', id: 'alice' }], waitMinutes: 3 }] },
      resolve,
      '2026-03-02T10:00:00.000Z',
    );
    expect(out.levels[0].responders.map((r) => r.id)).toEqual(['alice']);
  });

  it('numbers levels repeatIndex * steps + stepIndex + 1', () => {
    expect(nativeLevelNumber(0, 0, 3)).toBe(1);
    expect(nativeLevelNumber(2, 1, 3)).toBe(8);
  });
});

describe('a stableLevels chain', () => {
  const levels: EscalationLevel[] = [
    { level: 1, responders: [responder('alice')], waitMinutes: 5 },
    { level: 2, responders: [], waitMinutes: 10, skipped: { reason: 'nobody-on-call', scheduleIds: ['secondary'] } },
    { level: 3, responders: [responder('alice')], waitMinutes: 5 },
  ];
  const chain = buildEscalationChain({ policyRef: 'POL', providerId: 'native', policyLevels: levels, stableLevels: true });
  const chainId = chainIdentity(chain);

  it('keeps numbers, waits and skipped levels', () => {
    expect(chain).toMatchObject({ source: 'provider-policy', policyRef: 'POL', providerId: 'native', stableLevels: true });
    expect(chain.levels.map((l) => [l.level, l.waitMinutes, Boolean(l.skipped)])).toEqual([
      [1, 5, false],
      [2, 10, true],
      [3, 5, false],
    ]);
  });

  it('treats level 1 as attempted when told so (the round’s own initial page)', () => {
    const step = resolveNextEscalation(chain, [], 7, chainId, [1]);
    expect(step).toMatchObject({ outcome: 'next-level', level: 2, waitMinutes: 10, skipped: { scheduleIds: ['secondary'] } });
    expect(step.attemptedLevels).toEqual([1]);
  });

  it('a recorded skip counts as attempted, scoped by round and chain', () => {
    const skipped = escalationSkippedEvent(7, 2, 'provider-policy', 'POL', chainId, ['secondary'], '2026-03-02T10:00:00.000Z', 'native');
    expect(isOnCallEvent(skipped.type)).toBe(true);
    expect(skipped.type).toBe(ONCALL_EVENT_TYPES.escalationSkipped);
    expect(attemptedEscalationLevels([skipped], 7, chainId)).toEqual([2]);
    expect(attemptedEscalationLevels([skipped], 8, chainId)).toEqual([]);
    expect(attemptedEscalationLevels([skipped], 7, 'org-fallback||')).toEqual([]);
    const step = resolveNextEscalation(chain, [skipped], 7, chainId, [1]);
    expect(step).toMatchObject({ outcome: 'next-level', level: 3 });
  });

  it('runs out into chain-exhausted after every level', () => {
    const events = [
      escalationSkippedEvent(7, 2, 'provider-policy', 'POL', chainId, ['secondary'], 'x', 'native'),
      escalationPagedEvent(7, 3, ['alice'], 'provider-policy', 'POL', 'y', 'native'),
    ];
    expect(resolveNextEscalation(chain, events, 7, chainId, [1]).outcome).toBe('chain-exhausted');
  });

  it('falls back to the org list when no level has anyone', () => {
    const empty = buildEscalationChain({
      policyRef: 'POL',
      providerId: 'native',
      stableLevels: true,
      policyLevels: [{ level: 1, responders: [] }],
      orgFallback: [responder('fb')],
    });
    expect(empty.source).toBe('org-fallback');
    expect(empty.stableLevels).toBeUndefined();
  });
});

describe('PagerDuty and fallback chains are unchanged (SC-004)', () => {
  it('a PagerDuty chain is renumbered over usable levels and carries no new fields', () => {
    const chain = buildEscalationChain({
      policyRef: 'P1',
      providerId: 'pagerduty',
      policyLevels: [
        { level: 1, responders: [responder('a')] },
        { level: 2, responders: [] },
        { level: 3, responders: [responder('b')] },
      ],
    });
    expect(chain).toEqual({
      source: 'provider-policy',
      policyRef: 'P1',
      providerId: 'pagerduty',
      levels: [
        { level: 1, responders: [responder('a')] },
        { level: 2, responders: [responder('b')] },
      ],
    });
    const step = resolveNextEscalation(chain, [], 1, chainIdentity(chain));
    expect(step).toEqual({
      chainSource: 'provider-policy',
      policyRef: 'P1',
      providerId: 'pagerduty',
      attemptedLevels: [],
      totalLevels: 2,
      outcome: 'next-level',
      level: 1,
      responders: [responder('a')],
    });
  });

  it('a fallback chain is unchanged', () => {
    expect(buildEscalationChain({ orgFallback: [responder('x')] })).toEqual({
      source: 'org-fallback',
      policyRef: '',
      levels: [{ level: 1, responders: [responder('x')] }],
    });
  });

  it('the approval version only changes when a native fingerprint is present', () => {
    const cfg = { timeoutMinutes: 5, fallbackResponders: [{ responderId: 'r', displayName: 'R' }] };
    const pd = escalationPolicyVersionOf(cfg);
    expect(escalationPolicyVersionOf({ ...cfg, nativePolicyFingerprint: undefined })).toBe(pd);
    expect(escalationPolicyVersionOf({ ...cfg, nativePolicyFingerprint: 'abc' })).not.toBe(pd);
    expect(escalationPolicyVersionOf({ ...cfg, nativePolicyFingerprint: 'abd' })).not.toBe(escalationPolicyVersionOf({ ...cfg, nativePolicyFingerprint: 'abc' }));
  });
});
