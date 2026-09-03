// route.spec.ts — the pure rule ladder (Landfall Edge T078; US3, FR-016–FR-023).
//
// Four properties, and each is here because the failure it prevents is SILENT:
// a router that promotes on a fifth rule, a budget that drops instead of
// demoting, an author echo, and an ordering that is not a total order all
// produce a system that runs, passes every other test, and delivers the wrong
// thing to the wrong person at the wrong volume.
import {
  byExclusionaryThenSeq,
  CLASS_TO_TIER,
  INTERRUPT_RULES,
  isEscalation,
  isExclusionary,
  RANK_EXCLUSIONARY,
  RANK_SPECULATIVE,
  routeEvent,
  type RoomRoutingContext,
  type RouteParticipant,
} from '../src/route';
import {
  clampToCeiling,
  defaultInterruptPolicy,
  DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
  HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
  mergeInterruptPolicy,
} from '../src/interrupt-policy';
import type { FrameEvent } from '../src/types';

const NOW = Date.parse('2026-08-31T12:00:00.000Z');

const room = (over: Partial<RoomRoutingContext> = {}): RoomRoutingContext => ({
  addressedSeqs: new Set<number>(),
  gateEnabled: true,
  establishedClaimSeqs: new Set<number>(),
  ruledOutLineKeys: new Set<string>(),
  priorSeverity: 'sev3',
  ...over,
});

const dana = (over: Partial<RouteParticipant> = {}): RouteParticipant => ({
  humanActorId: 'u-dana',
  displayName: 'Dana R.',
  kind: 'member',
  heldLineKeys: new Set<string>(),
  interruptsSpent: 0,
  ...over,
});

const opts = { now: NOW, viewerNames: ['Dana R.'] };

function ev(seq: number, type: string, payload: Record<string, unknown> = {}): FrameEvent {
  return {
    seq,
    type,
    occurredAt: '2026-08-31T11:59:30.000Z',
    payload: { humanActorId: 'u-rae', displayName: 'Rae', ...payload },
  };
}

describe('rung 0 — author suppression fires FIRST and unconditionally (FR-017)', () => {
  it("suppresses the participant's own event even when a rung-1 rule would otherwise interrupt", () => {
    // A severity escalation Dana herself recorded. Rung 1 would fire on it for
    // anybody else in the room; for its author it must never be evaluated at all.
    const own = ev(10, 'severity.changed', { humanActorId: 'u-dana', displayName: 'Dana R.', severity: 'sev1' });
    const decision = routeEvent(own, dana(), room(), defaultInterruptPolicy(), opts);
    expect(decision.tier).toBe('suppressed');
    expect(decision.trigger).toBe('own-event');
    expect(decision.ruleId).toBe('route.author-suppression.v1');
  });

  it('the identical event from somebody else DOES interrupt — so the suppression is the difference, not the event', () => {
    const theirs = ev(10, 'severity.changed', { severity: 'sev1' });
    const decision = routeEvent(theirs, dana(), room(), defaultInterruptPolicy(), opts);
    expect(decision.tier).toBe('interrupt');
    expect(decision.trigger).toBe('severity-escalated');
  });

  it('human-mode suppression catches an event this human authored through ANY session, including their own edge agent', () => {
    // The failure this closes: `appendEventInTx` stamps actorId on every append,
    // while `payload.humanActorId` is an EDGE convention. A check that read only
    // one of the two echoes a web-only investigator's own words back at them.
    const viaEdgeAgent = ev(11, 'edge.finding', {
      humanActorId: 'u-dana',
      agentInstanceId: 'agent-77',
      displayName: 'Dana R.',
      text: 'my own agent found this',
    });
    expect(routeEvent(viaEdgeAgent, dana(), room(), defaultInterruptPolicy(), opts).tier).toBe('suppressed');

    const viaWeb: FrameEvent = {
      seq: 12,
      type: 'chat.message',
      actorType: 'human',
      actorId: 'u-dana',
      payload: { text: 'typed in the browser, no edge payload fields at all' },
    };
    expect(routeEvent(viaWeb, dana(), room(), defaultInterruptPolicy(), opts).tier).toBe('suppressed');
  });

  it('agent-session mode suppresses only THAT session, so a sibling agent still reaches the investigator', () => {
    const mine = ev(13, 'edge.finding', { humanActorId: 'u-dana', agentInstanceId: 'agent-a', text: 'x' });
    const sibling = ev(14, 'edge.finding', { humanActorId: 'u-dana', agentInstanceId: 'agent-b', text: 'y' });
    const session = dana({ agentInstanceId: 'agent-a' });
    expect(routeEvent(mine, session, room(), defaultInterruptPolicy(), opts).tier).toBe('suppressed');
    expect(routeEvent(sibling, session, room(), defaultInterruptPolicy(), opts).tier).not.toBe('suppressed');
  });
});

describe('rung 1 — the interrupt allow-list is CLOSED at exactly four members (FR-019)', () => {
  it('has exactly four rules, with four distinct triggers and four distinct rule ids', () => {
    // Structural, like `PRODUCT_FLOOR.maxAgentOnlyClass`. If a fifth is ever
    // added, this fails and whoever added it has to justify it against FR-019
    // rather than discovering later that interruptions doubled.
    expect(INTERRUPT_RULES).toHaveLength(4);
    expect(new Set(INTERRUPT_RULES.map((r) => r.trigger)).size).toBe(4);
    expect(new Set(INTERRUPT_RULES.map((r) => r.ruleId)).size).toBe(4);
  });

  it('`interrupt` is unreachable from the class→tier mapping — the ONLY path to it is a rule', () => {
    expect(Object.values(CLASS_TO_TIER)).not.toContain('interrupt');
  });

  it('every interrupt names the rule that fired (T094 / SC-005)', () => {
    const escalation = ev(20, 'severity.changed', { severity: 'sev1' });
    const decision = routeEvent(escalation, dana(), room(), defaultInterruptPolicy(), opts);
    expect(decision.ruleId).toBe('route.interrupt.severity-escalated.v1');
    expect(decision.contributions.join(' ')).toContain('severity escalated');
  });

  it('a DE-escalation is not an interruption — the rule reads the transition, not the value', () => {
    const better = ev(21, 'severity.changed', { severity: 'sev4' });
    const decision = routeEvent(better, dana(), room({ priorSeverity: 'sev1' }), defaultInterruptPolicy(), opts);
    expect(decision.tier).not.toBe('interrupt');
    expect(isEscalation('sev1', 'sev4')).toBe(false);
    expect(isEscalation('sev3', 'sev1')).toBe(true);
    // An unrecognized severity never escalates — the cautious direction.
    expect(isEscalation('sev3', 'catastrophic-ish')).toBe(false);
    expect(isEscalation(null, 'sev1')).toBe(false);
  });

  it("`own-line-ruled-out` fires only for the participant HOLDING that line", () => {
    const ruledOut = ev(22, 'line.ruled_out', { lineKey: 'origin-rollback', statement: 'ruled out: 5xx predates it' });
    const holder = dana({ heldLineKeys: new Set(['origin-rollback']) });
    const bystander = dana({ heldLineKeys: new Set(['dns-propagation']) });
    expect(routeEvent(ruledOut, holder, room(), defaultInterruptPolicy(), opts).trigger).toBe('own-line-ruled-out');
    expect(routeEvent(ruledOut, bystander, room(), defaultInterruptPolicy(), opts).tier).not.toBe('interrupt');
  });

  it('`root-cause-confirmed` NEVER fires with the admission gate off, however "admitted" the claim looks', () => {
    // The trap `confidence.ts:14-30` documents: gate off ⇒ `projectClaims`
    // admits EVERYTHING, so a naive admitted-lookup turns interruption into the
    // loudest possible amplifier of ungated guesses. `.env.example:85` ships the
    // gate off in every environment today, so this is the DEFAULT path.
    const claim = ev(23, 'claim.staged', { statement: 'the CDN rollback caused it' });
    const gateOn = room({ gateEnabled: true, establishedClaimSeqs: new Set([23]) });
    const gateOff = room({ gateEnabled: false, establishedClaimSeqs: new Set([23]) });
    expect(routeEvent(claim, dana(), gateOn, defaultInterruptPolicy(), opts).trigger).toBe('root-cause-confirmed');
    expect(routeEvent(claim, dana(), gateOff, defaultInterruptPolicy(), opts).tier).not.toBe('interrupt');
  });

  it('`action-prohibited` addresses a named participant, and only them', () => {
    // ⚠️ THIS TEST FOUND A REAL DEFECT, and the fixture records why it is shaped
    // this way. `edge.action.refused` is appended by core-api as a SYSTEM actor
    // (`data-model.md` §2) and its `payload.humanActorId` names the SUBJECT of
    // the refusal, not its author — but everywhere else in this codebase that
    // field means "who did this". Rung 0 read it as authorship and suppressed
    // the refusal for the one person it was about, which is the only person it
    // is for: the whole `action-prohibited` trigger was unreachable, silently.
    const refusal: FrameEvent = {
      seq: 24,
      type: 'edge.action.refused',
      actorType: 'system',
      occurredAt: '2026-08-31T11:59:30.000Z',
      payload: { humanActorId: 'u-dana', displayName: 'Landfall', action: 'terraform apply' },
    };
    expect(routeEvent(refusal, dana(), room(), defaultInterruptPolicy(), opts).trigger).toBe('action-prohibited');
    const someoneElse = { ...refusal, payload: { ...refusal.payload, humanActorId: 'u-rae' } };
    expect(routeEvent(someoneElse, dana(), room(), defaultInterruptPolicy(), opts).tier).not.toBe('interrupt');
  });

  it('a system-authored event is never "yours", however its payload names people', () => {
    const systemEvent: FrameEvent = {
      seq: 25,
      type: 'edge.action.refused',
      actorType: 'system',
      payload: { humanActorId: 'u-dana', action: 'rm -rf' },
    };
    expect(routeEvent(systemEvent, dana(), room(), defaultInterruptPolicy(), opts).tier).not.toBe('suppressed');
  });
});

describe('rung 2 — the budget clamp DEMOTES to next-turn, never drops (FR-020)', () => {
  const escalation = ev(30, 'severity.changed', { severity: 'sev1' });

  it('at the ceiling the item is still delivered, one tier quieter', () => {
    const spent = dana({ interruptsSpent: DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT });
    const decision = routeEvent(escalation, spent, room(), defaultInterruptPolicy(), opts);
    // Delivered, not dropped — `decideAdmission`'s invariant 4.
    expect(decision.tier).toBe('next-turn');
    expect(decision.trigger).toBe('budget-exhausted');
    expect(decision.ruleId).toBe('route.budget.exhausted.v1');
    expect(decision.contributions.join(' ')).toContain('4/4');
  });

  it('one under the ceiling still interrupts, so the boundary is the ceiling and not an off-by-one', () => {
    const nearly = dana({ interruptsSpent: DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT - 1 });
    expect(routeEvent(escalation, nearly, room(), defaultInterruptPolicy(), opts).tier).toBe('interrupt');
  });

  it('an UNKNOWN budget fails CLOSED — demote, not interrupt (T089)', () => {
    const decision = routeEvent(escalation, dana(), room({ budgetUnknown: true }), defaultInterruptPolicy(), opts);
    expect(decision.tier).toBe('next-turn');
    expect(decision.ruleId).toBe('route.budget.fail-closed.v1');
  });

  it('the clamp is applied INSIDE the decision, so a policy that never passed validation still cannot weaken it', () => {
    // `kinds.ts:9-11`'s stated reason, ported: "a caller that skips validation,
    // or a value that reached the database by any other route, still cannot
    // weaken the gate." This policy object never went through
    // `mergeInterruptPolicy` at all.
    const hostile = { maxInterruptsPerParticipant: 9_999 } as const;
    const spent = dana({ interruptsSpent: HARD_MAX_INTERRUPTS_PER_PARTICIPANT });
    expect(routeEvent(escalation, spent, room(), hostile, opts).tier).toBe('next-turn');
  });

  it('a ceiling of zero means no interruption is ever possible on that incident', () => {
    expect(routeEvent(escalation, dana(), room(), { maxInterruptsPerParticipant: 0 }, opts).tier).toBe('next-turn');
  });
});

describe('rung 3 — exclusionary-first, then seq, is a TOTAL order (FR-023)', () => {
  it('ranks exclusionary information ahead of speculative information', () => {
    const ruledOut = ev(40, 'line.ruled_out', { lineKey: 'dns', statement: 'not dns' });
    const hypothesis = ev(41, 'agent.hypothesis.raised', { statement: 'maybe dns' });
    const a = routeEvent(ruledOut, dana(), room(), defaultInterruptPolicy(), opts);
    const b = routeEvent(hypothesis, dana(), room(), defaultInterruptPolicy(), opts);
    expect(a.rank).toBe(RANK_EXCLUSIONARY);
    expect(b.rank).toBe(RANK_SPECULATIVE);
    expect(a.trigger).toBe('exclusionary');
  });

  it('sorts exclusionary first and breaks every tie by seq — replay-stable, like `byUrgencyThenSeq`', () => {
    const items = [
      { rank: RANK_SPECULATIVE, seq: 2 },
      { rank: RANK_EXCLUSIONARY, seq: 9 },
      { rank: RANK_SPECULATIVE, seq: 1 },
      { rank: RANK_EXCLUSIONARY, seq: 4 },
    ];
    expect([...items].sort(byExclusionaryThenSeq).map((i) => i.seq)).toEqual([4, 9, 1, 2]);
    // Total: shuffling the input cannot change the output.
    const shuffled = [items[3], items[0], items[2], items[1]];
    expect([...shuffled].sort(byExclusionaryThenSeq)).toEqual([...items].sort(byExclusionaryThenSeq));
  });

  it('an "established" claim is exclusionary ONLY while the gate is on', () => {
    const claim = ev(42, 'claim.staged', { statement: 'confirmed' });
    expect(isExclusionary(claim, room({ establishedClaimSeqs: new Set([42]) }))).toBe(true);
    expect(isExclusionary(claim, room({ gateEnabled: false, establishedClaimSeqs: new Set([42]) }))).toBe(false);
  });

  it('the `line.*` family reaches a tier where a preference can apply at all', () => {
    // The T069-shaped trap, caught on the way in: left out of
    // `SUBSTANTIVE_TYPES` these classify as `routine`, resolve to
    // `available-on-read`, and FR-023 becomes code that can never prefer
    // anything while passing its own unit tests.
    for (const type of ['line.claimed', 'line.released', 'line.transferred', 'line.ruled_out']) {
      const decision = routeEvent(ev(43, type, { lineKey: 'k' }), dana(), room(), defaultInterruptPolicy(), opts);
      expect(decision.tier).toBe('next-turn');
    }
  });
});

describe('the FR-016 ↔ DeltaClass mapping is a DECISION, not a coincidence of threes (T085)', () => {
  it('maps three classes onto two tiers, and never onto `interrupt`', () => {
    expect(CLASS_TO_TIER).toEqual({
      addressed: 'next-turn',
      substantive: 'next-turn',
      routine: 'available-on-read',
    });
  });

  it('a status change is `addressed` to the classifier and still only `next-turn` here', () => {
    // The concrete trap gap 4 names: `classifyEvent` calls EVERY status/severity
    // change `addressed`, which a pairwise mapping would turn into an
    // interruption for every de-escalation and every status flip.
    const status = ev(50, 'status.changed', { status: 'investigating' });
    const decision = routeEvent(status, dana(), room(), defaultInterruptPolicy(), opts);
    expect(decision.tier).toBe('next-turn');
    expect(decision.trigger).toBe('addressed');
  });

  it('routine plumbing stays in the mirror', () => {
    const noise = ev(51, 'edge.participant.heartbeat', {});
    expect(routeEvent(noise, dana(), room(), defaultInterruptPolicy(), opts).tier).toBe('available-on-read');
  });
});

describe('purity — the clock is injected and decides nothing', () => {
  it('tier, trigger, ruleId and rank are invariant under `now`', () => {
    const e = ev(60, 'severity.changed', { severity: 'sev1' });
    const early = routeEvent(e, dana(), room(), defaultInterruptPolicy(), { ...opts, now: NOW });
    const late = routeEvent(e, dana(), room(), defaultInterruptPolicy(), {
      ...opts,
      now: NOW + 30 * 24 * 60 * 60 * 1000,
    });
    expect({ ...early, contributions: [] }).toEqual({ ...late, contributions: [] });
    // Only the explanation ages, and it does so deterministically.
    expect(early.contributions).not.toEqual(late.contributions);
  });

  it('the same inputs produce a deeply equal decision every time', () => {
    const e = ev(61, 'edge.finding', { text: 'something' });
    const once = routeEvent(e, dana(), room(), defaultInterruptPolicy(), opts);
    const twice = routeEvent(e, dana(), room(), defaultInterruptPolicy(), opts);
    expect(JSON.stringify(once)).toBe(JSON.stringify(twice));
  });
});

describe('INTERRUPT_POLICY — the shipped ceiling and its structural cap (T086)', () => {
  it('ships 4 and caps at 10', () => {
    expect(defaultInterruptPolicy().maxInterruptsPerParticipant).toBe(4);
    expect(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT).toBe(4);
    expect(HARD_MAX_INTERRUPTS_PER_PARTICIPANT).toBe(10);
  });

  it('an override may lower the ceiling freely and may never cross the hard cap', () => {
    expect(mergeInterruptPolicy(defaultInterruptPolicy(), { maxInterruptsPerParticipant: 1 })).toEqual({
      maxInterruptsPerParticipant: 1,
      retractionMode: "urgency-routing",
    });
    expect(mergeInterruptPolicy(defaultInterruptPolicy(), { maxInterruptsPerParticipant: 0 })).toEqual({
      maxInterruptsPerParticipant: 0,
      retractionMode: "urgency-routing",
    });
    expect(
      mergeInterruptPolicy(defaultInterruptPolicy(), { maxInterruptsPerParticipant: 500 }),
    ).toEqual({ maxInterruptsPerParticipant: HARD_MAX_INTERRUPTS_PER_PARTICIPANT, retractionMode: "urgency-routing" });
  });

  it('a malformed override is a NO-OP, never a silent reset to the shipped default', () => {
    // The bug this closes: `clampToCeiling` repairs garbage to 4, which is right
    // for "no policy" and wrong here — an incident a human quieted to 1 would be
    // silently made louder by a junk field.
    const quiet = { maxInterruptsPerParticipant: 1 };
    for (const bad of [Number.NaN, undefined, 'loud', null, {}]) {
      expect(
        mergeInterruptPolicy(quiet, { maxInterruptsPerParticipant: bad as unknown as number }),
      ).toEqual({ maxInterruptsPerParticipant: 1, retractionMode: "urgency-routing" });
    }
  });

  it('clampToCeiling is total: NaN, negatives and fractions all yield a legal ceiling', () => {
    expect(clampToCeiling(Number.NaN)).toBe(4);
    expect(clampToCeiling(-3)).toBe(0);
    expect(clampToCeiling(2.9)).toBe(2);
    expect(clampToCeiling(1e9)).toBe(HARD_MAX_INTERRUPTS_PER_PARTICIPANT);
  });
});
