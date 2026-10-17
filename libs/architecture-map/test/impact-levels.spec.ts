// specs/20261017-business-impact-v2: graded impact levels, impact windows and the recovery-time clock.
import { computeBusinessImpact, recoveryClock, type ImpactInput } from '../src/impact';
import { projectImpactReports, projectImpactWindows, rollUpLevel, PROCESS_IMPACT_REPORTED } from '../src/impact-reports';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

const T = '2026-01-01T00:00:00Z';
const el = (id: string, title: string, elementType: ArchitectureElement['elementType']): ArchitectureElement => ({
  id, tenantId: 't', elementType, externalKind: null, elementKey: id, title, summary: '', confidence: 'established', status: 'active', revision: 1,
  sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
});
const rel = (from: string, to: string): ArchitectureRelationship => ({
  id: `${from}>${to}`, tenantId: 't', fromElementId: from, toElementId: to, relationshipType: 'depends_on', relationshipKey: `${from}::depends_on::${to}`,
  confidence: 'established', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
});
const run = (over: Partial<ImpactInput> = {}) =>
  computeBusinessImpact({
    elements: [el('api', 'payments-api', 'service'), el('p', 'Checkout', 'business_process'), el('q', 'Invoicing', 'business_process')],
    relationships: [rel('p', 'api'), rel('q', 'api')],
    affectedElementIds: ['api'],
    reports: [],
    claims: [],
    profiles: {},
    ...over,
  });

const ev = (at: string | null, reportedBy: string, extra: Record<string, unknown> = {}, processId = 'p') => ({
  type: PROCESS_IMPACT_REPORTED,
  occurredAt: at,
  payload: { processId, reportedBy, reportedByName: reportedBy, ...extra },
});

describe('rollUpLevel', () => {
  it('takes the worst active level', () => {
    expect(rollUpLevel(['degraded', 'full', 'partial'])).toBe('full');
    expect(rollUpLevel(['degraded', 'restored'])).toBe('degraded');
  });
  it('is restored only when every report says so, and null when nobody stated a level', () => {
    expect(rollUpLevel(['restored', 'restored'])).toBe('restored');
    expect(rollUpLevel([null])).toBeNull();
    expect(rollUpLevel([null, 'partial'])).toBe('partial');
    expect(rollUpLevel([])).toBeNull();
  });
});

describe('projectImpactReports with levels', () => {
  it('keeps the latest level per member and treats an unknown level as unstated', () => {
    const r = projectImpactReports([ev(T, 'a', { level: 'degraded' }), ev(T, 'a', { level: 'full' }), ev(T, 'b', { level: 'catastrophic' })]);
    expect(r.map((x) => [x.reportedBy, x.level])).toEqual([['a', 'full'], ['b', null]]);
  });
  it('a legacy report without a level reads as level null', () => {
    expect(projectImpactReports([ev(T, 'a')])[0].level).toBeNull();
  });
});

describe('projectImpactWindows', () => {
  const t = (m: number) => new Date(Date.parse(T) + m * 60_000).toISOString();

  it('opens at the first active report and closes when every standing report says restored', () => {
    const w = projectImpactWindows([ev(t(0), 'a', { level: 'partial' }), ev(t(5), 'b', { level: 'full' }), ev(t(20), 'a', { level: 'restored' }), ev(t(30), 'b', { level: 'restored' })]);
    expect(w.get('p')).toEqual({ startedAt: t(0), endedAt: t(30) });
  });

  it('stays open while any member still reports it affected', () => {
    const w = projectImpactWindows([ev(t(0), 'a', { level: 'partial' }), ev(t(5), 'b', { level: 'full' }), ev(t(20), 'a', { level: 'restored' })]);
    expect(w.get('p')).toEqual({ startedAt: t(0), endedAt: null });
  });

  it('a withdrawal of the only report erases the window: there was no impact to time', () => {
    const w = projectImpactWindows([ev(t(0), 'a', { level: 'partial' }), ev(t(3), 'a', { withdrawn: true })]);
    expect(w.has('p')).toBe(false);
  });

  it('reopens with the original start when the process breaks again', () => {
    const w = projectImpactWindows([ev(t(0), 'a', { level: 'partial' }), ev(t(10), 'a', { level: 'restored' }), ev(t(40), 'a', { level: 'full' })]);
    expect(w.get('p')).toEqual({ startedAt: t(0), endedAt: null });
  });

  it('never invents a time from an event without one', () => {
    const w = projectImpactWindows([ev(null, 'a', { level: 'partial' })]);
    expect(w.has('p')).toBe(false);
  });

  it('accepts Date occurredAt as stored by the timeline', () => {
    const w = projectImpactWindows([{ ...ev(null, 'a', { level: 'partial' }), occurredAt: new Date(t(2)) }]);
    expect(w.get('p')).toEqual({ startedAt: t(2), endedAt: null });
  });
});

describe('recoveryClock', () => {
  const start = '2026-01-01T10:00:00.000Z';
  it('target is start plus the RTO', () => {
    expect(recoveryClock({ startedAt: start, endedAt: null }, 30)?.targetAt).toBe('2026-01-01T10:30:00.000Z');
  });
  it('an open impact is running without a current time, breached past the target with one', () => {
    expect(recoveryClock({ startedAt: start, endedAt: null }, 30)?.state).toBe('running');
    expect(recoveryClock({ startedAt: start, endedAt: null }, 30, '2026-01-01T10:29:00Z')?.state).toBe('running');
    expect(recoveryClock({ startedAt: start, endedAt: null }, 30, '2026-01-01T10:31:00Z')?.state).toBe('breached');
  });
  it('a closed impact is met or breached by its end time, whatever the current time', () => {
    expect(recoveryClock({ startedAt: start, endedAt: '2026-01-01T10:30:00Z' }, 30, '2026-02-01T00:00:00Z')?.state).toBe('met');
    expect(recoveryClock({ startedAt: start, endedAt: '2026-01-01T10:45:00Z' }, 30)?.state).toBe('breached');
  });
  it('gives no clock for an unparseable time', () => {
    expect(recoveryClock({ startedAt: 'yesterday', endedAt: null }, 30)).toBeNull();
  });
});

describe('computeBusinessImpact with levels and windows', () => {
  it('leaves older inputs exactly as they were: no level, window or recovery keys', () => {
    const [e] = run({ reports: [{ processId: 'p', reportedBy: 'Dana' }] }).entries;
    expect(Object.keys(e)).not.toContain('level');
    expect(Object.keys(e)).not.toContain('recovery');
  });

  it('rolls levels up per process and ranks the worst affected first, restored after, at-risk last', () => {
    const r = run({
      reports: [
        { processId: 'q', reportedBy: 'a', level: 'full' },
        { processId: 'p', reportedBy: 'b', level: 'restored' },
      ],
    });
    expect(r.entries.map((e) => [e.title, e.label, e.level])).toEqual([
      ['Invoicing', 'observed', 'full'],
      ['Checkout', 'observed', 'restored'],
    ]);
  });

  it('an at-risk process carries no level', () => {
    const r = run({ reports: [{ processId: 'q', reportedBy: 'a', level: 'partial' }] });
    expect(r.entries.find((e) => e.title === 'Checkout')).toMatchObject({ label: 'at-risk', level: null });
  });

  it('attaches the window and the recovery clock from the profile RTO', () => {
    const windows = new Map([['p', { startedAt: '2026-01-01T10:00:00.000Z', endedAt: null }]]);
    const r = run({
      reports: [{ processId: 'p', reportedBy: 'a', level: 'partial' }],
      windows,
      profiles: { p: { owner: null, criticalityTier: 1, rtoMinutes: 30, workaround: null, affectedWho: null } },
      asOf: '2026-01-01T10:40:00Z',
    });
    const e = r.entries.find((x) => x.title === 'Checkout')!;
    expect(e.impactWindow).toEqual({ startedAt: '2026-01-01T10:00:00.000Z', endedAt: null });
    expect(e.recovery).toEqual({ targetAt: '2026-01-01T10:30:00.000Z', state: 'breached' });
  });

  it('is deterministic for the same input', () => {
    const input: Partial<ImpactInput> = { reports: [{ processId: 'p', reportedBy: 'a', level: 'degraded' }, { processId: 'q', reportedBy: 'b', level: 'full' }] };
    expect(JSON.stringify(run(input))).toBe(JSON.stringify(run(input)));
  });
});

describe('a backdated start (startedAt on a report)', () => {
  const t = (m: number) => new Date(Date.parse(T) + m * 60_000).toISOString();
  it('opens the window at the earlier time the member gave', () => {
    const w = projectImpactWindows([ev(t(30), 'a', { level: 'partial', startedAt: t(10) })]);
    expect(w.get('p')).toEqual({ startedAt: t(10), endedAt: null });
  });
  it('moves an open window earlier, never later', () => {
    const w = projectImpactWindows([ev(t(30), 'a', { level: 'partial' }), ev(t(40), 'b', { level: 'full', startedAt: t(5) }), ev(t(50), 'c', { level: 'full', startedAt: t(45) })]);
    expect(w.get('p')?.startedAt).toBe(t(5));
  });
  it('ignores a startedAt later than the report, a garbage value, and one on a restored report', () => {
    expect(projectImpactWindows([ev(t(30), 'a', { level: 'partial', startedAt: t(40) })]).get('p')?.startedAt).toBe(t(30));
    expect(projectImpactWindows([ev(t(30), 'a', { level: 'partial', startedAt: 'yesterday' })]).get('p')?.startedAt).toBe(t(30));
    expect(projectImpactWindows([ev(t(30), 'a', { level: 'partial' }), ev(t(40), 'a', { level: 'restored', startedAt: t(1) })]).get('p')).toEqual({ startedAt: t(30), endedAt: t(40) });
  });
});
