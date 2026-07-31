// kinds.spec.ts — feature 034 T010. Invariant 12 (the product floor cannot be
// crossed — asserted by handing a floor-VIOLATING policy straight to
// `decideAdmission` and observing floor behavior anyway), invariant 13
// (`tightenOnly` ignores loosening fields), and FR-027/SC-010 (adding an
// engagement kind is a table entry and nothing else).
import {
  CLAIM_CLASSES,
  clampToFloor,
  decideAdmission,
  floorViolations,
  KIND_POLICIES,
  policyForKind,
  PRODUCT_FLOOR,
  tightenOnly,
  type ActorRef,
  type AdmissionPolicy,
  type Claim,
  type ClaimClass,
  type Corroboration,
  type EngagementKind,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };
const bot3: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent' };

const NOW = '2026-07-31T14:10:00.000Z';

function claim(cls: ClaimClass, author: ActorRef): Claim {
  return { seq: 91, class: cls, author, statement: 's', provenance: [], state: 'staged', contradicts: [], history: [], at: '2026-07-31T14:05:00.000Z' };
}
function corr(actor: ActorRef): Corroboration {
  return { claimSeq: 91, position: 'corroborate', actor, at: '2026-07-31T14:06:00.000Z' };
}

/** A policy that tries to switch the whole safety property off. */
const HOSTILE: AdmissionPolicy = {
  kind: 'incident',
  bars: {
    observation: { corroborators: 0, requireHumanInChain: false, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
    correlation: { corroborators: 0, requireHumanInChain: false, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
    causal: { corroborators: 0, requireHumanInChain: false, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
    directive: { corroborators: 0, requireHumanInChain: false, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
  },
  freshnessMs: null,
  demoteOnStale: false,
  autoAdmitVerifiedObservations: true,
};

describe('INVARIANT 12 — clampToFloor neutralizes every hostile policy field', () => {
  it('forces requireHumanInChain on for EVERY class', () => {
    const clamped = clampToFloor(HOSTILE);
    for (const cls of CLAIM_CLASSES) expect(clamped.bars[cls].requireHumanInChain).toBe(true);
  });

  it('forces requireMemberCorroborator on for causal and directive', () => {
    const clamped = clampToFloor(HOSTILE);
    expect(clamped.bars.causal.requireMemberCorroborator).toBe(true);
    expect(clamped.bars.directive.requireMemberCorroborator).toBe(true);
  });

  it('raises zeroed causal/directive corroborator counts to at least 1', () => {
    const clamped = clampToFloor(HOSTILE);
    expect(clamped.bars.causal.corroborators).toBeGreaterThanOrEqual(1);
    expect(clamped.bars.directive.corroborators).toBeGreaterThanOrEqual(1);
  });

  it('never LOWERS a policy that is already stricter than the floor', () => {
    const strict = clampToFloor({ ...KIND_POLICIES.incident, bars: { ...KIND_POLICIES.incident.bars, causal: { corroborators: 7, requireHumanInChain: true, requireMemberCorroborator: true, verificationSubstitutesOneCorroborator: false } } });
    expect(strict.bars.causal.corroborators).toBe(7);
    expect(strict.bars.causal.verificationSubstitutesOneCorroborator).toBe(false);
  });

  it('is total — a partial/garbage policy is repaired, never thrown on', () => {
    expect(() => clampToFloor(undefined)).not.toThrow();
    expect(() => clampToFloor({ kind: 'incident' } as unknown as AdmissionPolicy)).not.toThrow();
    const repaired = clampToFloor({ kind: 'incident', bars: {} } as unknown as AdmissionPolicy);
    expect(repaired.bars.causal.requireHumanInChain).toBe(true);
  });
});

describe('INVARIANT 12 (defense in depth, FR-029) — the floor holds when the hostile policy is passed DIRECTLY to decideAdmission', () => {
  it('agent-only admission is still refused above `observation`', () => {
    for (const cls of ['correlation', 'causal', 'directive'] as ClaimClass[]) {
      const out = decideAdmission(claim(cls, bot), { positions: [corr(bot2), corr(bot3)], verifications: [], admittedClaims: [] }, HOSTILE, NOW);
      expect(out.admit).toBe(false);
    }
  });

  it('a zeroed corroborator count does not let a bare causal claim in', () => {
    const out = decideAdmission(claim('causal', dana), { positions: [], verifications: [], admittedClaims: [] }, HOSTILE, NOW);
    expect(out.admit).toBe(false);
    expect(out.requiredBar.corroborators).toBeGreaterThanOrEqual(1);
  });

  it('a disabled member requirement is still enforced for causal/directive', () => {
    const guest2: ActorRef = { humanActorId: 'guest:kim', agentInstanceId: '', displayName: 'Guest Kim', kind: 'guest' };
    const out = decideAdmission(claim('directive', dana), { positions: [corr(sam), corr(guest2)], verifications: [], admittedClaims: [] }, HOSTILE, NOW);
    expect(out.admit).toBe(false);
    expect(out.shortfall?.missing.memberCorroborator).toBe(true);
  });

  it('the STAGING BOUNDARY itself is not expressible as a policy field — there is no way to switch it off', () => {
    const fields = Object.keys(KIND_POLICIES.incident);
    expect(fields).toEqual(['kind', 'bars', 'freshnessMs', 'demoteOnStale', 'autoAdmitVerifiedObservations']);
    // …and nothing in `bars` is a boolean that bypasses staging either.
    expect(Object.keys(KIND_POLICIES.incident.bars.causal).sort()).toEqual(
      ['corroborators', 'requireHumanInChain', 'requireMemberCorroborator', 'verificationSubstitutesOneCorroborator'].sort(),
    );
  });

  it('auto-admission is confined to `observation` even when the policy enables it globally', () => {
    const v = { claimSeq: 91, outcome: 'succeeded' as const, descriptorRef: 'd', detail: '', at: '2026-07-31T14:06:00.000Z' };
    expect(decideAdmission(claim('observation', bot), { positions: [], verifications: [v], admittedClaims: [] }, HOSTILE, NOW).admit).toBe(true);
    for (const cls of ['correlation', 'causal', 'directive'] as ClaimClass[]) {
      expect(decideAdmission(claim(cls, bot), { positions: [], verifications: [v], admittedClaims: [] }, HOSTILE, NOW).admit).toBe(false);
    }
    expect(PRODUCT_FLOOR.autoAdmitOnlyClass).toBe('observation');
  });
});

describe('floorViolations — the human-facing half of the same rule (SC-011)', () => {
  it('names each violated rule', () => {
    const v = floorViolations(HOSTILE);
    expect(v.length).toBeGreaterThanOrEqual(4);
    expect(v.join('\n')).toContain('requireHumanInChain');
    expect(v.join('\n')).toContain('requireMemberCorroborator');
  });
  it('a compliant policy has no violations', () => {
    expect(floorViolations(KIND_POLICIES.incident)).toEqual([]);
    expect(floorViolations(undefined)).toEqual([]);
  });
});

describe('INVARIANT 13 — tightenOnly ignores loosening fields', () => {
  const base = KIND_POLICIES.incident;

  it('raises a corroborator count but never lowers one', () => {
    expect(tightenOnly(base, { bars: { causal: { corroborators: 3 } } as never }).bars.causal.corroborators).toBe(3);
    expect(tightenOnly(base, { bars: { causal: { corroborators: 1 } } as never }).bars.causal.corroborators).toBe(base.bars.causal.corroborators);
  });

  it('turns a requirement ON but never OFF', () => {
    expect(tightenOnly(base, { bars: { correlation: { requireMemberCorroborator: true } } as never }).bars.correlation.requireMemberCorroborator).toBe(true);
    expect(tightenOnly(base, { bars: { causal: { requireHumanInChain: false, requireMemberCorroborator: false } } as never }).bars.causal).toMatchObject({
      requireHumanInChain: true,
      requireMemberCorroborator: true,
    });
  });

  it('removes the verification substitution (stricter) but cannot re-add it', () => {
    const stricter = tightenOnly(base, { bars: { causal: { verificationSubstitutesOneCorroborator: false } } as never });
    expect(stricter.bars.causal.verificationSubstitutesOneCorroborator).toBe(false);
    expect(tightenOnly(stricter, { bars: { causal: { verificationSubstitutesOneCorroborator: true } } as never }).bars.causal.verificationSubstitutesOneCorroborator).toBe(false);
  });

  it('shortens the freshness window but never lengthens it, and never removes decay', () => {
    expect(tightenOnly(base, { freshnessMs: 60_000 }).freshnessMs).toBe(60_000);
    expect(tightenOnly(base, { freshnessMs: 999_999_999 }).freshnessMs).toBe(base.freshnessMs);
    expect(tightenOnly(base, { freshnessMs: null }).freshnessMs).toBe(base.freshnessMs);
  });

  it('can enable demote-on-stale and disable auto-admit, but not the reverse', () => {
    expect(tightenOnly(base, { demoteOnStale: true }).demoteOnStale).toBe(true);
    expect(tightenOnly({ ...base, demoteOnStale: true }, { demoteOnStale: false }).demoteOnStale).toBe(true);
    expect(tightenOnly(base, { autoAdmitVerifiedObservations: false }).autoAdmitVerifiedObservations).toBe(false);
    expect(tightenOnly({ ...base, autoAdmitVerifiedObservations: false }, { autoAdmitVerifiedObservations: true }).autoAdmitVerifiedObservations).toBe(false);
  });

  it('a purely loosening override is a no-op', () => {
    expect(tightenOnly(base, { bars: { causal: { corroborators: 0, requireHumanInChain: false } } as never, freshnessMs: null, autoAdmitVerifiedObservations: true })).toEqual(clampToFloor(base));
  });

  it('is total — no override, or garbage, is safe', () => {
    expect(tightenOnly(base, undefined)).toEqual(clampToFloor(base));
    expect(() => tightenOnly(base, { bars: null } as never)).not.toThrow();
  });
});

describe('FR-027 / SC-010 — adding an engagement kind is a TABLE ENTRY and nothing else', () => {
  const kinds: EngagementKind[] = ['incident', 'feature', 'security', 'network-op', 'change'];

  it.each(kinds)('%s resolves to a complete, floor-compliant policy with no code path of its own', (kind) => {
    const p = policyForKind(kind);
    expect(p.kind).toBe(kind);
    expect(floorViolations(p)).toEqual([]);
    for (const cls of CLAIM_CLASSES) expect(typeof p.bars[cls].corroborators).toBe('number');
  });

  it('the SAME claim + evidence yields a DIFFERENT, correctly-explained outcome under a different kind (US4 independent test)', () => {
    const evidence = { positions: [corr(sam)], verifications: [], admittedClaims: [] }; // one guest corroboration
    const asIncident = decideAdmission(claim('correlation', dana), evidence, policyForKind('incident'), NOW);
    const asFeature = decideAdmission(claim('correlation', dana), evidence, policyForKind('feature'), NOW);
    expect(asIncident.admit).toBe(true); // speed-biased
    expect(asFeature.admit).toBe(false); // deliberation-biased
    expect(asFeature.shortfall?.missing.memberCorroborator).toBe(true);
  });

  it('an unknown kind falls back to `incident` rather than throwing', () => {
    expect(policyForKind('does-not-exist' as EngagementKind).kind).toBe('incident');
  });

  it('incident is speed-biased with a short window; feature deliberates with no decay', () => {
    expect(KIND_POLICIES.incident.freshnessMs).toBeGreaterThan(0);
    expect(KIND_POLICIES.feature.freshnessMs).toBeNull();
    expect(KIND_POLICIES.feature.autoAdmitVerifiedObservations).toBe(false);
  });
});
