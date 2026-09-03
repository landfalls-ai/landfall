// governance.spec.ts — Main-Context Governance Visibility T003.
//
// The two shapes here fail SILENTLY if they are conventions rather than schema:
// a fourth retraction mode would reach the routing ladder as "not urgency, not
// always, not next" and fall through to whatever the default branch does, and a
// pull payload with `kind: 'member'` would be counted by `foldRoster` as human
// presence and keep a departed investigator in the quorum denominator.
import {
  ContextPulledPayloadSchema,
  DEFAULT_RETRACTION_DELIVERY_MODE,
  GOVERNANCE_EVENT_TYPES,
  GovernanceSettingsPatchSchema,
  RETRACTION_DELIVERY_MODES,
  resolveRetractionDeliveryMode,
} from '../src';

describe('governance settings patch (FR-021)', () => {
  it('accepts each of the three closed modes and nothing else', () => {
    for (const mode of RETRACTION_DELIVERY_MODES) {
      expect(GovernanceSettingsPatchSchema.safeParse({ retractionDeliveryMode: mode }).success).toBe(true);
    }
    expect(GovernanceSettingsPatchSchema.safeParse({ retractionDeliveryMode: 'shout' }).success).toBe(false);
  });

  it('is strict: an unknown key is refused, an empty body is allowed', () => {
    expect(GovernanceSettingsPatchSchema.safeParse({ admissionMode: 'on' }).success).toBe(false);
    expect(GovernanceSettingsPatchSchema.safeParse({}).success).toBe(true);
  });

  it('resolves NULL, legacy and garbage stored values to the default, never throws', () => {
    expect(resolveRetractionDeliveryMode(null)).toBe(DEFAULT_RETRACTION_DELIVERY_MODE);
    expect(resolveRetractionDeliveryMode(undefined)).toBe('urgency-routing');
    expect(resolveRetractionDeliveryMode('loud')).toBe('urgency-routing');
    expect(resolveRetractionDeliveryMode('always-interrupt')).toBe('always-interrupt');
  });
});

describe('governance.pulled payload (FR-014)', () => {
  const good = {
    humanActorId: 'u-dana',
    agentInstanceId: 'agent-1',
    displayName: 'Dana Ops',
    kind: 'agent' as const,
    channel: 'agent-session' as const,
    route: 'delta' as const,
    throughSeq: 41,
    at: '2026-09-03T10:00:00.000Z',
  };

  it('names the event with the governance prefix, never context.', () => {
    expect(GOVERNANCE_EVENT_TYPES.pulled).toBe('governance.pulled');
    expect(GOVERNANCE_EVENT_TYPES.pulled.startsWith('context.')).toBe(false);
  });

  it('accepts a well-formed pull', () => {
    expect(ContextPulledPayloadSchema.safeParse(good).success).toBe(true);
  });

  it('refuses a non-agent kind — a pull must never read as human presence', () => {
    expect(ContextPulledPayloadSchema.safeParse({ ...good, kind: 'member' }).success).toBe(false);
  });

  it('refuses a missing agent instance, a negative cursor and an unknown channel', () => {
    expect(ContextPulledPayloadSchema.safeParse({ ...good, agentInstanceId: '' }).success).toBe(false);
    expect(ContextPulledPayloadSchema.safeParse({ ...good, throughSeq: -1 }).success).toBe(false);
    expect(ContextPulledPayloadSchema.safeParse({ ...good, channel: 'browser' }).success).toBe(false);
  });

  it('is strict: no extra field rides along', () => {
    expect(ContextPulledPayloadSchema.safeParse({ ...good, includedSeqs: [1, 2] }).success).toBe(false);
  });
});
