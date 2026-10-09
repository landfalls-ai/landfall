import { isWindowActiveAt, matchesScope, type MaintenanceWindowScheduleRow } from './window-schedule';

function oneOff(overrides: Partial<MaintenanceWindowScheduleRow> = {}): MaintenanceWindowScheduleRow {
  return {
    enabled: true,
    recurrenceKind: 'one_off',
    oneOffStartAt: new Date('2026-09-10T10:00:00Z'),
    oneOffEndAt: new Date('2026-09-10T12:00:00Z'),
    recurringDaysOfWeekUtc: [],
    recurringStartMinuteUtc: null,
    recurringDurationMinutes: null,
    ...overrides,
  };
}

function recurring(overrides: Partial<MaintenanceWindowScheduleRow> = {}): MaintenanceWindowScheduleRow {
  return {
    enabled: true,
    recurrenceKind: 'recurring',
    oneOffStartAt: null,
    oneOffEndAt: null,
    recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6],
    recurringStartMinuteUtc: 120, // 02:00 UTC
    recurringDurationMinutes: 60, // -> 03:00 UTC
    ...overrides,
  };
}

describe('isWindowActiveAt — one-off', () => {
  it('is inactive before the span', () => {
    expect(isWindowActiveAt(oneOff(), new Date('2026-09-10T09:59:59Z'))).toBe(false);
  });
  it('is active at the start instant (inclusive)', () => {
    expect(isWindowActiveAt(oneOff(), new Date('2026-09-10T10:00:00Z'))).toBe(true);
  });
  it('is active in the middle of the span', () => {
    expect(isWindowActiveAt(oneOff(), new Date('2026-09-10T11:00:00Z'))).toBe(true);
  });
  it('is inactive at the end instant (exclusive)', () => {
    expect(isWindowActiveAt(oneOff(), new Date('2026-09-10T12:00:00Z'))).toBe(false);
  });
  it('is inactive after the span', () => {
    expect(isWindowActiveAt(oneOff(), new Date('2026-09-10T12:00:01Z'))).toBe(false);
  });
  it('is inactive when disabled, even inside the span', () => {
    expect(isWindowActiveAt(oneOff({ enabled: false }), new Date('2026-09-10T11:00:00Z'))).toBe(false);
  });
});

describe('isWindowActiveAt — recurring, same day', () => {
  it('is inactive before the daily start', () => {
    expect(isWindowActiveAt(recurring(), new Date('2026-09-10T01:59:59Z'))).toBe(false);
  });
  it('is active during the daily window', () => {
    expect(isWindowActiveAt(recurring(), new Date('2026-09-10T02:30:00Z'))).toBe(true);
  });
  it('is inactive after the daily window ends', () => {
    expect(isWindowActiveAt(recurring(), new Date('2026-09-10T03:00:00Z'))).toBe(false);
  });
  it('is inactive on a day of week not included', () => {
    // 2026-09-10 is a Thursday (day 4).
    expect(isWindowActiveAt(recurring({ recurringDaysOfWeekUtc: [1, 2, 3] }), new Date('2026-09-10T02:30:00Z'))).toBe(false);
  });
  it('is inactive when disabled', () => {
    expect(isWindowActiveAt(recurring({ enabled: false }), new Date('2026-09-10T02:30:00Z'))).toBe(false);
  });
});

describe('isWindowActiveAt — recurring, crosses UTC midnight', () => {
  const crossesMidnight = recurring({ recurringStartMinuteUtc: 1410, recurringDurationMinutes: 120 }); // 23:30 -> 01:30 next day

  it('is active just before midnight, on the start day', () => {
    // 2026-09-10 is a Thursday (day 4) — included in the default days-of-week list.
    expect(isWindowActiveAt(crossesMidnight, new Date('2026-09-10T23:45:00Z'))).toBe(true);
  });
  it('is active just after midnight, on the FOLLOWING day (the occurrence started "yesterday")', () => {
    expect(isWindowActiveAt(crossesMidnight, new Date('2026-09-11T00:45:00Z'))).toBe(true);
  });
  it('is inactive once the crossed-midnight span ends', () => {
    expect(isWindowActiveAt(crossesMidnight, new Date('2026-09-11T01:30:00Z'))).toBe(false);
  });
  it('is inactive well before the crossed-midnight span starts', () => {
    expect(isWindowActiveAt(crossesMidnight, new Date('2026-09-10T20:00:00Z'))).toBe(false);
  });
});

describe('matchesScope', () => {
  const candidate = { source: 'datadog', entityId: 'staging-api' };

  it('matches when both fields are unset... is never reachable per FR-003, but the function itself treats unset as "not checked"', () => {
    expect(matchesScope({ scopeSource: null, scopeServiceId: null }, candidate)).toBe(true);
  });
  it('matches on source alone when only source is set and it matches', () => {
    expect(matchesScope({ scopeSource: 'datadog', scopeServiceId: null }, candidate)).toBe(true);
  });
  it('does not match on source alone when source differs', () => {
    expect(matchesScope({ scopeSource: 'pagerduty', scopeServiceId: null }, candidate)).toBe(false);
  });
  it('matches on entity alone when only entity is set and it matches', () => {
    expect(matchesScope({ scopeSource: null, scopeServiceId: 'staging-api' }, candidate)).toBe(true);
  });
  it('does not match on entity alone when entity differs', () => {
    expect(matchesScope({ scopeSource: null, scopeServiceId: 'prod-api' }, candidate)).toBe(false);
  });
  it('AND semantics: both set and both match', () => {
    expect(matchesScope({ scopeSource: 'datadog', scopeServiceId: 'staging-api' }, candidate)).toBe(true);
  });
  it('AND semantics: both set but only one matches — no match', () => {
    expect(matchesScope({ scopeSource: 'datadog', scopeServiceId: 'prod-api' }, candidate)).toBe(false);
    expect(matchesScope({ scopeSource: 'pagerduty', scopeServiceId: 'staging-api' }, candidate)).toBe(false);
  });
});
