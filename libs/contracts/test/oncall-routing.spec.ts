// oncall-routing.spec.ts — specs/20261017-oncall-routing-autopage: the rule,
// reorder and test-rules bodies, and the server-only decision event.
import {
  isServerOnlyEventType,
  ROUTING_DECIDED_EVENT,
  RoutingDecidedPayloadSchema,
  RoutingRuleCreateSchema,
  RoutingRulePatchSchema,
  RoutingRulesOrderSchema,
  RoutingTestRequestSchema,
} from '../src';

const action = { policy: { provider: 'native', id: 'p-1' }, urgency: 'high' } as const;

describe('RoutingRuleCreateSchema', () => {
  it('accepts a rule with conditions, and defaults enabled and hours', () => {
    const r = RoutingRuleCreateSchema.parse({ name: 'Checkout critical', conditions: { sources: ['datadog'], severities: ['sev1', 'sev2'] }, action });
    expect(r.enabled).toBe(true);
    expect(r.supportHours).toBeNull();
  });

  it('refuses a non-catch-all rule with no conditions, and a catch-all with some', () => {
    expect(RoutingRuleCreateSchema.safeParse({ name: 'x', conditions: {}, action }).success).toBe(false);
    expect(RoutingRuleCreateSchema.safeParse({ name: 'x', isCatchAll: true, conditions: { sources: ['datadog'] }, action }).success).toBe(false);
    expect(RoutingRuleCreateSchema.safeParse({ name: 'Everything else', isCatchAll: true, action }).success).toBe(true);
  });

  it('validates support hours: a known zone, HH:mm, wrapping windows allowed, empty ones refused', () => {
    const hours = (h: unknown) => RoutingRuleCreateSchema.safeParse({ name: 'x', conditions: { sources: ['datadog'] }, action, supportHours: h }).success;
    expect(hours({ zone: 'Europe/London', windows: [{ days: ['mon', 'fri'], from: '08:00', to: '18:00' }], outside: 'hold' })).toBe(true);
    expect(hours({ zone: 'Europe/London', windows: [{ days: ['sat'], from: '22:00', to: '06:00' }], outside: 'skip' })).toBe(true);
    expect(hours({ zone: 'Mars/Olympus', windows: [{ days: ['mon'], from: '08:00', to: '18:00' }], outside: 'hold' })).toBe(false);
    expect(hours({ zone: 'UTC', windows: [{ days: ['mon'], from: '08:00', to: '08:00' }], outside: 'hold' })).toBe(false);
    expect(hours({ zone: 'UTC', windows: [{ days: ['mon'], from: '8:00', to: '18:00' }], outside: 'hold' })).toBe(false);
  });

  it('refuses unknown fields and urgencies', () => {
    expect(RoutingRuleCreateSchema.safeParse({ name: 'x', conditions: { sources: ['d'] }, action: { ...action, urgency: 'urgent' } }).success).toBe(false);
    expect(RoutingRuleCreateSchema.safeParse({ name: 'x', conditions: { sources: ['d'], regex: '.*' }, action }).success).toBe(false);
  });
});

describe('patch, order and test bodies', () => {
  it('a patch must change something', () => {
    expect(RoutingRulePatchSchema.safeParse({}).success).toBe(false);
    expect(RoutingRulePatchSchema.safeParse({ enabled: false }).success).toBe(true);
  });

  it('order refuses a duplicate id', () => {
    const id = '0192a3b4-0000-7000-8000-000000000001';
    expect(RoutingRulesOrderSchema.safeParse({ ids: [id, id] }).success).toBe(false);
    expect(RoutingRulesOrderSchema.safeParse({ ids: [id] }).success).toBe(true);
  });

  it('test takes a sample alert', () => {
    expect(RoutingTestRequestSchema.safeParse({ alert: { source: 'datadog', severity: 'sev1', tags: { service: 'checkout' } } }).success).toBe(true);
    expect(RoutingTestRequestSchema.safeParse({ alert: {} }).success).toBe(false);
  });
});

describe('oncall.routing.decided', () => {
  it('is server-only', () => {
    expect(isServerOnlyEventType(ROUTING_DECIDED_EVENT)).toBe(true);
  });

  it('knows every outcome', () => {
    for (const outcome of ['paged', 'held', 'low-urgency', 'not-approved', 'rate-limited', 'no-match', 'excluded', 'failed', 'disabled']) {
      expect(RoutingDecidedPayloadSchema.safeParse({ outcome }).success).toBe(true);
    }
    expect(RoutingDecidedPayloadSchema.safeParse({ outcome: 'sent' }).success).toBe(false);
  });
});
