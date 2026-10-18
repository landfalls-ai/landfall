// incidentListModel.test.ts: the pure rules of the Incidents list.
// specs/20261018-ui-overhaul (T052, FR-020).
import type { Incident } from '../../api';
import {
  contextBeyondTitle,
  entityUnderTitle,
  incidentQueryPatch,
  incidentTitle,
  incidentsQueryKey,
  parseIncidentFilter,
  sameText,
  shortAge,
  statusLook,
} from './incidentListModel';

const NOW = new Date('2026-10-18T12:00:00Z').getTime();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const base: Pick<Incident, 'title' | 'displayId' | 'alertEntity' | 'alertContext'> = {
  title: 'core-api-db-pool-exhausted',
  displayId: 'Acme 42',
  alertEntity: { kind: 'service', id: 'core-api' },
  alertContext: 'Threshold Crossed: DbPoolConnectionsInUse >= 19',
};

describe('the address', () => {
  it('reads Open as the default and anything unknown as Open', () => {
    expect(parseIncidentFilter(undefined)).toBe('open');
    expect(parseIncidentFilter('open')).toBe('open');
    expect(parseIncidentFilter('closed')).toBe('closed');
    expect(parseIncidentFilter('all')).toBe('all');
    expect(parseIncidentFilter('archived')).toBe('open');
    expect(parseIncidentFilter('')).toBe('open');
  });

  it('deletes the keys that hold their defaults, so the address stays clean', () => {
    expect(incidentQueryPatch('open', '')).toEqual({ filter: undefined, q: undefined });
    expect(incidentQueryPatch('open', '   ')).toEqual({ filter: undefined, q: undefined });
    expect(incidentQueryPatch('closed', ' checkout ')).toEqual({ filter: 'closed', q: 'checkout' });
    expect(incidentQueryPatch('all', '')).toEqual({ filter: 'all', q: undefined });
  });

  it('keys the query by the view, behind the two parts a prefix invalidation matches', () => {
    expect(incidentsQueryKey('acme', 'open', '')).toEqual(['org-incidents', 'acme', 'open', '']);
    expect(incidentsQueryKey('acme', 'closed', ' pay ')).toEqual([
      'org-incidents',
      'acme',
      'closed',
      'pay',
    ]);
    expect(incidentsQueryKey('acme', 'open', '')).not.toEqual(incidentsQueryKey('acme', 'all', ''));
    expect(incidentsQueryKey('acme', 'open', '').slice(0, 2)).toEqual(['org-incidents', 'acme']);
  });
});

describe('shortAge', () => {
  it('is one short token', () => {
    expect(shortAge(ago(10_000), NOW)).toBe('now');
    expect(shortAge(ago(5 * MIN), NOW)).toBe('5m');
    expect(shortAge(ago(59 * MIN), NOW)).toBe('59m');
    expect(shortAge(ago(3 * HOUR + 20 * MIN), NOW)).toBe('3h');
    expect(shortAge(ago(23 * HOUR), NOW)).toBe('23h');
    expect(shortAge(ago(7 * DAY), NOW)).toBe('7d');
    expect(shortAge(ago(99 * DAY), NOW)).toBe('99d');
    expect(shortAge(ago(150 * DAY), NOW)).toBe('5mo');
  });

  it('is empty for a date that is not one, and never negative for the future', () => {
    expect(shortAge('not a date', NOW)).toBe('');
    expect(shortAge(new Date(NOW + HOUR).toISOString(), NOW)).toBe('now');
  });
});

describe('statusLook', () => {
  it('reads open in the default color, ended ones as resolved, archived as quiet', () => {
    expect(statusLook('open')).toBe('open');
    expect(statusLook('investigating')).toBe('open');
    expect(statusLook(null)).toBe('open');
    expect(statusLook('unresolved')).toBe('open');
    for (const s of ['resolved', 'Resolved', 'closed', 'mitigated', 'recovered', 'done'])
      expect(statusLook(s)).toBe('resolved');
    expect(statusLook('archived')).toBe('archived');
    expect(statusLook('ARCHIVED')).toBe('archived');
  });
});

describe('what the row prints beyond its title', () => {
  it('names the row by its title, then its display id', () => {
    expect(incidentTitle(base)).toBe('core-api-db-pool-exhausted');
    expect(incidentTitle({ title: null, displayId: 'Acme 42' })).toBe('Acme 42');
    expect(incidentTitle({ title: null })).toBe('Untitled incident');
  });

  it('compares text without caring about case or spacing', () => {
    expect(sameText('Checkout  errors', 'checkout errors ')).toBe(true);
    expect(sameText('a', 'b')).toBe(false);
    expect(sameText(null, 'a')).toBe(false);
  });

  it('prints the entity under the title only when it differs, with its kind for a hover', () => {
    expect(entityUnderTitle(base)).toEqual({ text: 'core-api', kind: 'Service' });
    expect(
      entityUnderTitle({
        ...base,
        alertEntity: { kind: 'cloudfront_distribution', id: 'E123ABC' },
      }),
    ).toEqual({
      text: 'E123ABC',
      kind: 'Distribution',
    });
    // The same words as the title: nothing to add.
    expect(
      entityUnderTitle({
        ...base,
        title: 'Core-API',
        alertEntity: { kind: 'service', id: 'core-api' },
      }),
    ).toBeNull();
    expect(entityUnderTitle({ ...base, alertEntity: null })).toBeNull();
  });

  it('drops the "unknown" kind rather than printing a label that names nothing', () => {
    expect(entityUnderTitle({ ...base, alertEntity: { kind: 'unknown', id: 'core-api' } })).toEqual(
      { text: 'core-api', kind: null },
    );
  });

  it('offers the alert summary as a hover only when it is not the title again', () => {
    expect(contextBeyondTitle(base)).toBe('Threshold Crossed: DbPoolConnectionsInUse >= 19');
    expect(contextBeyondTitle({ ...base, alertContext: 'Core-API-db-pool-exhausted' })).toBeNull();
    expect(contextBeyondTitle({ ...base, alertContext: null })).toBeNull();
  });
});
