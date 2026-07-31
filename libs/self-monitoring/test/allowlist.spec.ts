// allowlist.spec.ts (T027) — the enumerated set and the exactness of the match.
//
// This test deliberately imports the REAL, checked-in set from core-api rather
// than a fixture. contracts/alarm-allowlist.md §6 step 5 makes adding a case here
// part of adding an alarm, so this file is the place where "we added an alarm"
// becomes visible in a diff.
import { matchAllowedAlarm, type AllowedAlarm } from '../src/allowlist';
import { SELF_MONITORING_ALARMS } from '../../../apps/core-api/src/selfmon/alarm-allowlist';

describe('SELF_MONITORING_ALARMS — the three initial entries (contracts §3)', () => {
  it('is frozen — the set cannot be widened at runtime', () => {
    expect(Object.isFrozen(SELF_MONITORING_ALARMS)).toBe(true);
  });

  it.each([
    ['landfall-dev-log-ingest-daily', 'dev', 'sev4'],
    ['landfall-prod-log-ingest-daily', 'prod', 'sev3'],
    ['budget:landfall-combined:100', 'all', 'sev2'],
  ])('matches %s exactly (env %s, %s)', (match, environment, severity) => {
    const entry = matchAllowedAlarm(match, SELF_MONITORING_ALARMS);
    expect(entry).toBeDefined();
    expect(entry?.environment).toBe(environment);
    expect(entry?.severity).toBe(severity);
  });

  it('every entry carries a non-trivial noiseNote (FR-014 — mandatory)', () => {
    for (const entry of SELF_MONITORING_ALARMS) {
      expect(entry.noiseNote.length).toBeGreaterThan(40);
    }
  });

  it('contains no duplicate match keys', () => {
    const keys = SELF_MONITORING_ALARMS.map((a) => a.match);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('matchAllowedAlarm — near misses must NOT match', () => {
  it.each([
    ['a prefix', 'landfall-dev-log-ingest'],
    ['a suffix extension', 'landfall-dev-log-ingest-daily-2'],
    ['a different environment', 'landfall-staging-log-ingest-daily'],
    ['different casing', 'LANDFALL-DEV-LOG-INGEST-DAILY'],
    ['surrounding whitespace', ' landfall-dev-log-ingest-daily '],
    ['a glob a human might expect to work', 'landfall-dev-*'],
    ['an unrelated alarm', 'landfall-sns-delivery-failure'],
    ['the empty string', ''],
  ])('%s does not match', (_label, name) => {
    expect(matchAllowedAlarm(name, SELF_MONITORING_ALARMS)).toBeUndefined();
  });

  it('the 50% and 80% budget keys do NOT match — only 100% is actionable (§4)', () => {
    expect(matchAllowedAlarm('budget:landfall-combined:50', SELF_MONITORING_ALARMS)).toBeUndefined();
    expect(matchAllowedAlarm('budget:landfall-combined:80', SELF_MONITORING_ALARMS)).toBeUndefined();
  });

  it('a budget key whose percentage could not be derived does not match', () => {
    expect(
      matchAllowedAlarm('budget:landfall-combined:unknown', SELF_MONITORING_ALARMS),
    ).toBeUndefined();
  });
});

describe('matchAllowedAlarm — the matcher itself', () => {
  const fixture: readonly AllowedAlarm[] = [
    { match: 'exact-name', environment: 'dev', severity: 'sev4', noiseNote: 'fixture' },
  ];

  it('returns the entry on exact equality', () => {
    expect(matchAllowedAlarm('exact-name', fixture)?.match).toBe('exact-name');
  });

  it('returns undefined against an empty allow-list (default-deny)', () => {
    expect(matchAllowedAlarm('exact-name', [])).toBeUndefined();
  });
});
