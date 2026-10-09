// claims.spec.ts — feature 034 T011. The projection gate: invariant 5 (pure,
// total, replayable, injected clock), invariant 7 (empty timeline), invariant 15
// (pass-through + grandfathering), invariant 16 (attribution, never a raw id),
// invariant 2's projection half (a human override wins in BOTH directions), and
// invariant 6 (an admitted DIRECTIVE changes no approval/execution state).
import {
  admittedEvent,
  autonomousModeDisabledEvent,
  autonomousModeEnabledEvent,
  demotedEvent,
  isAdmitted,
  KIND_POLICIES,
  policyTightenedEvent,
  positionEvent,
  projectClaims,
  stagedEvent,
  verifiedEvent,
  withdrawnEvent,
  type ActorRef,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): VettingEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 6, 31, 14, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

describe('INVARIANT 7 — the empty case', () => {
  it('an empty timeline projects an empty, open, gated state', () => {
    const p = projectClaims([]);
    expect(p.claims).toEqual([]);
    expect(p.admittedSeqs).toEqual([]);
    expect(p.stagedSeqsByAuthorKey).toEqual({});
    expect(p.staleSeqs).toEqual([]);
    expect(p.withdrawnCount).toBe(0);
    expect(p.engagementOpen).toBe(true);
  });
});

describe('INVARIANT 5 — pure, total, replayable, no wall clock', () => {
  const timeline = (): VettingEvent[] => {
    seq = 0;
    return [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(7))),
    ];
  };

  it('same events → identical projection', () => {
    expect(projectClaims(timeline(), { now: T(10) })).toEqual(projectClaims(timeline(), { now: T(10) }));
  });

  it('never throws on unknown or legacy events, and ignores them', () => {
    const tl = [
      ...timeline(),
      { seq: 90, type: 'path.confidence.voted', payload: { pathId: 'p1', confidence: 0.9 } },
      { seq: 91, type: 'totally.unknown.v7', payload: { nonsense: true } },
      { seq: 92, type: 'claim.corroborated', payload: {} }, // no claimSeq
      { seq: 93, type: 'claim.staged', payload: null as unknown as Record<string, unknown> },
    ];
    expect(() => projectClaims(tl, { now: T(10) })).not.toThrow();
    expect(projectClaims(tl, { now: T(10) }).admittedSeqs).toEqual([0]);
  });

  it('decay reads the INJECTED clock — with no `now`, nothing is ever stale', () => {
    const tl = timeline();
    expect(projectClaims(tl, { now: T(10) }).staleSeqs).toEqual([]);
    // 30-minute incident window; the newest evidence is at 14:07.
    expect(projectClaims(tl, { now: T(45) }).staleSeqs).toEqual([0]);
    expect(projectClaims(tl).staleSeqs).toEqual([]); // no clock ⇒ no decay
  });

  it('there is no mutable score anywhere on the projection', () => {
    const p = projectClaims(timeline(), { now: T(10) });
    expect(p.claims[0]).not.toHaveProperty('score');
    expect(p.claims[0].outcome).not.toHaveProperty('score');
  });
});

describe('INVARIANT 16 — every projected element renders a name, never a raw id', () => {
  it('author, corroborators and decisions all carry a displayName + kind', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    const c = p.claims[0];
    expect(c.author.displayName).toBe('Dana Ops');
    expect(c.author.kind).toBe('member');
    for (const contrib of c.outcome!.contributions) {
      if (contrib.actor) expect(contrib.actor.displayName).toBeTruthy();
      expect(contrib.why).not.toContain('u-dana');
    }
  });

  it('an event with no displayName still resolves to a role label, not an id', () => {
    const tl: VettingEvent[] = [{ seq: 0, type: 'claim.staged', actorType: 'system', actorId: 'diagnosis-agent', payload: { claimClass: 'causal', statement: 's', at: T(5) } }];
    expect(projectClaims(tl).claims[0].author.displayName).toBe('Diagnosis Agent');
  });
});

describe('the fold: stage → corroborate → verify → admit', () => {
  it('a causal claim from an agent stays STAGED on agent corroboration alone', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot2 }, T(6))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.claims[0].state).toBe('staged');
    expect(p.claims[0].outcome!.shortfall).toBeDefined();
    expect(p.stagedSeqsByAuthorKey['agent:diagnosis-agent']).toEqual([0]);
  });

  it('a platform verification plus one member corroboration admits it', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', descriptorRef: 'd1', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana }, T(6))),
      wrap(verifiedEvent({ claimSeq: 0, outcome: 'succeeded', descriptorRef: 'd1', detail: '42 points' }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([0]);
    expect(isAdmitted(p, 0)).toBe(true);
    expect(p.claims[0].outcome!.level).toBe('reproduced');
    expect(p.stagedSeqsByAuthorKey).toEqual({});
  });

  it('one active position per actor — a re-submission REPLACES', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 's', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'contest', reason: 'the spike predates it', actor: ravi }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.claims[0].outcome!.level).toBe('unsupported');
  });

  it('an explicit claim.admitted event is honored (service-appended, mirrors 029)', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: dana }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'bar-met' }, T(8))),
    ];
    expect(projectClaims(tl, { now: T(10) }).admittedSeqs).toEqual([0]);
  });

  it('contradicts can only reference an EARLIER claim, and raises that claim’s bar', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'cache eviction', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'origin rollback', contradicts: [0], actor: ravi }, T(7))),
      wrap(positionEvent({ claimSeq: 2, position: 'corroborate', actor: sam }, T(8))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.claims[1].state).toBe('staged');
    expect(p.claims[1].outcome!.shortfall!.missing.contradiction).toEqual([0]);
  });
});

describe('INVARIANT 2 (projection half) — a human override wins in BOTH directions', () => {
  it('admits below the bar', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'directive', statement: 'roll the deploy back', actor: bot }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: dana }, T(6))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.claims[0].outcome!.trigger).toBe('human-override');
    expect(p.claims[0].outcome!.contributions.some((c) => c.signal === 'human-override')).toBe(true);
  });

  it('demotes above the bar', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 's', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(demotedEvent({ claimSeq: 0, trigger: 'human-override', actor: ravi }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.claims[0].state).toBe('staged');
  });

  it('beats decay — a human-admitted claim is not demoted by staleness', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: bot }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: dana }, T(6))),
    ];
    const p = projectClaims(tl, { now: T(120) }, );
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.pendingDemotions).toEqual([]);
  });

  it('latest-decision-wins — override(demote) then override(admit)', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: bot }, T(5))),
      wrap(demotedEvent({ claimSeq: 0, trigger: 'human-override', actor: dana }, T(6))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: ravi }, T(7))),
    ];
    expect(projectClaims(tl, { now: T(10) }).admittedSeqs).toEqual([0]);
  });
});

describe('INVARIANT 15 — the gate ships OFF, and enabling it removes nothing', () => {
  const tl = (): VettingEvent[] => {
    seq = 0;
    return [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'agent-only claim', actor: bot }, T(5))),
      wrap(stagedEvent({ claimClass: 'directive', statement: 'another', actor: bot2 }, T(6))),
    ];
  };

  it('gate disabled → EVERY claim is admitted (pass-through)', () => {
    const p = projectClaims(tl(), { gateEnabled: false, now: T(10) });
    expect(p.admittedSeqs).toEqual([0, 1]);
    expect(p.stagedSeqsByAuthorKey).toEqual({});
    expect(p.gateEnabled).toBe(false);
  });

  it('gate enabled with no grandfather point → the same claims are correctly STAGED', () => {
    expect(projectClaims(tl(), { gateEnabled: true, now: T(10) }).admittedSeqs).toEqual([]);
  });

  it('enabling MID-ENGAGEMENT grandfathers everything that predates the switch', () => {
    const p = projectClaims(tl(), { gateEnabled: true, gateEnabledAt: T(30), now: T(31) });
    expect(p.admittedSeqs).toEqual([0, 1]);
    for (const c of p.claims) {
      expect(c.outcome!.trigger).toBe('grandfathered');
      expect(c.outcome!.contributions.some((x) => x.signal === 'grandfathered')).toBe(true);
    }
  });

  it('claims staged AFTER the switch are gated normally', () => {
    seq = 0;
    const events = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'before', actor: bot }, T(5))),
      wrap(stagedEvent({ claimClass: 'causal', statement: 'after', actor: bot }, T(40))),
    ];
    const p = projectClaims(events, { gateEnabled: true, gateEnabledAt: T(30), now: T(41) });
    expect(p.admittedSeqs).toEqual([0]);
    expect(p.claims[1].state).toBe('staged');
  });
});

describe('INVARIANT 6 — admission is NOT approval', () => {
  it('an admitted DIRECTIVE produces no approval, dry-run or execution state', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'directive', statement: 'roll back deploy d-991', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: sam }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([0]);

    // The projection's ENTIRE surface — nothing approval-shaped exists on it.
    // `mode`/`wouldExcludeSeqs` are #253's report-only additions.
    // `isAutonomousModeOn` is feature 20260920-132909 (US2/FR-011) — a plain
    // visibility fact about the room, not approval-shaped.
    expect(Object.keys(p).sort()).toEqual(
      [
        'admittedSeqs',
        'claims',
        'engagementOpen',
        'gateEnabled',
        'isAutonomousModeOn',
        'mode',
        'pendingDemotions',
        'policy',
        'stagedSeqsByAuthorKey',
        'staleSeqs',
        'withdrawnCount',
        'wouldExcludeSeqs',
      ].sort(),
    );
    const serialized = JSON.stringify(p);
    for (const forbidden of ['approv', 'dryRun', 'dry-run', 'execut', 'remediation.']) {
      expect(serialized.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });

  it('admitting a directive emits no remediation/approval event of any kind', () => {
    // `projectClaims` is a pure fold — it returns state, it cannot emit. The only
    // thing it can ask the service to append is a DEMOTION (invariant 14).
    const p = projectClaims(
      [wrap(stagedEvent({ claimClass: 'directive', statement: 'do the thing', actor: dana }, T(5))), wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: ravi }, T(6)))],
      { now: T(10) },
    );
    expect(p.pendingDemotions).toEqual([]);
  });
});

describe('withdrawal — content hidden, event never deleted (invariant 4)', () => {
  it('a withdrawn claim is neither admitted nor staged, and its content is withheld', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'I was wrong about this', actor: dana }, T(5))),
      wrap(withdrawnEvent({ claimSeq: 0, actor: dana }, T(6))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.withdrawnCount).toBe(1);
    expect(p.admittedSeqs).toEqual([]);
    expect(p.claims[0].state).toBe('withdrawn');
    expect(p.claims[0].statement).toBe('');
    // the originating event is untouched
    expect(tl[0].payload['statement']).toBe('I was wrong about this');
  });
});

describe('per-engagement policy tightening rides the timeline', () => {
  it('an admission.policy.tightened event raises the bar for subsequent decisions', () => {
    const build = (withTighten: boolean): VettingEvent[] => {
      seq = 0;
      const out = [wrap(stagedEvent({ claimClass: 'correlation', statement: 's', actor: dana }, T(5)))];
      if (withTighten) out.push(wrap(policyTightenedEvent({ bars: { correlation: { corroborators: 3 } }, reason: 'customer-facing', actor: ravi }, T(6))));
      out.push(wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(7))));
      return out;
    };
    expect(projectClaims(build(false), { now: T(10) }).admittedSeqs).toEqual([0]);
    expect(projectClaims(build(true), { now: T(10) }).admittedSeqs).toEqual([]);
  });

  it('a LOOSENING tightened event is ignored (FR-030)', () => {
    seq = 0;
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: bot }, T(5))),
      wrap(policyTightenedEvent({ bars: { causal: { corroborators: 0, requireHumanInChain: false } }, actor: ravi }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot2 }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.admittedSeqs).toEqual([]);
    expect(p.policy.bars.causal.requireHumanInChain).toBe(true);
    expect(p.policy.bars.causal.corroborators).toBe(KIND_POLICIES.incident.bars.causal.corroborators);
  });
});

describe('engagement close freezes admission', () => {
  it('a resolved status.changed closes the engagement', () => {
    const tl = [wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: dana }, T(5))), { seq: 9, type: 'status.changed', payload: { status: 'resolved' } }];
    expect(projectClaims(tl, { now: T(10) }).engagementOpen).toBe(false);
  });
});

describe('feature 20260904-095747 (D2) — an admin override carries its reason into history', () => {
  it('folds `reason` from claim.admitted into the human-override decision, and only there', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'build 4471 introduced an unindexed query', actor: bot2 }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: dana, reason: 'reproduced on staging' }, T(6))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    const decision = p.claims[0].history.find((h) => h.state === 'admitted');
    expect(decision).toMatchObject({ trigger: 'human-override', reason: 'reproduced on staging' });
    // a bar-met admission never carries a reason
    const barMet = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'p95 rose', actor: dana }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'bar-met', actor: ravi, reason: 'ignored' }, T(6))),
    ];
    const q = projectClaims(barMet, { now: T(10) });
    expect(q.claims[0].history.find((h) => h.state === 'admitted')?.reason).toBeUndefined();
  });
});

describe('feature 20260920-132909 (US1) — taintedByToolError is read verbatim off the claim.staged payload', () => {
  it('a claim staged with taintedByToolError: true is tainted in the projection, and never admits', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'bad finding', actor: bot, taintedByToolError: true }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.claims[0].state).toBe('staged');
    expect(p.claims[0].outcome?.shortfall?.missing.toolErrorTaint).toBe(true);
  });

  it('a claim staged with no taintedByToolError field behaves exactly as before this feature', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'good finding', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana }, T(7))),
    ];
    const p = projectClaims(tl, { now: T(10) });
    expect(p.claims[0].state).toBe('admitted');
  });
});

describe('feature 20260920-132909 (US2) — isAutonomousModeOn is a pure fold, latest event wins', () => {
  it('defaults off with no toggle event ever seen', () => {
    const tl = [wrap(stagedEvent({ claimClass: 'observation', statement: 's', actor: bot }, T(5)))];
    expect(projectClaims(tl, { now: T(10) }).isAutonomousModeOn).toBe(false);
  });

  it('turns on after an enabled event, off again after a later disabled event', () => {
    const enabledOnly = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 's', actor: bot }, T(5))),
      wrap(autonomousModeEnabledEvent({ actor: dana }, T(6))),
    ];
    expect(projectClaims(enabledOnly, { now: T(10) }).isAutonomousModeOn).toBe(true);

    const thenDisabled = [...enabledOnly, wrap(autonomousModeDisabledEvent({ actor: dana }, T(7)))];
    expect(projectClaims(thenDisabled, { now: T(10) }).isAutonomousModeOn).toBe(false);
  });

  it('admits an already-staged, already-agent-corroborated observation the moment mode turns on (the reconcile-on-toggle design — proven here at the projection level: the live outcome flips, which is what a service-level reconcile() call would then materialize)', () => {
    const bot3: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent' };
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 's', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot2 }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot3 }, T(7))),
    ];
    expect(projectClaims(tl, { now: T(10) }).claims[0].state).toBe('staged');
    const withToggle = [...tl, wrap(autonomousModeEnabledEvent({ actor: dana }, T(8)))];
    const p = projectClaims(withToggle, { now: T(10) });
    expect(p.claims[0].state).toBe('admitted');
    expect(p.claims[0].outcome?.trigger).toBe('autonomous-mode');
  });
});

describe('feature 20260920-132909 (US2 x US3, analysis-pass addition T030a) — a human-demoted autonomous-mode admission stays demoted', () => {
  it('override(demote) short-circuits before outcome.admit is ever consulted again, even with mode still on and agents still agreeing', () => {
    const bot3: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent' };
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 's', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot2 }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: bot3 }, T(7))),
      wrap(autonomousModeEnabledEvent({ actor: dana }, T(8))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'autonomous-mode', actor: dana }, T(9))),
    ];
    const admitted = projectClaims(tl, { now: T(12) });
    expect(admitted.claims[0].state).toBe('admitted');

    const demoted = [...tl, wrap(demotedEvent({ claimSeq: 0, trigger: 'human-override', shortfall: { text: 'not real', missing: {} }, actor: dana }, T(10)))];
    const p = projectClaims(demoted, { now: T(12) });
    expect(p.claims[0].state).toBe('staged');

    // Mode is STILL on and the agents STILL agree — re-evaluating on a later
    // read must not silently resurrect the demotion (invariant 4: staged is
    // never silently lost, applied here to a demotion never being silently
    // reversed either).
    const stillDemoted = [...demoted, { seq: 999, type: 'unrelated.noop', payload: {} }];
    const q = projectClaims(stillDemoted, { now: T(13) });
    expect(q.claims[0].state).toBe('staged');
  });
});
