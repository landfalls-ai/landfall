// shadow.spec.ts — #253. The admission gate's REPORT-ONLY mode.
//
// Shadow mode has exactly one safety property and one product property, and
// this suite exists to hold both:
//
//   SAFETY  — the enforcement-facing projection in shadow is BYTE-IDENTICAL to
//             the gate being off. Not "equivalent", not "close enough": the same
//             object, key for key, once the two report-only fields are removed.
//             That is what makes "zero behaviour change for agents" a fact about
//             the code rather than a claim in a ticket.
//   PRODUCT — it nonetheless reports, accurately, what an ENFORCING gate would
//             have held back. A shadow run that reported nothing would be safe
//             and useless.
import { positionEvent, projectClaims, stagedEvent, verifiedEvent, type ActorRef, type VettingEvent } from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): VettingEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 7, 4, 9, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

/** A room with one claim nobody has corroborated (would be held) and one that
 * two members have (would be admitted). */
function mixedTimeline(): VettingEvent[] {
  return [
    wrap(stagedEvent({ claimClass: 'causal', statement: 'the origin rollback caused the 5xx spike', actor: bot }, T(1))),
    wrap(stagedEvent({ claimClass: 'observation', statement: 'error rate is 12% at the edge', actor: dana }, T(2))),
    wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, T(3))),
  ];
}

describe('#253 SAFETY — shadow is byte-identical to OFF for everything that enforces', () => {
  it('produces the same enforcement-facing projection as the gate being off', () => {
    const tl = mixedTimeline();
    const off = projectClaims(tl, { gateEnabled: false, now: T(9) });
    const shadow = projectClaims(tl, { shadow: true, now: T(9) });

    // The two report-only additions are the ONLY difference. Strip them and the
    // projections must be indistinguishable, claims array included.
    const { mode: _m, wouldExcludeSeqs: _w, claims: shadowClaims, ...shadowRest } = shadow;
    const { mode: _m2, wouldExcludeSeqs: _w2, claims: offClaims, ...offRest } = off;
    expect(shadowRest).toEqual(offRest);
    expect(shadowClaims.map((c) => ({ ...c, wouldBeStaged: undefined, wouldBeOutcome: undefined }))).toEqual(
      offClaims.map((c) => ({ ...c, wouldBeStaged: undefined, wouldBeOutcome: undefined })),
    );
  });

  it('admits every claim and stages none — nothing leaves anyone’s context', () => {
    const shadow = projectClaims(mixedTimeline(), { shadow: true, now: T(9) });
    expect(shadow.admittedSeqs).toEqual([0, 1]);
    expect(shadow.stagedSeqsByAuthorKey).toEqual({});
    expect(shadow.claims.every((c) => c.state === 'admitted')).toBe(true);
  });

  it('reports gateEnabled false, so every existing consumer treats it as off', () => {
    const shadow = projectClaims(mixedTimeline(), { shadow: true, now: T(9) });
    expect(shadow.gateEnabled).toBe(false);
    expect(shadow.mode).toBe('shadow');
  });

  it('materializes NO pending demotion, so a report-only run never writes to the timeline', () => {
    // A claim admitted long ago whose evidence is now well past the freshness
    // window: with the gate ON and `demoteOnStale` this is a pending demotion
    // the service would turn into a `claim.demoted` event.
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'cache hit ratio dropped', actor: dana }, T(0))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(0))),
    ];
    const policy = { ...projectClaims([], {}).policy, freshnessMs: 60_000, demoteOnStale: true };
    const enforcing = projectClaims(tl, { policy, gateEnabled: true, now: T(59) });
    const shadow = projectClaims(tl, { policy, shadow: true, now: T(59) });

    expect(enforcing.pendingDemotions.length).toBeGreaterThan(0);
    expect(shadow.pendingDemotions).toEqual([]);
  });
});

describe('#253 PRODUCT — shadow reports what an enforcing gate would have held', () => {
  it('names the claims that would be held in staging', () => {
    const shadow = projectClaims(mixedTimeline(), { shadow: true, now: T(9) });
    // seq 0 is an uncorroborated CAUSAL claim from an agent — two corroborators
    // and a human in the chain short. seq 1 is a corroborated observation.
    expect(shadow.wouldExcludeSeqs).toEqual([0]);
  });

  it('agrees exactly with what the enforcing gate actually stages', () => {
    const tl = mixedTimeline();
    const enforcing = projectClaims(tl, { gateEnabled: true, now: T(9) });
    const shadow = projectClaims(tl, { shadow: true, now: T(9) });
    const actuallyStaged = enforcing.claims.filter((c) => c.state === 'staged').map((c) => c.seq);
    expect(shadow.wouldExcludeSeqs).toEqual(actuallyStaged);
  });

  it('tags the would-be-held claim and carries the shortfall that explains it', () => {
    const shadow = projectClaims(mixedTimeline(), { shadow: true, now: T(9) });
    const held = shadow.claims.find((c) => c.seq === 0);
    const passed = shadow.claims.find((c) => c.seq === 1);

    expect(held?.wouldBeStaged).toBe(true);
    expect(held?.wouldBeOutcome?.admit).toBe(false);
    expect(held?.wouldBeOutcome?.shortfall?.missing).toBeDefined();
    // ...and the claim that would have sailed through carries no shadow tag at
    // all, so a badge cannot be painted on it.
    expect(passed?.wouldBeStaged).toBeUndefined();
    expect(passed?.wouldBeOutcome).toBeUndefined();
  });

  it('leaves `outcome` in its gate-OFF shape — the real-bars verdict is a SEPARATE field', () => {
    const shadow = projectClaims(mixedTimeline(), { shadow: true, now: T(9) });
    const held = shadow.claims.find((c) => c.seq === 0);
    // Anything already reading `outcome` (the explanation surface, the web
    // panel) must not start seeing a refusal in shadow.
    expect(held?.outcome?.admit).toBe(true);
    expect(held?.outcome?.trigger).toBe('grandfathered');
    expect(held?.wouldBeOutcome?.admit).toBe(false);
  });

  it('reports nothing when the room has nothing the gate would have held', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'p99 latency is 3s', actor: dana }, T(1))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(2))),
    ];
    const shadow = projectClaims(tl, { shadow: true, now: T(9) });
    expect(shadow.wouldExcludeSeqs).toEqual([]);
    expect(shadow.claims.every((c) => c.wouldBeStaged === undefined)).toBe(true);
  });

  it('honours grandfathering, so the measurement is not a first-day cliff', () => {
    // A claim staged BEFORE the gate was switched on would never have been held
    // by a real enablement (FR-038), so shadow must not report it either.
    const tl = mixedTimeline();
    const shadow = projectClaims(tl, { shadow: true, gateEnabledAt: T(5), now: T(9) });
    expect(shadow.wouldExcludeSeqs).toEqual([]);
  });

  it('a platform verification moves a claim out of the would-be-held set', () => {
    const tl = [
      wrap(stagedEvent({ claimClass: 'observation', statement: '5xx at the edge', descriptorRef: 'd-1', actor: bot }, T(1))),
    ];
    const before = projectClaims(tl, { shadow: true, now: T(9) });
    expect(before.wouldExcludeSeqs).toEqual([0]);

    tl.push(wrap(verifiedEvent({ claimSeq: 0, outcome: 'succeeded', descriptorRef: 'd-1', detail: 're-resolved' }, T(2))));
    const after = projectClaims(tl, { shadow: true, now: T(9) });
    expect(after.wouldExcludeSeqs).toEqual([]);
  });

  it('off and on both report an empty would-exclude set', () => {
    const tl = mixedTimeline();
    expect(projectClaims(tl, { gateEnabled: false, now: T(9) }).wouldExcludeSeqs).toEqual([]);
    expect(projectClaims(tl, { gateEnabled: true, now: T(9) }).wouldExcludeSeqs).toEqual([]);
    expect(projectClaims(tl, { gateEnabled: false, now: T(9) }).mode).toBe('off');
    expect(projectClaims(tl, { gateEnabled: true, now: T(9) }).mode).toBe('on');
  });
});
