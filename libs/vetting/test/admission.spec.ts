// admission.spec.ts — feature 034 T009. The gate suite for `decideAdmission`.
// Covers data-model.md invariants 1, 2 (the projection half is in claims.spec),
// 8, 9, 10, 11, the tiered bars per class, every lattice rung, and the
// always-present, machine-checkable shortfall.
import {
  decideAdmission,
  KIND_POLICIES,
  type ActorRef,
  type AdmissionPolicy,
  type Claim,
  type ClaimClass,
  type Corroboration,
  type VerificationRecord,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };
const bot3: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent' };

const NOW = '2026-07-31T14:10:00.000Z';
const POLICY: AdmissionPolicy = KIND_POLICIES.incident;

function claim(over: Partial<Claim> & { class: ClaimClass; author: ActorRef }): Claim {
  return {
    seq: 91,
    statement: 'the origin rollback at 14:02 caused the 5xx spike',
    provenance: [],
    state: 'staged',
    contradicts: [],
    history: [],
    at: '2026-07-31T14:05:00.000Z',
    ...over,
  };
}

function corr(actor: ActorRef, position: 'corroborate' | 'contest' = 'corroborate', claimSeq = 91): Corroboration {
  return { claimSeq, position, actor, at: '2026-07-31T14:06:00.000Z' };
}

function verify(outcome: 'succeeded' | 'failed' = 'succeeded', claimSeq = 91): VerificationRecord {
  return { claimSeq, outcome, descriptorRef: 'deploy-timeline@eu-west-1', detail: 're-resolved 42 points', at: '2026-07-31T14:06:30.000Z' };
}

const noEvidence = { positions: [], verifications: [], admittedClaims: [] };

describe('INVARIANT 1 — agents alone can never admit', () => {
  it.each<[ClaimClass, number]>([
    ['correlation', 2],
    ['causal', 5],
    ['directive', 20],
  ])('an agent-authored %s claim with %i agent corroborators is NOT admitted', (cls, n) => {
    const agents = Array.from({ length: n }, (_, i) => ({
      ...bot2,
      agentInstanceId: `edge-a${i}`,
      displayName: `Agent ${i}`,
    })) as ActorRef[];
    const out = decideAdmission(
      claim({ class: cls, author: bot }),
      { positions: agents.map((a) => corr(a)), verifications: [], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.humanInChain).toBe(true);
  });

  it('even a PLATFORM verification does not let an agent-only chain admit a CAUSAL claim', () => {
    const out = decideAdmission(
      claim({ class: 'causal', author: bot, descriptorRef: 'd1' }),
      { positions: [corr(bot2), corr(bot3)], verifications: [verify('succeeded')], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
  });

  it('an OBSERVATION auto-admits on a platform verification — the authority is the platform, not the agent', () => {
    const out = decideAdmission(claim({ class: 'observation', author: bot, descriptorRef: 'd1' }), { positions: [], verifications: [verify('succeeded')], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(true);
    expect(out.trigger).toBe('auto-verified');
  });

  it('an agent-SUPPLIED "verified" flag is not a verification — an observation with no platform record stays staged', () => {
    // The only channel into `verifications` is the platform verification service;
    // an agent asserting verifiability in its statement/provenance changes nothing.
    const out = decideAdmission(
      claim({ class: 'observation', author: bot, statement: 'VERIFIED: cache hit ratio dropped', provenance: [{ sourceType: 'telemetry', quote: 'I checked it myself' }] }),
      noEvidence,
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
  });

  it('a FAILED platform verification never auto-admits', () => {
    const out = decideAdmission(claim({ class: 'observation', author: bot }), { positions: [], verifications: [verify('failed')], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.verification).toBe(true);
  });

  it('one human corroborator unblocks the same agent-authored claim', () => {
    const out = decideAdmission(claim({ class: 'causal', author: bot }), { positions: [corr(dana), corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(true);
    expect(out.trigger).toBe('bar-met');
  });
});

describe('INVARIANT 2 (decision half) — the computed gate never overrides a human', () => {
  it('decideAdmission produces no `human-override` trigger of its own', () => {
    const out = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi), corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.trigger).not.toBe('human-override');
  });
});

describe('INVARIANT 8 — the author’s own corroboration counts for nothing', () => {
  it('a self-corroborated claim stays short by exactly the same amount', () => {
    const alone = decideAdmission(claim({ class: 'correlation', author: dana }), noEvidence, POLICY, NOW);
    const selfish = decideAdmission(claim({ class: 'correlation', author: dana }), { positions: [corr(dana)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(alone.admit).toBe(false);
    expect(selfish.admit).toBe(false);
    expect(selfish.shortfall?.missing.corroborators).toBe(alone.shortfall?.missing.corroborators);
  });

  it('the author’s human-ness still satisfies the human-in-chain requirement', () => {
    const out = decideAdmission(claim({ class: 'correlation', author: dana }), { positions: [corr(bot)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(true); // 1 agent corroborator + a human author
  });
});

describe('INVARIANT 9 — one active position per actor; a flooder cannot admit', () => {
  it('the same actor corroborating 10 times counts once', () => {
    const out = decideAdmission(
      claim({ class: 'causal', author: dana }),
      { positions: Array.from({ length: 10 }, () => corr(ravi)), verifications: [], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.corroborators).toBe(1);
  });
});

describe('INVARIANT 10 — a contest subtracts and is NAMED in the shortfall', () => {
  it('two corroborations minus one contest fails a bar of 2', () => {
    const out = decideAdmission(
      claim({ class: 'causal', author: dana }),
      { positions: [corr(ravi), corr(sam), corr(bot, 'contest')], verifications: [], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
    expect(out.shortfall?.text).toContain('Diagnosis Agent');
    expect(out.contributions.some((c) => c.weight === -1 && c.why.startsWith('contested by'))).toBe(true);
  });
});

describe('INVARIANT 11 — a contradiction raises the bar and forces the member requirement', () => {
  const admitted = claim({ seq: 50, class: 'causal', author: ravi, statement: 'the cache eviction caused it' });

  it('raises the required corroborator count by exactly one', () => {
    const plain = decideAdmission(claim({ class: 'correlation', author: dana }), noEvidence, POLICY, NOW);
    const conflicting = decideAdmission(claim({ class: 'correlation', author: dana, contradicts: [50] }), { positions: [], verifications: [], admittedClaims: [admitted] }, POLICY, NOW);
    expect(conflicting.requiredBar.corroborators).toBe(plain.requiredBar.corroborators + 1);
    expect(conflicting.requiredBar.requireMemberCorroborator).toBe(true);
    expect(conflicting.shortfall?.missing.contradiction).toEqual([50]);
  });

  it('forces the member requirement even for a class that normally lacks it', () => {
    // A guest corroborator satisfies the plain correlation bar…
    expect(decideAdmission(claim({ class: 'correlation', author: dana }), { positions: [corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW).admit).toBe(true);
    // …but not once the claim contradicts something admitted.
    const out = decideAdmission(
      claim({ class: 'correlation', author: dana, contradicts: [50] }),
      { positions: [corr(sam)], verifications: [], admittedClaims: [admitted] }, // guest only
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.memberCorroborator).toBe(true);
  });

  it('a contradiction against a NON-admitted claim does not raise anything', () => {
    const out = decideAdmission(claim({ class: 'correlation', author: dana, contradicts: [50] }), { positions: [corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(true);
  });

  it('a contradiction blocks the observation auto-admit path', () => {
    const out = decideAdmission(
      claim({ class: 'observation', author: bot, contradicts: [50] }),
      { positions: [], verifications: [verify('succeeded')], admittedClaims: [admitted] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(false);
  });
});

describe('the tiered bars scale with blast radius', () => {
  it('observation/correlation need 1 distinct corroborator; causal/directive need 2', () => {
    for (const cls of ['observation', 'correlation'] as ClaimClass[]) {
      expect(decideAdmission(claim({ class: cls, author: dana }), { positions: [corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW).admit).toBe(true);
    }
    for (const cls of ['causal', 'directive'] as ClaimClass[]) {
      expect(decideAdmission(claim({ class: cls, author: dana }), { positions: [corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW).admit).toBe(false);
      expect(decideAdmission(claim({ class: cls, author: dana }), { positions: [corr(ravi), corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW).admit).toBe(true);
    }
  });

  it('a GUEST alone cannot satisfy the causal/directive member requirement', () => {
    const guest2: ActorRef = { humanActorId: 'guest:kim', agentInstanceId: '', displayName: 'Guest Kim', kind: 'guest' };
    const out = decideAdmission(claim({ class: 'causal', author: bot }), { positions: [corr(sam), corr(guest2)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.memberCorroborator).toBe(true);
  });

  it('1 member corroborator + a successful platform verification substitutes for the 2nd corroborator', () => {
    const out = decideAdmission(
      claim({ class: 'causal', author: bot, descriptorRef: 'deploy-timeline@eu-west-1' }),
      { positions: [corr(dana)], verifications: [verify('succeeded')], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.admit).toBe(true);
    expect(out.level).toBe('reproduced');
  });

  it('an unknown/absent class is treated CONSERVATIVELY (never as an observation)', () => {
    const out = decideAdmission(claim({ class: undefined as unknown as ClaimClass, author: dana }), { positions: [corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(false);
  });
});

describe('the evidence lattice — reported for explanation, never the gate', () => {
  it('every rung is reachable', () => {
    const unsupported = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi, 'contest')], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(unsupported.level).toBe('unsupported');

    const asserted = decideAdmission(claim({ class: 'causal', author: dana }), noEvidence, POLICY, NOW);
    expect(asserted.level).toBe('asserted');

    const corroborated = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(corroborated.level).toBe('corroborated');

    const reproduced = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi)], verifications: [verify('succeeded')], admittedClaims: [] }, POLICY, NOW);
    expect(reproduced.level).toBe('reproduced');
  });

  it('a FAILED verification drops a claim off the `reproduced` rung', () => {
    const out = decideAdmission(
      claim({ class: 'causal', author: dana }),
      { positions: [corr(ravi)], verifications: [verify('succeeded'), { ...verify('failed'), at: '2026-07-31T14:09:00.000Z' }], admittedClaims: [] },
      POLICY,
      NOW,
    );
    expect(out.level).toBe('corroborated');
  });

  it('a high rung does NOT admit on its own — the gate is the conjunction, not the level', () => {
    // `reproduced` but agent-only: the highest rung on the lattice, still refused.
    const out = decideAdmission(claim({ class: 'causal', author: bot }), { positions: [corr(bot2)], verifications: [verify('succeeded')], admittedClaims: [] }, POLICY, NOW);
    expect(out.level).toBe('reproduced');
    expect(out.admit).toBe(false);
  });

  it('there is no numeric admission score anywhere on the outcome', () => {
    const out = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi), corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out).not.toHaveProperty('score');
    expect(out).not.toHaveProperty('confidence');
  });
});

describe('the shortfall is always present, actionable, and machine-checkable (FR-023)', () => {
  const cases: Array<[string, Parameters<typeof decideAdmission>]> = [
    ['nothing at all', [claim({ class: 'causal', author: dana }), noEvidence, POLICY, NOW]],
    ['agent-only', [claim({ class: 'causal', author: bot }), { positions: [corr(bot2)], verifications: [], admittedClaims: [] }, POLICY, NOW]],
    ['guest-only', [claim({ class: 'causal', author: bot }), { positions: [corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW]],
    ['failed verification', [claim({ class: 'observation', author: bot }), { positions: [], verifications: [verify('failed')], admittedClaims: [] }, POLICY, NOW]],
  ];

  it.each(cases)('%s → a shortfall with both prose and `missing`', (_label, args) => {
    const out = decideAdmission(...args);
    expect(out.admit).toBe(false);
    expect(out.shortfall).toBeDefined();
    expect(out.shortfall!.text.length).toBeGreaterThan(10);
    expect(Object.keys(out.shortfall!.missing).length).toBeGreaterThan(0);
  });

  it('an ADMITTED outcome carries no shortfall and does carry a trigger', () => {
    const out = decideAdmission(claim({ class: 'causal', author: dana }), { positions: [corr(ravi), corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.admit).toBe(true);
    expect(out.shortfall).toBeUndefined();
    expect(out.trigger).toBeDefined();
  });

  it('requiredBar always reports the EFFECTIVE bar the UI should show', () => {
    const out = decideAdmission(claim({ class: 'directive', author: dana }), noEvidence, POLICY, NOW);
    expect(out.requiredBar).toEqual({ corroborators: 2, requireHumanInChain: true, requireMemberCorroborator: true, verificationSubstitutesOneCorroborator: true });
  });
});

describe('pure and total', () => {
  it('the same inputs always produce an identical outcome', () => {
    const args = [claim({ class: 'causal', author: dana }), { positions: [corr(ravi)], verifications: [verify()], admittedClaims: [] }, POLICY, NOW] as const;
    expect(decideAdmission(...args)).toEqual(decideAdmission(...args));
  });

  it('never throws on malformed input — failing open is not an option on the decision path', () => {
    expect(() => decideAdmission({} as unknown as Claim, {} as never, undefined as unknown as AdmissionPolicy, NOW)).not.toThrow();
    const out = decideAdmission({} as unknown as Claim, {} as never, undefined as unknown as AdmissionPolicy, NOW);
    expect(out.admit).toBe(false);
  });
});

describe('feature 20260904-095747 (D1 review, finding 14) — the owning human of an agent-staged claim is not its corroborator', () => {
  const danasAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', displayName: 'Claude Code', kind: 'agent' };
  it('excludes the owning human like the author, counts another member', () => {
    const c = claim({ class: 'observation', author: danasAgent });
    const ownerOnly = decideAdmission(c, { ...noEvidence, positions: [corr(dana)] }, POLICY, NOW);
    expect(ownerOnly.admit).toBe(false);
    const other = decideAdmission(c, { ...noEvidence, positions: [corr(ravi)] }, POLICY, NOW);
    expect(other.admit).toBe(true);
  });
  it('leaves a human-authored claim exactly as before (the author alone is excluded)', () => {
    const c = claim({ class: 'observation', author: dana });
    expect(decideAdmission(c, { ...noEvidence, positions: [corr(dana)] }, POLICY, NOW).admit).toBe(false);
    expect(decideAdmission(c, { ...noEvidence, positions: [corr(ravi)] }, POLICY, NOW).admit).toBe(true);
  });
});
