// confidence.spec.ts — the three-way classification (feature 042, T031/T032;
// FR-018, FR-021, FR-022, SC-004, SC-005).
//
// The gate-off block is the most important one in this file. Feature 034's
// admission gate ships DEFAULT-OFF, and `projectClaims` makes `admittedSeqs`
// contain EVERY claim when it is off. A classifier that simply consulted that
// set would mark every unverified guess `established` in exactly the
// configuration every organization actually runs — the natural implementation
// is backwards, so the branch is explicit and is tested on its own.
import {
  GATE_DISABLED_EXPLANATION,
  classifyClaim,
  classifyClaims,
  confidenceNote,
  isEstablished,
  recordedFact,
} from '../src/confidence';
import { claim, confidenceInputs } from './fixtures';

describe('recorded facts (FR-022) — the carve-out that keeps the brief useful', () => {
  it('classifies a property of the event log as established without corroboration', () => {
    const f = recordedFact('sev-1');
    expect(f).toEqual({ value: 'sev-1', confidence: 'established', basis: 'recorded-fact' });
    expect(isEstablished(f)).toBe(true);
  });

  it('does not pass through the claim classifier at all — a record is not an assertion', () => {
    // Recorded facts are built by `recordedFact`, never by `classifyClaim`, so
    // the gate-off branch below cannot reach them. That is the whole design.
    expect(recordedFact('ongoing').basis).toBe('recorded-fact');
  });
});

describe('classifyClaim with the corroboration gate ON', () => {
  it('classifies an admitted claim as established', () => {
    const out = classifyClaim(
      claim({ seq: 10, claimClass: 'causal', statement: 'The rollback caused it.' }),
      confidenceInputs({ admittedSeqs: new Set([10]) }),
    );
    expect(out).toMatchObject({ confidence: 'established', basis: 'admitted-claim' });
  });

  it('classifies a platform-verified observation as established', () => {
    const out = classifyClaim(
      claim({ seq: 11, claimClass: 'observation' }),
      confidenceInputs({ verifiedSeqs: new Set([11]) }),
    );
    expect(out).toMatchObject({ confidence: 'established', basis: 'verified-observation' });
  });

  it('does NOT let a verification promote a causal claim — verification is for observations', () => {
    const out = classifyClaim(
      claim({ seq: 12, claimClass: 'causal' }),
      confidenceInputs({ verifiedSeqs: new Set([12]) }),
    );
    expect(out).toMatchObject({ confidence: 'working-theory' });
  });

  it('classifies a staged claim as a working theory carrying 034\'s own shortfall text', () => {
    const out = classifyClaim(
      claim({
        seq: 13,
        claimClass: 'causal',
        humanInChain: true,
        shortfallText:
          'To admit this causal claim: get 1 more corroboration from a distinct participant.',
      }),
      confidenceInputs(),
    );
    expect(out).toMatchObject({ confidence: 'working-theory', basis: 'staged-claim' });
    expect(out!.whatWouldEstablishIt).toContain('1 more corroboration from a distinct participant');
  });

  it('classifies an agent-only claim above observation as a working theory', () => {
    const out = classifyClaim(
      claim({ seq: 14, claimClass: 'causal', humanInChain: false }),
      confidenceInputs(),
    );
    expect(out).toMatchObject({ confidence: 'working-theory', basis: 'agent-hypothesis' });
    expect(out!.whatWouldEstablishIt).toContain('human');
  });
});

describe('QUARANTINE is applied FIRST, before any classification (FR-020, SC-004)', () => {
  it('returns null for a quarantined claim — a deletion, not a label', () => {
    expect(
      classifyClaim(claim({ seq: 20 }), confidenceInputs({ quarantinedSeqs: new Set([20]) })),
    ).toBeNull();
  });

  it('returns null even when the claim is ALSO admitted — quarantine always wins', () => {
    expect(
      classifyClaim(
        claim({ seq: 21 }),
        confidenceInputs({ admittedSeqs: new Set([21]), quarantinedSeqs: new Set([21]) }),
      ),
    ).toBeNull();
  });

  it('returns null even when the gate is off — quarantine is checked above the gate branch', () => {
    expect(
      classifyClaim(
        claim({ seq: 22 }),
        confidenceInputs({ gateEnabled: false, quarantinedSeqs: new Set([22]) }),
      ),
    ).toBeNull();
  });

  it('drops quarantined claims from a list without disturbing the rest', () => {
    const out = classifyClaims(
      [claim({ seq: 1 }), claim({ seq: 2 }), claim({ seq: 3 })],
      confidenceInputs({ quarantinedSeqs: new Set([2]) }),
    );
    expect(out.map((c) => c.seq)).toEqual([1, 3]);
  });
});

describe('⚠️ THE GATE-OFF BRANCH (FR-021, SC-005) — disabling a safety mechanism must make the brief MORE cautious', () => {
  // This is the exact trap: with the gate off, feature 034's `projectClaims`
  // puts EVERY claim in `admittedSeqs`. A pass-through implementation would read
  // that and mark everything established.
  const admittedEverything = confidenceInputs({
    gateEnabled: false,
    admittedSeqs: new Set([30, 31, 32]),
    verifiedSeqs: new Set([31]),
  });

  it('classifies NOTHING as established, even though admittedSeqs contains every claim', () => {
    const out = classifyClaims(
      [
        claim({ seq: 30, claimClass: 'causal' }),
        claim({ seq: 31, claimClass: 'observation' }),
        claim({ seq: 32, claimClass: 'correlation' }),
      ],
      admittedEverything,
    );
    expect(out).toHaveLength(3);
    expect(out.every((c) => c.confidence === 'working-theory')).toBe(true);
  });

  it('uses basis `gate-disabled` and NEVER `admitted-claim` (invariant 4)', () => {
    const out = classifyClaims(
      [claim({ seq: 30 }), claim({ seq: 31 }), claim({ seq: 32 })],
      admittedEverything,
    );
    expect(out.map((c) => c.basis)).toEqual(['gate-disabled', 'gate-disabled', 'gate-disabled']);
    expect(out.some((c) => c.basis === 'admitted-claim')).toBe(false);
    expect(out.some((c) => c.basis === 'verified-observation')).toBe(false);
  });

  it('tells the manager what would establish it — that the gate is off', () => {
    const out = classifyClaim(claim({ seq: 30 }), admittedEverything);
    expect(out!.whatWouldEstablishIt).toBe(GATE_DISABLED_EXPLANATION);
  });

  it('confidenceNote states that the gate is off (SC-005)', () => {
    expect(confidenceNote(false)).toContain('has not enabled corroboration');
    expect(confidenceNote(false)).toContain('nothing claim-shaped is presented as established');
    expect(confidenceNote(true)).toContain('has corroboration enabled');
  });

  it('confidenceNote always explains the recorded-fact carve-out (FR-022)', () => {
    for (const enabled of [true, false]) {
      expect(confidenceNote(enabled)).toContain('a record is not an assertion');
      expect(confidenceNote(enabled)).toContain('severity as declared');
    }
  });
});

describe('determinism', () => {
  it('produces identical output for identical input', () => {
    const claims = [claim({ seq: 3 }), claim({ seq: 1 }), claim({ seq: 2 })];
    const inputs = confidenceInputs({ admittedSeqs: new Set([1]) });
    expect(JSON.stringify(classifyClaims(claims, inputs))).toBe(
      JSON.stringify(classifyClaims(claims, inputs)),
    );
  });

  it('orders by seq regardless of input order, so serialization is stable', () => {
    const out = classifyClaims(
      [claim({ seq: 3 }), claim({ seq: 1 }), claim({ seq: 2 })],
      confidenceInputs(),
    );
    expect(out.map((c) => c.seq)).toEqual([1, 2, 3]);
  });
});
