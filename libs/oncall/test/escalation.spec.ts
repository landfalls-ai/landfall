// escalation.spec.ts — task #243, story #210.
//
// What is proven here is the property the whole escalation loop rests on: this
// function NEVER stops quietly. Every path out of `resolveNextEscalation` is
// either a responder to page or a named, loud reason there is nobody — because
// an unanswered page that silently stops escalating looks exactly like no
// incident at all to the person still waiting on it.

import {
  ONCALL_EVENT_TYPES,
  attemptedEscalationLevels,
  buildEscalationChain,
  chainIdentity,
  escalationPagedEvent,
  isOnCallEvent,
  resolveNextEscalation,
} from '../src';
import type { EscalationLevel, OnCallEvent, OnCallResponder } from '../src';

function responder(id: string, over: Partial<OnCallResponder> = {}): OnCallResponder {
  return {
    responderId: id,
    displayName: id.toUpperCase(),
    slackReachable: 'reachable',
    role: 'primary',
    escalationPolicyRef: 'PPOLICY1',
    provenance: { lookupSeq: 1, query: 'service:checkout-api' },
    ...over,
  };
}

function level(n: number, ...ids: string[]): EscalationLevel {
  return { level: n, responders: ids.map((i) => responder(i)) };
}

function paged(n: number, resolutionSeq?: number): OnCallEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationPaged,
    payload: resolutionSeq === undefined ? { level: n } : { level: n, resolutionSeq },
  };
}

/** Like `paged`, but also carries chain provenance — what a REAL
 * `oncall.escalation.paged` event always carries (`escalationPagedEvent`'s
 * `chainSource`/`policyRef` are required params), used for the chain-identity
 * (senior design review M1, research.md R0) tests below. */
function pagedOnChain(
  n: number,
  resolutionSeq: number,
  chain: { source: string; policyRef?: string; providerId?: string },
): OnCallEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationPaged,
    payload: {
      level: n,
      resolutionSeq,
      chainSource: chain.source,
      ...(chain.policyRef ? { policyRef: chain.policyRef } : {}),
      ...(chain.providerId ? { providerId: chain.providerId } : {}),
    },
  };
}

describe('buildEscalationChain — one source, never blended (task #243)', () => {
  it('uses the PagerDuty escalation policy when the tenant has one', () => {
    const chain = buildEscalationChain({
      policyRef: 'PPOLICY1',
      policyLevels: [level(1, 'ana'), level(2, 'ben', 'cleo')],
      orgFallback: [responder('fallback-person')],
    });

    expect(chain.source).toBe('provider-policy');
    expect(chain.policyRef).toBe('PPOLICY1');
    expect(chain.levels).toHaveLength(2);
    // The fallback list is NOT appended to the tail. Escalating past the end of a
    // tenant's own policy would page someone that policy deliberately omits.
    const allIds = chain.levels.flatMap((l) => l.responders.map((r) => r.responderId));
    expect(allIds).not.toContain('fallback-person');
  });

  it('falls back to the per-org ordered list when no policy is configured', () => {
    const chain = buildEscalationChain({
      orgFallback: [responder('first'), responder('second'), responder('third')],
    });

    expect(chain.source).toBe('org-fallback');
    expect(chain.policyRef).toBe('');
    // Order is the configured order, one responder per level.
    expect(chain.levels.map((l) => l.responders[0].responderId)).toEqual([
      'first',
      'second',
      'third',
    ]);
    expect(chain.levels.map((l) => l.level)).toEqual([1, 2, 3]);
  });

  it('TREATS A POLICY THAT RESOLVED TO NOBODY AS NOT CONFIGURED', () => {
    // A policy object came back but every level is empty. Escalating "along" it
    // would page no one; the fallback list is the better answer.
    const chain = buildEscalationChain({
      policyRef: 'PEMPTY',
      policyLevels: [
        { level: 1, responders: [] },
        { level: 2, responders: [] },
      ],
      orgFallback: [responder('fallback-person')],
    });

    expect(chain.source).toBe('org-fallback');
    expect(chain.levels[0].responders[0].responderId).toBe('fallback-person');
  });

  it('drops empty levels from a partly-populated policy and renumbers 1..N', () => {
    const chain = buildEscalationChain({
      policyRef: 'PPOLICY1',
      policyLevels: [level(1, 'ana'), { level: 2, responders: [] }, level(3, 'cleo')],
    });

    expect(chain.levels.map((l) => l.level)).toEqual([1, 2]);
    expect(chain.levels.map((l) => l.responders[0].responderId)).toEqual(['ana', 'cleo']);
  });

  it('orders policy levels by their PagerDuty level number, not array order', () => {
    const chain = buildEscalationChain({
      policyLevels: [level(3, 'third'), level(1, 'first'), level(2, 'second')],
    });
    expect(chain.levels.map((l) => l.responders[0].responderId)).toEqual([
      'first',
      'second',
      'third',
    ]);
  });

  it('reports `none` when the tenant configured neither', () => {
    expect(buildEscalationChain({}).source).toBe('none');
    expect(buildEscalationChain({ policyLevels: [], orgFallback: [] }).levels).toEqual([]);
  });
});

describe('attemptedEscalationLevels — folded from the timeline, never memory', () => {
  it('reads the levels already paged, ascending and de-duplicated', () => {
    expect(attemptedEscalationLevels([paged(2), paged(1), paged(2)])).toEqual([1, 2]);
  });

  it('is total: ignores unrelated events, empty input, and malformed payloads', () => {
    expect(attemptedEscalationLevels([])).toEqual([]);
    expect(
      attemptedEscalationLevels([
        { type: 'oncall.resolved', payload: { level: 9 } },
        { type: ONCALL_EVENT_TYPES.escalationPaged, payload: {} },
        { type: ONCALL_EVENT_TYPES.escalationPaged, payload: { level: 'two' } },
        { type: ONCALL_EVENT_TYPES.escalationPaged, payload: { level: 0 } },
        { type: ONCALL_EVENT_TYPES.escalationPaged, payload: { level: 1.5 } },
        paged(1),
      ]),
    ).toEqual([1]);
  });

  it('round-trips the event this lib builds', () => {
    const built = escalationPagedEvent(7, 2, ['ben'], 'provider-policy', 'PPOLICY1', 'now');
    expect(isOnCallEvent(built.type)).toBe(true);
    expect(attemptedEscalationLevels([built as OnCallEvent])).toEqual([2]);
    // Provenance: the timeline says WHY this person was reached (Principle IV).
    expect(built.payload).toMatchObject({
      resolutionSeq: 7,
      chainSource: 'provider-policy',
      policyRef: 'PPOLICY1',
    });
  });

  // Defect-fix regression (2026-08-19, research.md R8): the round-scoping bug
  // this feature fixes. Without a resolutionSeq filter, round 2's fold would
  // see round 1's levels as already-attempted and read as exhausted before
  // round 2 ever pages anyone.
  describe('resolutionSeq round-scoping (feature 056 defect fix, research.md R8)', () => {
    it('does NOT fold a prior round levels into the current round when scoped', () => {
      const round1Events = [paged(1, 1), paged(2, 1)]; // round 1 fully paged out
      expect(attemptedEscalationLevels(round1Events, 2)).toEqual([]); // round 2 hasn't started
      expect(attemptedEscalationLevels(round1Events, 1)).toEqual([1, 2]); // round 1's own view
    });

    it('folds across all rounds when no resolutionSeq is supplied (back-compat default)', () => {
      const events = [paged(1, 1), paged(2, 2)];
      expect(attemptedEscalationLevels(events)).toEqual([1, 2]);
    });

    it('ignores oncall.escalation.paged events with no resolutionSeq at all when scoped', () => {
      // Events built by the OLD (pre-fix) signature would carry no resolutionSeq;
      // a scoped read must not accidentally match them against a real round.
      const legacyEvent: OnCallEvent = {
        type: ONCALL_EVENT_TYPES.escalationPaged,
        payload: { level: 1 },
      };
      expect(attemptedEscalationLevels([legacyEvent], 1)).toEqual([]);
    });
  });

  // Senior design review M1 (epic #640, research.md R0): buildEscalationChain
  // renumbers ANY chain's levels 1..N, so two DIFFERENT chains can both report
  // "level 1" without being the same person. Without chain-scoping, a mid-round
  // chain switch silently skips or wrongly exhausts the newly-selected chain.
  describe('chainId scoping (senior design review M1, research.md R0)', () => {
    const CHAIN_A = { source: 'provider-policy' as const, policyRef: 'PDEFAULT', providerId: 'pagerduty' };
    const CHAIN_B = { source: 'provider-policy' as const, policyRef: 'PSEC001', providerId: 'pagerduty' };

    it('does NOT fold a DIFFERENT chain\'s attempted levels into this chain\'s view, even at the same resolutionSeq', () => {
      const events = [pagedOnChain(1, 1, CHAIN_A)]; // chain A's level 1 paged
      expect(attemptedEscalationLevels(events, 1, chainIdentity(CHAIN_B))).toEqual([]); // chain B: nothing attempted yet
      expect(attemptedEscalationLevels(events, 1, chainIdentity(CHAIN_A))).toEqual([1]); // chain A: its own view, unaffected
    });

    it('folds across every chain when chainId is omitted (back-compat default)', () => {
      const events = [pagedOnChain(1, 1, CHAIN_A), pagedOnChain(2, 1, CHAIN_B)];
      expect(attemptedEscalationLevels(events, 1)).toEqual([1, 2]);
    });

    it('two different policyRefs under the same source are different chain identities', () => {
      expect(chainIdentity(CHAIN_A)).not.toBe(chainIdentity(CHAIN_B));
    });

    it('an org-fallback chain and a provider-policy chain are never the same identity', () => {
      expect(chainIdentity({ source: 'org-fallback' })).not.toBe(chainIdentity(CHAIN_A));
    });
  });
});

describe('resolveNextEscalation — a result on every path, never silence', () => {
  const chain = buildEscalationChain({
    policyRef: 'PPOLICY1',
    policyLevels: [level(1, 'ana'), level(2, 'ben', 'cleo'), level(3, 'dev')],
  });

  it('starts at level 1 when nothing has been paged yet', () => {
    const step = resolveNextEscalation(chain, []);
    expect(step.outcome).toBe('next-level');
    expect(step.level).toBe(1);
    expect(step.responders.map((r) => r.responderId)).toEqual(['ana']);
    expect(step.chainSource).toBe('provider-policy');
    expect(step.policyRef).toBe('PPOLICY1');
  });

  it('advances to the next unattempted level, paging a whole level at once', () => {
    const step = resolveNextEscalation(chain, [paged(1)]);
    expect(step.level).toBe(2);
    expect(step.responders.map((r) => r.responderId)).toEqual(['ben', 'cleo']);
    expect(step.attemptedLevels).toEqual([1]);
  });

  it('RE-OFFERS A SKIPPED LEVEL RATHER THAN ADVANCING PAST IT FOREVER', () => {
    // Level 2 is recorded but level 1 is not — two sweeps racing, or an
    // out-of-order append. Advancing from the MAXIMUM attempted would drop
    // level 1 permanently; taking the lowest gap re-offers it.
    const step = resolveNextEscalation(chain, [paged(2)]);
    expect(step.outcome).toBe('next-level');
    expect(step.level).toBe(1);
  });

  it('reports chain-exhausted — loudly — once every level has been paged', () => {
    const step = resolveNextEscalation(chain, [paged(1), paged(2), paged(3)]);
    expect(step.outcome).toBe('chain-exhausted');
    expect(step.level).toBeNull();
    expect(step.responders).toEqual([]);
    expect(step.attemptedLevels).toEqual([1, 2, 3]);
    expect(step.totalLevels).toBe(3);
    // The caller needs something to say in the room, not an empty object.
    expect(step.detail).toMatch(/exhausted/i);
  });

  it('DISTINGUISHES an exhausted chain from one that was never configured', () => {
    // Different problems with different fixes: exhausted means everyone the
    // tenant named has been paged; no-chain means they named nobody, which is
    // fixed in configuration rather than in the room.
    const step = resolveNextEscalation(buildEscalationChain({}), []);
    expect(step.outcome).toBe('no-chain');
    expect(step.level).toBeNull();
    expect(step.responders).toEqual([]);
    expect(step.totalLevels).toBe(0);
    expect(step.detail).toMatch(/no pagerduty escalation policy/i);
  });

  it('escalates along the fallback list one responder at a time, then exhausts', () => {
    const fallback = buildEscalationChain({
      orgFallback: [responder('first'), responder('second')],
    });

    expect(resolveNextEscalation(fallback, []).responders[0].responderId).toBe('first');
    expect(resolveNextEscalation(fallback, [paged(1)]).responders[0].responderId).toBe('second');

    const done = resolveNextEscalation(fallback, [paged(1), paged(2)]);
    expect(done.outcome).toBe('chain-exhausted');
    expect(done.chainSource).toBe('org-fallback');
  });

  it('is pure: same chain + same timeline → identical result, and defaults safely', () => {
    const a = resolveNextEscalation(chain, [paged(1)]);
    const b = resolveNextEscalation(chain, [paged(1)]);
    expect(a).toEqual(b);
    // Timeline argument is optional, and a scrambled timeline is order-independent.
    expect(resolveNextEscalation(chain).level).toBe(1);
    expect(resolveNextEscalation(chain, [paged(2), paged(1)]).level).toBe(3);
  });

  // Defect-fix regression (2026-08-19, research.md R8 / R11.2): reproduces the
  // ORIGINAL bug end-to-end. Without resolutionSeq-scoping, a second paging
  // round would read the first round's levels as already attempted and never
  // escalate at all.
  it('a NEW paging round escalates fresh, unaffected by a PRIOR round already exhausted (defect-fix regression)', () => {
    const round1Fullyexhausted = [paged(1, /* resolutionSeq */ 1), paged(2, 1), paged(3, 1)];

    // Without round-scoping (the original bug): the new round would immediately
    // read as chain-exhausted, since attemptedEscalationLevels(events) with no
    // filter folds every round together.
    const unscoped = resolveNextEscalation(chain, round1Fullyexhausted);
    expect(unscoped.outcome).toBe('chain-exhausted'); // demonstrates the bug WOULD fire without scoping

    // With round-scoping (the fix): round 2 starts fresh at level 1.
    const scoped = resolveNextEscalation(chain, round1Fullyexhausted, /* resolutionSeq */ 2);
    expect(scoped.outcome).toBe('next-level');
    expect(scoped.level).toBe(1);
    expect(scoped.attemptedLevels).toEqual([]);
  });

  // THE M1 REGRESSION TEST (epic #640, senior design review, research.md R0).
  // Reproduces the review's exact critical finding end-to-end at the pure-lib
  // level: an incident escalates once on the org's DEFAULT chain (level 1
  // paged), a human then confirms a category whose mapped policy is a
  // DIFFERENT chain (same round — resolutionSeq unchanged, since a category
  // confirmation does not open a new paging round). Without the M1 fix, the
  // default chain's level 1 being "attempted" would make the NEW chain's own
  // level 1 look already-attempted too (same integer, chain-blind fold) —
  // silently skipping straight to level 2, or reporting `chain-exhausted` if
  // the new chain has fewer levels than the default chain's attempted count.
  // The fix: pass `chainIdentity(newChain)` so the fold only sees THIS chain's
  // own attempts.
  it('a category confirmed mid-round, switching to a DIFFERENT policy chain, resolves that chain\'s OWN level 1 — never skips to level 2, never reports chain-exhausted (senior design review M1)', () => {
    const ROUND_SEQ = 7;
    const defaultChain = buildEscalationChain({
      policyRef: 'PDEFAULT',
      providerId: 'pagerduty',
      policyLevels: [level(1, 'generic-oncall-a'), level(2, 'generic-oncall-b')],
    });
    // The default chain already escalated once: level 1 was paged.
    const roundEvents: OnCallEvent[] = [
      pagedOnChain(1, ROUND_SEQ, { source: defaultChain.source, policyRef: defaultChain.policyRef, providerId: defaultChain.providerId }),
    ];

    // A human now confirms 'security', which maps to a DIFFERENT, smaller policy.
    const securityChain = buildEscalationChain({
      policyRef: 'PSEC001',
      providerId: 'pagerduty',
      policyLevels: [level(1, 'security-oncall')],
    });

    // WITHOUT the M1 fix (no chainId passed — the pre-fix call shape), the
    // default chain's level-1 attempt is misread as the security chain's own
    // level 1 too, and — because the security chain has only ONE level — this
    // demonstrates the WORSE half of the bug: it reads as chain-exhausted,
    // never paging the security team at all.
    const unfixed = resolveNextEscalation(securityChain, roundEvents, ROUND_SEQ);
    expect(unfixed.outcome).toBe('chain-exhausted'); // demonstrates the bug WOULD fire without the fix

    // WITH the M1 fix: chainIdentity(securityChain) scopes the fold to events
    // actually recorded against the security chain (there are none yet), so
    // resolution correctly restarts at the security chain's OWN level 1.
    const fixed = resolveNextEscalation(securityChain, roundEvents, ROUND_SEQ, chainIdentity(securityChain));
    expect(fixed.outcome).toBe('next-level');
    expect(fixed.level).toBe(1);
    expect(fixed.responders.map((r) => r.responderId)).toEqual(['security-oncall']);
    expect(fixed.attemptedLevels).toEqual([]); // the security chain's own view: nothing attempted on IT yet
  });

  it('the OTHER M1 failure mode — a security chain with MORE levels than the default chain\'s attempted count would silently SKIP to level 2 without the fix', () => {
    const ROUND_SEQ = 9;
    const defaultChain = buildEscalationChain({ policyRef: 'PDEFAULT', providerId: 'pagerduty', policyLevels: [level(1, 'generic-a')] });
    const roundEvents: OnCallEvent[] = [
      pagedOnChain(1, ROUND_SEQ, { source: defaultChain.source, policyRef: defaultChain.policyRef, providerId: defaultChain.providerId }),
    ];
    const securityChain = buildEscalationChain({
      policyRef: 'PSEC002',
      providerId: 'pagerduty',
      policyLevels: [level(1, 'security-primary'), level(2, 'security-secondary')],
    });

    const unfixed = resolveNextEscalation(securityChain, roundEvents, ROUND_SEQ);
    expect(unfixed.level).toBe(2); // demonstrates the SKIP bug: security-primary (level 1) never paged

    const fixed = resolveNextEscalation(securityChain, roundEvents, ROUND_SEQ, chainIdentity(securityChain));
    expect(fixed.level).toBe(1);
    expect(fixed.responders.map((r) => r.responderId)).toEqual(['security-primary']);
  });
});
