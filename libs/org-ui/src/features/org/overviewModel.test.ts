import { ENDED_INCIDENT_STATUSES } from '@landfall/contracts';
import { isEndedStatus } from '@landfall/warroom-ui';
import type { GrandboEntry, Improvement, Incident } from '../../api';
import { ageLabel, isOpenIncident, leadingImprovements, openIncidents, recentlySettled, summarizeBrain } from './overviewModel';

const inc = (id: string, status: string | null, severity: string | null, createdAt: string): Incident =>
  ({ id, status, severity, createdAt, title: id }) as Incident;

const imp = (id: string, priority: Improvement['priority'], status: Improvement['status'], createdAt: string): Improvement =>
  ({ id, priority, status, createdAt, title: id }) as Improvement;

const entry = (id: string, o: Partial<GrandboEntry>): GrandboEntry =>
  ({ id, title: id, summary: '', status: 'active', updatedAt: '2026-01-01T00:00:00Z', ...o }) as GrandboEntry;

describe('one ended-status list (specs/20261018-ui-overhaul, research R8)', () => {
  // Home, the incident list's Closed view and the room clock must agree on
  // what "ended" means; the room clock keeps its own copy in warroom-ui, which
  // stays free of @landfall/contracts, so this pins the two together.
  it('Home and the room clock agree for every listed status and casing', () => {
    for (const s of ENDED_INCIDENT_STATUSES) {
      for (const v of [s, s.toUpperCase(), s[0].toUpperCase() + s.slice(1)]) {
        expect(isOpenIncident({ status: v })).toBe(false);
        expect(isEndedStatus(v)).toBe(true);
      }
    }
    for (const v of [null, 'open', 'investigating', 'unresolved', 'triggered']) {
      expect(isOpenIncident({ status: v })).toBe(true);
      expect(isEndedStatus(v)).toBe(false);
    }
  });
});

describe('incidents', () => {
  it('treats resolved, closed, mitigated and recovered as settled; null status as open', () => {
    expect(isOpenIncident({ status: null })).toBe(true);
    expect(isOpenIncident({ status: 'investigating' })).toBe(true);
    for (const s of ['resolved', 'Closed', 'mitigated', 'recovered', 'archived']) expect(isOpenIncident({ status: s })).toBe(false);
  });

  it('lists open incidents by severity, then newest, and honours the limit', () => {
    const items = [
      inc('a', 'open', 'SEV-3', '2026-10-01T00:00:00Z'),
      inc('b', 'open', 'sev1', '2026-09-01T00:00:00Z'),
      inc('c', 'open', 'SEV-1', '2026-10-02T00:00:00Z'),
      inc('d', 'resolved', 'SEV-1', '2026-10-03T00:00:00Z'),
      inc('e', 'open', null, '2026-10-04T00:00:00Z'),
    ];
    expect(openIncidents(items, 10).map((i) => i.id)).toEqual(['c', 'b', 'a', 'e']);
    expect(openIncidents(items, 2).map((i) => i.id)).toEqual(['c', 'b']);
  });

  it('does not list an archived incident as happening now, and shows it as settled', () => {
    const items = [inc('live', 'open', 'SEV-2', '2026-10-05T00:00:00Z'), inc('old', 'archived', 'SEV-2', '2026-10-01T00:00:00Z')];
    expect(openIncidents(items, 10).map((i) => i.id)).toEqual(['live']);
    expect(recentlySettled(items, 10).map((i) => i.id)).toEqual(['old']);
  });

  // Live Edge run: Happening now listed the guided demo while Open said 0. The metrics
  // leave a demo out (isSyntheticIncident), so the panels do too.
  it('leaves a demo room out of happening now, as the Open figure does', () => {
    const demo = { ...inc('demo', 'investigating', 'SEV-2', '2026-10-06T00:00:00Z'), synthetic: true } as Incident;
    const items = [demo, inc('live', 'open', 'SEV-3', '2026-10-05T00:00:00Z')];
    expect(openIncidents(items, 10).map((i) => i.id)).toEqual(['live']);
    expect(openIncidents([demo], 10)).toEqual([]);
  });

  it('does not let a settled demo date "the latest incident" either', () => {
    const demo = { ...inc('demo', 'resolved', null, '2026-10-06T00:00:00Z'), synthetic: true } as Incident;
    const real = inc('real', 'resolved', null, '2026-09-01T00:00:00Z');
    expect(recentlySettled([demo, real], 5).map((i) => i.id)).toEqual(['real']);
  });

  it('keeps a self-monitoring incident, which is left out of the metrics only and really happened', () => {
    const selfmon = { ...inc('selfmon', 'open', 'SEV-2', '2026-10-06T00:00:00Z'), selfMonitoring: true } as Incident;
    expect(openIncidents([selfmon], 10).map((i) => i.id)).toEqual(['selfmon']);
  });

  it('treats an explicit synthetic: false as a real incident', () => {
    const real = { ...inc('real', 'open', null, '2026-10-06T00:00:00Z'), synthetic: false } as Incident;
    expect(openIncidents([real], 10).map((i) => i.id)).toEqual(['real']);
  });

  it('lists settled incidents newest first', () => {
    const items = [inc('a', 'resolved', null, '2026-10-01T00:00:00Z'), inc('b', 'closed', null, '2026-10-03T00:00:00Z'), inc('c', 'open', null, '2026-10-05T00:00:00Z')];
    expect(recentlySettled(items, 5).map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('improvements', () => {
  it('keeps only open ones, p1 first, oldest first within a priority', () => {
    const items = [
      imp('late-p1', 'p1', 'open', '2026-10-05T00:00:00Z'),
      imp('p3', 'p3', 'open', '2026-09-01T00:00:00Z'),
      imp('early-p1', 'p1', 'open', '2026-10-01T00:00:00Z'),
      imp('done', 'p1', 'done', '2026-08-01T00:00:00Z'),
    ];
    expect(leadingImprovements(items, 10).map((i) => i.id)).toEqual(['early-p1', 'late-p1', 'p3']);
  });
});

describe('summarizeBrain', () => {
  it('counts live thoughts by maturity and ranks by supporting incidents', () => {
    const s = summarizeBrain(
      [
        entry('one', { maturity: 'seedling', corroborations: 1, kind: 'lesson' }),
        entry('three', { maturity: 'established', corroborations: 3, kind: 'lesson' }),
        entry('typed', { maturity: 'growing', corroborations: 0, kind: 'fact' }),
        entry('old', { maturity: 'retired', corroborations: 9 }),
        entry('gone', { maturity: 'growing', status: 'deleted', corroborations: 9 }),
      ],
      2,
    );
    expect(s.total).toBe(3);
    expect(s.fromIncidents).toBe(2);
    expect(s.byMaturity).toEqual({ seedling: 1, growing: 1, established: 1, retired: 0 });
    expect(s.top.map((e) => e.id)).toEqual(['three', 'one']);
  });

  it('is empty for an organization with no thoughts', () => {
    expect(summarizeBrain([], 3)).toMatchObject({ total: 0, fromIncidents: 0, top: [] });
  });
});

describe('ageLabel', () => {
  const now = new Date('2026-10-17T12:00:00Z').getTime();
  it('reads minutes, hours, then days', () => {
    expect(ageLabel('2026-10-17T11:30:00Z', now)).toBe('30m ago');
    expect(ageLabel('2026-10-17T09:00:00Z', now)).toBe('3h ago');
    expect(ageLabel('2026-10-12T12:00:00Z', now)).toBe('5d ago');
  });
  it('is empty for a bad date', () => {
    expect(ageLabel('nope', now)).toBe('');
  });
});
