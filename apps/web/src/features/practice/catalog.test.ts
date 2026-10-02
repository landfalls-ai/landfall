// catalog.test.ts — the pure half of the demo catalog.
import { LEVELS, NO_FILTERS, distinct, filterScenarios, groupByLevel, guideLabel, hasFilters, peopleLabel, startedAgo } from './catalog';
import { SCENARIOS } from './testing/host';

describe('demo catalog helpers', () => {
  it('lists the levels easy first, each with a one-line description', () => {
    expect(LEVELS.map((l) => l.id)).toEqual(['easy', 'medium', 'hard']);
    for (const l of LEVELS) expect(l.blurb.length).toBeGreaterThan(10);
  });

  it('groups by level in order and leaves out a level with nothing in it', () => {
    const groups = groupByLevel(SCENARIOS);
    expect(groups.map((g) => g.level.id)).toEqual(['easy', 'medium', 'hard']);
    expect(groups[0]!.scenarios.map((s) => s.key)).toEqual(['one-bad-value', 'expired-overnight']);
    expect(groupByLevel(SCENARIOS.filter((s) => s.level !== 'medium')).map((g) => g.level.id)).toEqual(['easy', 'hard']);
  });

  it('filters by level, kind and alert source together', () => {
    expect(filterScenarios(SCENARIOS, NO_FILTERS)).toHaveLength(4);
    expect(filterScenarios(SCENARIOS, { ...NO_FILTERS, level: 'hard' }).map((s) => s.key)).toEqual(['everything-is-red']);
    expect(filterScenarios(SCENARIOS, { ...NO_FILTERS, alertSource: 'PagerDuty page' }).map((s) => s.key)).toEqual([
      'expired-overnight',
      'slow-not-down',
    ]);
    expect(filterScenarios(SCENARIOS, { level: 'easy', kind: 'Expiry', alertSource: 'CloudWatch alarm' })).toEqual([]);
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, kind: 'Network' })).toBe(true);
  });

  it('offers each kind and alert source once, in catalog order', () => {
    expect(distinct(SCENARIOS, 'kind')).toEqual(['Deploy and config', 'Expiry', 'Dependency', 'Network']);
    expect(distinct(SCENARIOS, 'alertSource')).toEqual(['CloudWatch alarm', 'PagerDuty page']);
  });

  it('words the small facts for a person', () => {
    expect(peopleLabel('1')).toBe('1 person');
    expect(peopleLabel('1 to 2')).toBe('1 to 2 people');
    expect(peopleLabel('2 or more')).toBe('2 or more people');
    expect(guideLabel(true)).toMatch(/step by step/);
    expect(guideLabel(false)).toMatch(/hints/);
  });

  it('says how long ago a demo started', () => {
    const now = Date.parse('2026-10-02T10:36:30.000Z');
    expect(startedAgo('2026-10-02T10:36:10.000Z', now)).toBe('just now');
    expect(startedAgo('2026-10-02T10:35:00.000Z', now)).toBe('1 minute ago');
    expect(startedAgo('2026-10-02T10:30:00.000Z', now)).toBe('6 minutes ago');
    expect(startedAgo('2026-10-02T08:30:00.000Z', now)).toBe('2 hours ago');
    expect(startedAgo('not a date', now)).toBe('a moment ago');
  });
});
