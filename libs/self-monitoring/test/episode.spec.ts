// episode.spec.ts (T028) — alarm identity + every row of data-model.md §5.
//
// FR-003 (a repeat appends, it does not create), FR-004 (a recovery never closes
// anything) and FR-013 (a flap stays in one room) are all consequences of this
// one pure machine, so this is where they are proved.
import {
  deriveAlarmKey,
  deriveEpisodeState,
  routeEpisode,
  type EpisodeRouteInput,
} from '../src/episode';
import { SELFMON_EVENT_TYPES } from '../src/events';

describe('deriveAlarmKey (data-model.md §4.2)', () => {
  it('uses the AlarmArn for a CloudWatch alarm — globally unique', () => {
    expect(
      deriveAlarmKey({
        shape: 'cloudwatch-alarm',
        alarmArn: 'arn:aws:cloudwatch:us-east-1:1:alarm:landfall-dev-log-ingest-daily',
        alarmName: 'landfall-dev-log-ingest-daily',
      }),
    ).toBe('arn:aws:cloudwatch:us-east-1:1:alarm:landfall-dev-log-ingest-daily');
  });

  it('falls back to alarm:<name> when there is no ARN', () => {
    expect(
      deriveAlarmKey({ shape: 'cloudwatch-alarm', alarmName: 'x' }),
    ).toBe('alarm:x');
    expect(
      deriveAlarmKey({ shape: 'cloudwatch-alarm', alarmArn: '', alarmName: 'x' }),
    ).toBe('alarm:x');
  });

  it('synthesizes budget:<name>:<pct> for a budget notification (no ARN exists)', () => {
    expect(
      deriveAlarmKey({ shape: 'aws-budgets', budgetName: 'landfall-combined', thresholdPct: '100' }),
    ).toBe('budget:landfall-combined:100');
  });

  it('keeps 50/80/100 as THREE distinct episodes — they are different events', () => {
    const keys = ['50', '80', '100'].map((pct) =>
      deriveAlarmKey({ shape: 'aws-budgets', budgetName: 'landfall-combined', thresholdPct: pct }),
    );
    expect(new Set(keys).size).toBe(3);
  });
});

describe('deriveEpisodeState', () => {
  it('is NONE for a stream with no self-monitoring alerts', () => {
    expect(deriveEpisodeState([{ type: 'incident.triggered' }])).toBe('NONE');
  });

  it('is OPEN_ALARMING after a raise', () => {
    expect(
      deriveEpisodeState([{ type: SELFMON_EVENT_TYPES.ALERT_RAISED }]),
    ).toBe('OPEN_ALARMING');
  });

  it('is OPEN_RECOVERED after raise -> recover', () => {
    expect(
      deriveEpisodeState([
        { type: SELFMON_EVENT_TYPES.ALERT_RAISED },
        { type: SELFMON_EVENT_TYPES.ALERT_RECOVERED },
      ]),
    ).toBe('OPEN_RECOVERED');
  });

  it('is OPEN_ALARMING again after a flap (raise -> recover -> raise)', () => {
    expect(
      deriveEpisodeState([
        { type: SELFMON_EVENT_TYPES.ALERT_RAISED },
        { type: SELFMON_EVENT_TYPES.ALERT_RECOVERED },
        { type: SELFMON_EVENT_TYPES.ALERT_RAISED },
      ]),
    ).toBe('OPEN_ALARMING');
  });

  it('ignores a stray recovery on a stream that never raised', () => {
    expect(
      deriveEpisodeState([{ type: SELFMON_EVENT_TYPES.ALERT_RECOVERED }]),
    ).toBe('NONE');
  });
});

describe('routeEpisode — every row of data-model.md §5', () => {
  const base: EpisodeRouteInput = {
    alert: 'raise',
    hasOpenEpisode: false,
    incidentsInWindow: 0,
    maxIncidentsPerDay: 3,
    hasAnyIncident: false,
  };

  it('NONE + ALARM -> creates exactly one incident (FR-001)', () => {
    expect(routeEpisode(base)).toEqual({ kind: 'create' });
  });

  it('OPEN + repeat ALARM -> APPENDS, never creates (FR-003 / SC-003)', () => {
    expect(
      routeEpisode({ ...base, hasOpenEpisode: true, hasAnyIncident: true, incidentsInWindow: 1 }),
    ).toEqual({ kind: 'append_raise', repeat: true });
  });

  it('OPEN_ALARMING + OK -> appends a recovery, status untouched (FR-004)', () => {
    expect(
      routeEpisode({ ...base, alert: 'recover', hasOpenEpisode: true, hasAnyIncident: true }),
    ).toEqual({ kind: 'append_recover' });
  });

  it('OPEN_RECOVERED + ALARM (flap) -> still the SAME incident (FR-013)', () => {
    expect(
      routeEpisode({ ...base, hasOpenEpisode: true, hasAnyIncident: true, incidentsInWindow: 1 }),
    ).toEqual({ kind: 'append_raise', repeat: true });
  });

  it('resolved + a later ALARM -> a NEW episode (only OPEN suppresses)', () => {
    // The human resolved it, so `hasOpenEpisode` is false even though an
    // incident for this key exists and is inside the 24h window.
    expect(
      routeEpisode({ ...base, hasOpenEpisode: false, hasAnyIncident: true, incidentsInWindow: 1 }),
    ).toEqual({ kind: 'create' });
  });

  it('a recovery with no open episode is a no-op, not an error', () => {
    expect(routeEpisode({ ...base, alert: 'recover' })).toEqual({
      kind: 'noop',
      reason: 'no_open_episode',
    });
  });
});

describe('routeEpisode — the circuit breaker (FR-012, research.md Decision 9 brake 3)', () => {
  const base: EpisodeRouteInput = {
    alert: 'raise',
    hasOpenEpisode: false,
    incidentsInWindow: 0,
    maxIncidentsPerDay: 3,
    hasAnyIncident: true,
  };

  it.each([0, 1, 2])('still creates at %i incidents in the window', (n) => {
    expect(routeEpisode({ ...base, incidentsInWindow: n })).toEqual({ kind: 'create' });
  });

  it('trips at the cap: the 4th new incident for a key in 24h is appended instead', () => {
    expect(routeEpisode({ ...base, incidentsInWindow: 3 })).toEqual({
      kind: 'circuit_breaker',
    });
  });

  it('stays tripped above the cap', () => {
    expect(routeEpisode({ ...base, incidentsInWindow: 99 })).toEqual({
      kind: 'circuit_breaker',
    });
  });

  it('an OPEN episode short-circuits the breaker — appending is already the answer', () => {
    expect(
      routeEpisode({ ...base, hasOpenEpisode: true, incidentsInWindow: 99 }),
    ).toEqual({ kind: 'append_raise', repeat: true });
  });

  it('never trips into a dead end: with nothing to append to, it creates', () => {
    // Defensive. If the window count says "capped" but no incident exists to
    // carry the alert, dropping it silently would be worse than the noise.
    expect(
      routeEpisode({ ...base, incidentsInWindow: 99, hasAnyIncident: false }),
    ).toEqual({ kind: 'create' });
  });

  it('honours a lowered cap', () => {
    expect(
      routeEpisode({ ...base, maxIncidentsPerDay: 1, incidentsInWindow: 1 }),
    ).toEqual({ kind: 'circuit_breaker' });
  });
});
