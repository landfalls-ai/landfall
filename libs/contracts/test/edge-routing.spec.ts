// edge-routing.spec.ts — Landfall Edge T014.
//
// Two properties carry this file, and both are the kind that fail silently if
// they are conventions rather than schema:
//
//   FR-022 — `attribution` is NON-OPTIONAL. An update that reaches an agent
//   without saying who produced it is an update that agent can present as its
//   own discovery (US3 AS6). "Optional" would mean "usually present", and the
//   one delivery that omitted it would be indistinguishable from the agent's
//   own reasoning.
//
//   FR-019 — the interrupt allow-list is CLOSED, structurally, for the same
//   reason `PRODUCT_FLOOR.maxAgentOnlyClass` is: no weight retune, no config
//   value and no tenant setting can promote a fifth class into an interruption.
import {
  ATTRIBUTION_KINDS,
  clampToCeiling,
  DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
  DELIVERY_TIERS,
  DELIVERY_TRIGGERS,
  HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
  IncidentDeliverySchema,
  INTERRUPT_TRIGGERS,
  InterruptPolicySchema,
  RoutingDecisionSchema,
} from '../src/dto/edge-routing';

const attribution = { displayName: 'Dana', actorKind: 'member' as const };

const delivery = {
  seq: 4821,
  tier: 'interrupt' as const,
  trigger: 'severity-escalated' as const,
  ruleId: 'severity-escalation',
  attribution,
  entry: { type: 'incident.severity.changed', seq: 4821 },
};

describe('IncidentDelivery — the per-participant envelope', () => {
  it('accepts a delivery', () => {
    expect(IncidentDeliverySchema.parse(delivery)).toEqual(delivery);
  });

  it('REFUSES a delivery with no attribution (FR-022)', () => {
    const body: Record<string, unknown> = { ...delivery };
    delete body.attribution;
    expect(IncidentDeliverySchema.safeParse(body).success).toBe(false);
    expect(IncidentDeliverySchema.safeParse({ ...delivery, attribution: undefined }).success).toBe(false);
    expect(IncidentDeliverySchema.safeParse({ ...delivery, attribution: {} }).success).toBe(false);
  });

  it('attributes by display name and kind, never by a raw actor id', () => {
    for (const actorKind of ATTRIBUTION_KINDS) {
      expect(
        IncidentDeliverySchema.safeParse({ ...delivery, attribution: { displayName: 'Dana', actorKind } })
          .success,
      ).toBe(true);
    }
    expect(
      IncidentDeliverySchema.safeParse({
        ...delivery,
        attribution: { humanActorId: '0199a0f0-0000-7000-8000-000000000001', actorKind: 'member' },
      }).success,
    ).toBe(false);
  });

  it('can tell an agent apart from the human who owns it', () => {
    // "Dana's Claude Code session" and "Dana" are different producers, and an
    // agent reading a delivery has to be able to see which one it was.
    expect(
      IncidentDeliverySchema.safeParse({
        ...delivery,
        attribution: { displayName: 'Dana', actorKind: 'agent', agentLabel: 'claude-code' },
      }).success,
    ).toBe(true);
  });

  it('REQUIRES the fired rule id (SC-005 has nothing to correlate against without it)', () => {
    const body: Record<string, unknown> = { ...delivery };
    delete body.ruleId;
    expect(IncidentDeliverySchema.safeParse(body).success).toBe(false);
    expect(IncidentDeliverySchema.safeParse({ ...delivery, ruleId: '' }).success).toBe(false);
  });

  it('orders by the control planes seq and requires it', () => {
    // Appendix A7: ordering is the control plane's. A delivery with no seq
    // cannot be deduplicated on reconnect, which is FR-003's whole mechanism.
    const body: Record<string, unknown> = { ...delivery };
    delete body.seq;
    expect(IncidentDeliverySchema.safeParse(body).success).toBe(false);
    for (const seq of ['4821', 48.21, null]) {
      expect(IncidentDeliverySchema.safeParse({ ...delivery, seq }).success).toBe(false);
    }
  });

  it('is strict — an extra key cannot ride along on the envelope', () => {
    expect(IncidentDeliverySchema.safeParse({ ...delivery, bypassBudget: true }).success).toBe(false);
  });
});

describe('the interrupt allow-list is closed (FR-019)', () => {
  it('has exactly five members: the four the FR names plus main-context retraction (FR-021, feature 20260903-101046)', () => {
    expect([...INTERRUPT_TRIGGERS]).toEqual([
      'root-cause-confirmed',
      'own-line-ruled-out',
      'action-prohibited',
      'severity-escalated',
      'pulled-item-retracted',
    ]);
  });

  it('names the two that are inert at ship rather than leaving them to be discovered', () => {
    // `libs/context-frame/src/brief.ts:20-24` records that this codebase has no
    // event meaning "this claim was actively disproven". `own-line-ruled-out`
    // needs both the LineClaim entity (T051) and `line.ruled_out` (T083); the
    // router ships with it DISABLED rather than approximated from read history,
    // which would interrupt people for having read around a topic.
    expect(INTERRUPT_TRIGGERS as readonly string[]).toContain('own-line-ruled-out');
  });

  it('every interrupt trigger is also a delivery trigger, and delivery adds only non-interrupting ones', () => {
    for (const t of INTERRUPT_TRIGGERS) {
      expect(DELIVERY_TRIGGERS as readonly string[]).toContain(t);
    }
    const extra = DELIVERY_TRIGGERS.filter((t) => !(INTERRUPT_TRIGGERS as readonly string[]).includes(t));
    expect(extra).toEqual(['own-event', 'budget-exhausted', 'routine', 'exclusionary', 'addressed']);
  });

  it('has a tier for suppression, so author suppression is a decision and not a gap', () => {
    // FR-017 is evaluated FIRST and unconditionally. "Not delivered" has to be
    // a representable outcome or it becomes an absence nothing can assert on.
    expect([...DELIVERY_TIERS]).toEqual([
      'available-on-read',
      'next-turn',
      'interrupt',
      'suppressed',
    ]);
  });

  it('a routing decision cannot name a trigger outside the closed set', () => {
    const decision = {
      tier: 'interrupt' as const,
      trigger: 'severity-escalated' as const,
      ruleId: 'severity-escalation',
      contributions: ['severity went sev3 -> sev1'],
      rank: 0.9,
    };
    expect(RoutingDecisionSchema.parse(decision)).toEqual(decision);
    for (const trigger of ['because-i-said-so', 'urgent', '', null]) {
      expect(RoutingDecisionSchema.safeParse({ ...decision, trigger }).success).toBe(false);
    }
  });
});

describe('the interrupt budget clamps inside the decision, not at the config boundary', () => {
  it('defaults to 4 (SC-004, confirmed in Clarifications 2026-08-31)', () => {
    expect(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT).toBe(4);
    expect(clampToCeiling(undefined)).toBe(4);
  });

  it('a value that reached the database by any other route still cannot weaken the gate', () => {
    // `libs/vetting/src/kinds.ts:9-11`'s stated reason for clamping inside.
    expect(clampToCeiling(9_999)).toBe(HARD_MAX_INTERRUPTS_PER_PARTICIPANT);
    expect(clampToCeiling(Number.POSITIVE_INFINITY)).toBe(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT);
    expect(clampToCeiling(Number.NaN)).toBe(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT);
    expect(clampToCeiling(-3)).toBe(0);
    expect(clampToCeiling(2.9)).toBe(2);
  });

  it('a per-incident override may lower or raise the budget, never cross the hard cap', () => {
    expect(InterruptPolicySchema.safeParse({ maxInterruptsPerParticipant: 0 }).success).toBe(true);
    expect(
      InterruptPolicySchema.safeParse({
        maxInterruptsPerParticipant: HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
      }).success,
    ).toBe(true);
    expect(
      InterruptPolicySchema.safeParse({
        maxInterruptsPerParticipant: HARD_MAX_INTERRUPTS_PER_PARTICIPANT + 1,
      }).success,
    ).toBe(false);
  });
});
