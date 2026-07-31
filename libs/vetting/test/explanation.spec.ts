// explanation.spec.ts — feature 034 T026 (US3). The rule this suite enforces is
// simple and absolute: NOTHING steers the room without being interrogable, and NO
// rejection is silent.
//   SC-003 — every admitted claim answers "why is this here?" with at least one
//            reasoned contribution backed by a NAMED corroborator or a recorded
//            PLATFORM verification.
//   SC-004 — every non-admitted claim tells its author what would get it in.
//   FR-026 — no element of an outcome is an unexplained aggregate.
//   SC-012 — every named participant is a displayName/kind, never a raw id.
import { decideAdmission, KIND_POLICIES, projectClaims, positionEvent, stagedEvent, verifiedEvent, type ActorRef, type Claim, type ClaimClass, type Corroboration, type VettingEvent } from '../src';

const dana: ActorRef = { humanActorId: 'u-dana-6f2a-uuid', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi-91bc-uuid', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam-3d4e', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'agent-inst-77aa', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'agent-inst-88bb', displayName: 'Claude Code', kind: 'agent' };

const RAW_IDS = ['u-dana-6f2a-uuid', 'u-ravi-91bc-uuid', 'guest:sam-3d4e', 'agent-inst-77aa', 'agent-inst-88bb'];
const NOW = '2026-07-31T14:10:00.000Z';
const POLICY = KIND_POLICIES.incident;

function claim(cls: ClaimClass, author: ActorRef, over: Partial<Claim> = {}): Claim {
  return { seq: 91, class: cls, author, statement: 's', provenance: [], state: 'staged', contradicts: [], history: [], at: '2026-07-31T14:05:00.000Z', ...over };
}
function corr(actor: ActorRef, position: 'corroborate' | 'contest' = 'corroborate'): Corroboration {
  return { claimSeq: 91, position, actor, at: '2026-07-31T14:06:00.000Z' };
}
const verified = { claimSeq: 91, outcome: 'succeeded' as const, descriptorRef: 'deploy-timeline@eu-west-1', detail: 're-resolved 42 points', at: '2026-07-31T14:06:30.000Z' };

/** Every distinct admitting shape the gate can produce. */
const ADMITTED: Array<[string, ReturnType<typeof decideAdmission>]> = [
  ['bar-met via two members', decideAdmission(claim('causal', bot), { positions: [corr(dana), corr(ravi)], verifications: [], admittedClaims: [] }, POLICY, NOW)],
  ['bar-met via a member + platform verification', decideAdmission(claim('causal', bot), { positions: [corr(dana)], verifications: [verified], admittedClaims: [] }, POLICY, NOW)],
  ['bar-met via a guest corroborator', decideAdmission(claim('correlation', dana), { positions: [corr(sam)], verifications: [], admittedClaims: [] }, POLICY, NOW)],
  ['auto-verified observation', decideAdmission(claim('observation', bot), { positions: [], verifications: [verified], admittedClaims: [] }, POLICY, NOW)],
];

const NOT_ADMITTED: Array<[string, ReturnType<typeof decideAdmission>]> = [
  ['no evidence at all', decideAdmission(claim('causal', dana), { positions: [], verifications: [], admittedClaims: [] }, POLICY, NOW)],
  ['agent-only chain', decideAdmission(claim('causal', bot), { positions: [corr(bot2)], verifications: [], admittedClaims: [] }, POLICY, NOW)],
  ['contested into the negative', decideAdmission(claim('correlation', dana), { positions: [corr(ravi, 'contest')], verifications: [], admittedClaims: [] }, POLICY, NOW)],
  [
    'contradicting an admitted claim',
    decideAdmission(claim('correlation', dana, { contradicts: [50] }), { positions: [corr(sam)], verifications: [], admittedClaims: [claim('correlation', ravi, { seq: 50 })] }, POLICY, NOW),
  ],
];

describe('SC-003 — every admitted claim answers "why is this here?"', () => {
  it.each(ADMITTED)('%s is admitted', (_l, out) => {
    expect(out.admit).toBe(true);
  });

  it.each(ADMITTED)('%s carries at least one contribution with a non-empty reason', (_l, out) => {
    const reasoned = out.contributions.filter((c) => c.why && c.why.trim().length > 0);
    expect(reasoned.length).toBeGreaterThan(0);
  });

  it.each(ADMITTED)('%s traces to a NAMED corroborator or a recorded platform verification', (_l, out) => {
    const named = out.contributions.some((c) => c.signal === 'corroboration' && c.weight > 0 && !!c.actor?.displayName);
    const platform = out.contributions.some((c) => c.signal === 'reproducibility' && c.weight > 0);
    expect(named || platform).toBe(true);
  });

  it.each(ADMITTED)('%s reports the effective bar it had to clear, and its lattice rung', (_l, out) => {
    expect(out.requiredBar).toBeDefined();
    expect(typeof out.requiredBar.corroborators).toBe('number');
    expect(['unsupported', 'asserted', 'corroborated', 'reproduced']).toContain(out.level);
    expect(out.trigger).toBeDefined();
  });
});

describe('SC-004 — every non-admitted claim tells its author what would get it in', () => {
  it.each(NOT_ADMITTED)('%s yields an ACTIONABLE shortfall', (_l, out) => {
    expect(out.admit).toBe(false);
    expect(out.shortfall).toBeDefined();
    expect(out.shortfall!.text).toMatch(/[a-z]{6,}/i);
    expect(out.shortfall!.text.endsWith('.')).toBe(true);
  });

  it.each(NOT_ADMITTED)('%s yields a MACHINE-CHECKABLE `missing` so the UI renders affordances, not parsed prose', (_l, out) => {
    const missing = out.shortfall!.missing;
    expect(Object.keys(missing).length).toBeGreaterThan(0);
    for (const [k, v] of Object.entries(missing)) {
      expect(['corroborators', 'memberCorroborator', 'humanInChain', 'verification', 'contradiction']).toContain(k);
      expect(v).not.toBeUndefined();
    }
  });

  it('a contest is named in the shortfall so the author knows WHO to talk to', () => {
    const out = decideAdmission(claim('causal', dana), { positions: [corr(ravi, 'contest')], verifications: [], admittedClaims: [] }, POLICY, NOW);
    expect(out.shortfall!.text).toContain('Ravi IC');
  });
});

describe('FR-026 — no element of an outcome is an unexplained aggregate', () => {
  const ALL = [...ADMITTED, ...NOT_ADMITTED];

  it.each(ALL)('%s: every contribution names a signal, a weight and a reason', (_l, out) => {
    for (const c of out.contributions) {
      expect(['corroboration', 'provenance-class', 'reproducibility', 'contradiction', 'human-override', 'grandfathered']).toContain(c.signal);
      expect(typeof c.weight).toBe('number');
      expect(c.why.trim().length).toBeGreaterThan(0);
    }
  });

  it.each(ALL)('%s: the outcome exposes no opaque numeric score', (_l, out) => {
    for (const key of Object.keys(out)) {
      expect(['admit', 'level', 'contributions', 'shortfall', 'requiredBar', 'trigger']).toContain(key);
    }
  });

  it('every positive/negative signal that affected the decision is represented', () => {
    const out = decideAdmission(
      claim('causal', dana, { contradicts: [50] }),
      { positions: [corr(ravi), corr(bot, 'contest')], verifications: [verified], admittedClaims: [claim('causal', sam, { seq: 50 })] },
      POLICY,
      NOW,
    );
    const signals = new Set(out.contributions.map((c) => c.signal));
    expect(signals.has('corroboration')).toBe(true); // the corroboration AND the contest
    expect(signals.has('reproducibility')).toBe(true);
    expect(signals.has('contradiction')).toBe(true);
    expect(signals.has('provenance-class')).toBe(true);
    expect(out.contributions.some((c) => c.weight > 0)).toBe(true);
    expect(out.contributions.some((c) => c.weight < 0)).toBe(true);
  });
});

describe('SC-012 — a raw id never reaches an explanation', () => {
  it.each([...ADMITTED, ...NOT_ADMITTED])('%s leaks no identifier', (_l, out) => {
    const s = JSON.stringify({ contributions: out.contributions.map((c) => c.why), shortfall: out.shortfall });
    for (const id of RAW_IDS) expect(s).not.toContain(id);
  });

  it('holds through the full projection too', () => {
    let seq = 0;
    const wrap = (b: { type: string; payload: Record<string, unknown> }): VettingEvent => ({ seq: seq++, type: b.type, payload: b.payload });
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: bot }, '2026-07-31T14:05:00.000Z')),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana }, '2026-07-31T14:06:00.000Z')),
      wrap(verifiedEvent({ claimSeq: 0, outcome: 'succeeded', descriptorRef: 'd1', detail: 'ok' }, '2026-07-31T14:06:30.000Z')),
    ];
    const p = projectClaims(tl, { now: NOW });
    const explanations = JSON.stringify(p.claims.map((c) => ({ why: c.outcome?.contributions.map((x) => x.why), shortfall: c.outcome?.shortfall })));
    for (const id of RAW_IDS) expect(explanations).not.toContain(id);
    expect(explanations).toContain('Dana Ops');
  });
});
