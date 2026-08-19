// escalation-approval.spec.ts (feature 056/story #211, research.md R7) —
// the content-hash version a standing approval is bound to.

import { escalationPolicyVersionOf } from '../src';
import type { EscalationConfig } from '../src';

const base: EscalationConfig = {
  timeoutMinutes: 5,
  fallbackResponders: [
    { responderId: 'r1', displayName: 'Ana', email: 'ana@example.com' },
    { responderId: 'r2', displayName: 'Ben' },
  ],
};

describe('escalationPolicyVersionOf', () => {
  it('is deterministic: same config -> same version, always', () => {
    const a = escalationPolicyVersionOf(base);
    const b = escalationPolicyVersionOf({ ...base, fallbackResponders: [...base.fallbackResponders] });
    expect(a).toBe(b);
  });

  it('changes when the timeout changes', () => {
    const a = escalationPolicyVersionOf(base);
    const b = escalationPolicyVersionOf({ ...base, timeoutMinutes: 10 });
    expect(a).not.toBe(b);
  });

  it('changes when the fallback list membership changes', () => {
    const a = escalationPolicyVersionOf(base);
    const b = escalationPolicyVersionOf({
      ...base,
      fallbackResponders: [...base.fallbackResponders, { responderId: 'r3', displayName: 'Cleo' }],
    });
    expect(a).not.toBe(b);
  });

  it('changes when the fallback list ORDER changes (order is part of the escalation chain)', () => {
    const a = escalationPolicyVersionOf(base);
    const b = escalationPolicyVersionOf({
      ...base,
      fallbackResponders: [...base.fallbackResponders].reverse(),
    });
    expect(a).not.toBe(b);
  });

  it('changes when an email is added/changed even if the id/name are the same', () => {
    const a = escalationPolicyVersionOf(base);
    const b = escalationPolicyVersionOf({
      ...base,
      fallbackResponders: [{ responderId: 'r1', displayName: 'Ana', email: 'ana2@example.com' }, base.fallbackResponders[1]],
    });
    expect(a).not.toBe(b);
  });

  it('does NOT change based on who is editing — content-bound, not identity-bound (edge case)', () => {
    // escalationPolicyVersionOf has no actor parameter at all, so this is
    // structurally guaranteed rather than merely tested, but pin it anyway.
    expect(escalationPolicyVersionOf(base)).toBe(escalationPolicyVersionOf(base));
  });

  it('produces the documented "v"-prefixed hex shape', () => {
    expect(escalationPolicyVersionOf(base)).toMatch(/^v[0-9a-f]+$/);
  });

  it('handles an empty fallback list without throwing', () => {
    expect(() => escalationPolicyVersionOf({ timeoutMinutes: 5, fallbackResponders: [] })).not.toThrow();
  });
});
