// routing.spec.ts — specs/20261017-oncall-routing-autopage (T006): the pure
// evaluator. Conditions, order, the catch-all, support hours with hold and skip
// (DST and windows past midnight), dynamic urgency and the approval's canonical
// version text.
import {
  decideRoutingOutcome,
  evaluateRouting,
  isRoutingExcludedSource,
  nextSupportWindowOpening,
  resolveUrgency,
  routedPolicyKeys,
  routingRuleMatches,
  routingRulesCanonical,
  withinSupportHours,
  type RoutingRuleSpec,
  type RoutingSupportHoursSpec,
} from '../src';

let n = 0;
function rule(over: Partial<RoutingRuleSpec> = {}): RoutingRuleSpec {
  n++;
  return {
    id: `r${n}`,
    name: `rule ${n}`,
    enabled: true,
    isCatchAll: false,
    conditions: { sources: ['datadog'] },
    action: { policy: { provider: 'native', id: 'p-platform' }, urgency: 'high' },
    supportHours: null,
    ...over,
  };
}

const AT = '2026-10-14T02:10:00.000Z'; // a Wednesday
const alert = { source: 'datadog', severity: 'sev1', category: 'infrastructure', entityId: 'checkout-api', state: 'error', tags: { service: 'checkout', env: 'prod' } };

describe('conditions', () => {
  it('AND across fields, OR within one', () => {
    expect(routingRuleMatches(rule({ conditions: { sources: ['datadog', 'grafana'], severities: ['sev1', 'sev2'] } }), alert)).toBe(true);
    expect(routingRuleMatches(rule({ conditions: { sources: ['datadog'], severities: ['sev3'] } }), alert)).toBe(false);
  });

  it('matches case-insensitively on every field', () => {
    expect(routingRuleMatches(rule({ conditions: { sources: ['DataDog'], entityIds: ['Checkout-API'], states: ['ERROR'], categories: ['Infrastructure'] } }), alert)).toBe(true);
  });

  it('a condition the alert has no value for does not match', () => {
    expect(routingRuleMatches(rule({ conditions: { categories: ['security'] } }), { source: 'datadog' })).toBe(false);
    expect(routingRuleMatches(rule({ conditions: { states: ['alarm'] } }), { source: 'datadog' })).toBe(false);
  });

  it('tags: any listed pair matches; an empty value matches any value of the key', () => {
    expect(routingRuleMatches(rule({ conditions: { tags: [{ key: 'env', value: 'staging' }, { key: 'Service', value: 'checkout' }] } }), alert)).toBe(true);
    expect(routingRuleMatches(rule({ conditions: { tags: [{ key: 'env', value: '' }] } }), alert)).toBe(true);
    expect(routingRuleMatches(rule({ conditions: { tags: [{ key: 'team', value: '' }] } }), alert)).toBe(false);
    expect(routingRuleMatches(rule({ conditions: { tags: [{ key: 'env', value: 'staging' }] } }), alert)).toBe(false);
  });

  it('a catch-all matches anything', () => {
    expect(routingRuleMatches(rule({ isCatchAll: true, conditions: {} }), { source: 'sentry' })).toBe(true);
  });
});

describe('order and the catch-all', () => {
  it('the first match wins', () => {
    const a = rule({ conditions: { sources: ['datadog'] } });
    const b = rule({ conditions: { severities: ['sev1'] } });
    expect(evaluateRouting([a, b], alert, AT).rule?.id).toBe(a.id);
    expect(evaluateRouting([b, a], alert, AT).rule?.id).toBe(b.id);
  });

  it('disabled rules are skipped', () => {
    const a = rule({ enabled: false });
    const b = rule({ conditions: { severities: ['sev1'] } });
    expect(evaluateRouting([a, b], alert, AT).rule?.id).toBe(b.id);
  });

  it('the catch-all decides when nothing else matches, even if listed first', () => {
    const catchAll = rule({ isCatchAll: true, conditions: {}, action: { policy: { provider: 'native', id: 'p-default' }, urgency: 'low' } });
    const specific = rule({ conditions: { sources: ['sentry'] } });
    expect(evaluateRouting([catchAll, specific], alert, AT).rule?.id).toBe(catchAll.id);
    expect(evaluateRouting([catchAll, specific], { source: 'sentry' }, AT).rule?.id).toBe(specific.id);
  });

  it('no match and no catch-all decides nothing', () => {
    expect(evaluateRouting([rule({ conditions: { sources: ['sentry'] } })], alert, AT)).toEqual({ rule: null, hours: 'none' });
    expect(evaluateRouting([], alert, AT)).toEqual({ rule: null, hours: 'none' });
  });
});

describe('urgency', () => {
  it('high and low are themselves', () => {
    expect(resolveUrgency('high', { source: 'x', severity: 'sev4' })).toBe('high');
    expect(resolveUrgency('low', { source: 'x', severity: 'sev1' })).toBe('low');
  });

  it('dynamic is high for sev1/sev2 or an alarm/critical state, low otherwise', () => {
    expect(resolveUrgency('dynamic', { source: 'x', severity: 'sev2' })).toBe('high');
    expect(resolveUrgency('dynamic', { source: 'x', severity: 'sev3', state: 'ALARM' })).toBe('high');
    expect(resolveUrgency('dynamic', { source: 'x', severity: 'sev4', state: 'critical' })).toBe('high');
    expect(resolveUrgency('dynamic', { source: 'x', severity: 'sev3', state: 'warning' })).toBe('low');
    expect(resolveUrgency('dynamic', { source: 'x' })).toBe('low');
  });

  it('the evaluation carries both the rule urgency and the effective one', () => {
    const r = evaluateRouting([rule({ action: { policy: { provider: 'native', id: 'p' }, urgency: 'dynamic' } })], { source: 'datadog', severity: 'sev3' }, AT);
    expect(r).toMatchObject({ urgency: 'dynamic', effectiveUrgency: 'low', hours: 'none' });
  });
});

describe('support hours', () => {
  const london: RoutingSupportHoursSpec = { zone: 'Europe/London', windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '08:00', to: '18:00' }], outside: 'hold' };

  it('reads the window in the rule zone', () => {
    // 2026-10-14 is BST (UTC+1): 07:30Z is 08:30 local.
    expect(withinSupportHours(london, '2026-10-14T07:30:00.000Z')).toBe(true);
    expect(withinSupportHours(london, '2026-10-14T06:30:00.000Z')).toBe(false);
    expect(withinSupportHours(london, '2026-10-14T17:00:00.000Z')).toBe(false); // 18:00 local, the end is exclusive
    expect(withinSupportHours(london, '2026-10-17T10:00:00.000Z')).toBe(false); // Saturday
  });

  it('handles DST: the same wall time is a different UTC instant either side of the change', () => {
    // Clocks go back on 2026-10-25: 08:00 local is 07:00Z before and 08:00Z after.
    expect(withinSupportHours(london, '2026-10-23T07:00:00.000Z')).toBe(true);
    expect(withinSupportHours(london, '2026-10-26T07:30:00.000Z')).toBe(false);
    expect(withinSupportHours(london, '2026-10-26T08:00:00.000Z')).toBe(true);
    expect(nextSupportWindowOpening(london, '2026-10-24T12:00:00.000Z')).toBe('2026-10-26T08:00:00.000Z');
    expect(nextSupportWindowOpening(london, '2026-10-22T20:00:00.000Z')).toBe('2026-10-23T07:00:00.000Z');
  });

  it('a spring-forward gap opens at the first valid instant', () => {
    const ny: RoutingSupportHoursSpec = { zone: 'America/New_York', windows: [{ days: ['sun'], from: '02:30', to: '05:00' }], outside: 'hold' };
    // 2026-03-08 02:30 does not exist in New York; luxon reads it as 03:30 EDT (07:30Z).
    expect(nextSupportWindowOpening(ny, '2026-03-08T05:00:00.000Z')).toBe('2026-03-08T07:30:00.000Z');
  });

  it('windows wrap past midnight', () => {
    const night: RoutingSupportHoursSpec = { zone: 'UTC', windows: [{ days: ['fri'], from: '22:00', to: '06:00' }], outside: 'skip' };
    expect(withinSupportHours(night, '2026-10-16T23:00:00.000Z')).toBe(true); // Friday night
    expect(withinSupportHours(night, '2026-10-17T05:59:00.000Z')).toBe(true); // Saturday early morning
    expect(withinSupportHours(night, '2026-10-17T06:00:00.000Z')).toBe(false);
    expect(withinSupportHours(night, '2026-10-16T05:00:00.000Z')).toBe(false); // Friday early morning: Thursday is not listed
  });

  it('hold outside the window decides, with the next opening', () => {
    const r = evaluateRouting([rule({ supportHours: london })], alert, '2026-10-17T02:10:00.000Z'); // Saturday
    expect(r).toMatchObject({ hours: 'hold', zone: 'Europe/London', releaseAt: '2026-10-19T07:00:00.000Z' });
  });

  it('inside the window it is open', () => {
    expect(evaluateRouting([rule({ supportHours: london })], alert, '2026-10-14T09:00:00.000Z')).toMatchObject({ hours: 'open', zone: 'Europe/London' });
  });

  it('skip outside the window falls through to the next rule', () => {
    const skip = rule({ supportHours: { ...london, outside: 'skip' } });
    const next = rule({ conditions: { severities: ['sev1'] }, action: { policy: { provider: 'native', id: 'p-night' }, urgency: 'high' } });
    const r = evaluateRouting([skip, next], alert, '2026-10-17T02:10:00.000Z');
    expect(r.rule?.id).toBe(next.id);
    expect(r.hours).toBe('none');
  });

  it('an invalid instant is never inside a window', () => {
    expect(withinSupportHours(london, 'not-a-date')).toBe(false);
    expect(nextSupportWindowOpening(london, 'not-a-date')).toBeUndefined();
  });
});

describe('routingRulesCanonical', () => {
  const a = rule({ id: 'a', conditions: { sources: ['grafana', 'datadog'] } });
  const b = rule({ id: 'b', isCatchAll: true, conditions: {} });
  const fp = { 'native:p-platform': 'fp1' };

  it('is stable under value order and rule names, and changes with any rule edit', () => {
    const base = routingRulesCanonical([a, b], fp);
    expect(routingRulesCanonical([{ ...a, conditions: { sources: ['datadog', 'grafana'] }, name: 'renamed' }, b], fp)).toBe(base);
    expect(routingRulesCanonical([{ ...a, action: { ...a.action, urgency: 'low' } }, b], fp)).not.toBe(base);
    expect(routingRulesCanonical([{ ...a, conditions: { sources: ['datadog'] } }, b], fp)).not.toBe(base);
    expect(routingRulesCanonical([a, { ...b, enabled: false }], fp)).not.toBe(base);
  });

  it('changes with the order and with a routed policy fingerprint', () => {
    const c = rule({ id: 'c', conditions: { sources: ['sentry'] } });
    expect(routingRulesCanonical([a, c, b], fp)).not.toBe(routingRulesCanonical([c, a, b], fp));
    expect(routingRulesCanonical([a, b], { 'native:p-platform': 'fp2' })).not.toBe(routingRulesCanonical([a, b], fp));
  });

  it('a disabled rule does not count', () => {
    const off = rule({ id: 'off', enabled: false, conditions: { sources: ['x'] } });
    expect(routingRulesCanonical([a, off, b], fp)).toBe(routingRulesCanonical([a, b], fp));
  });

  it('routedPolicyKeys lists each enabled policy once', () => {
    const pd = rule({ action: { policy: { provider: 'pagerduty', id: 'PABC' }, urgency: 'high' } });
    expect(routedPolicyKeys([a, b, pd, rule({ enabled: false, action: { policy: { provider: 'native', id: 'p-off' }, urgency: 'high' } })])).toEqual(['native:p-platform', 'pagerduty:PABC']);
  });
});

describe('decideRoutingOutcome', () => {
  const high = evaluateRouting([rule()], alert, AT);
  const base = { autoPageEnabled: true, evaluation: high, approved: true };

  it('pages an approved high-urgency match', () => {
    expect(decideRoutingOutcome(base)).toEqual({ outcome: 'paged' });
  });

  it('excluded first, then the off switch', () => {
    expect(decideRoutingOutcome({ ...base, excludedReason: 'synthetic', autoPageEnabled: false })).toEqual({ outcome: 'excluded', reason: 'synthetic' });
    expect(decideRoutingOutcome({ ...base, autoPageEnabled: false })).toEqual({ outcome: 'disabled', reason: 'auto-page-disabled' });
  });

  it('no match, low urgency, then the approval, then a hold', () => {
    expect(decideRoutingOutcome({ ...base, evaluation: { rule: null, hours: 'none' } }).outcome).toBe('no-match');
    const low = evaluateRouting([rule({ action: { policy: { provider: 'native', id: 'p' }, urgency: 'low' } })], alert, AT);
    expect(decideRoutingOutcome({ ...base, evaluation: low, approved: false }).outcome).toBe('low-urgency');
    expect(decideRoutingOutcome({ ...base, approved: false }).outcome).toBe('not-approved');
    expect(decideRoutingOutcome({ ...base, evaluation: { ...high, hours: 'hold' } }).outcome).toBe('held');
  });

  it('excludes the vendor pagers and human-declared sources', () => {
    for (const s of ['pagerduty', 'opsgenie', 'manual', 'edge-investigation', 'vendor-status', 'heartbeat', 'buzz']) expect(isRoutingExcludedSource(s)).toBe(true);
    for (const s of ['datadog', 'github', 'remote', 'cloudwatch']) expect(isRoutingExcludedSource(s)).toBe(false);
  });
});
