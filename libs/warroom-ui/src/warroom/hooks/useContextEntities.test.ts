// useContextEntities.test.ts — the pure builder behind the `+` menu and the
// `@` picker's entities (feature 20260921-101054, FR-022).
import type { IncidentEvent } from '../../api/incidents';
import { buildContextEntities, findContextEntity, incidentEntityName, triggeredAtOf } from './useContextEntities';

describe('buildContextEntities', () => {
  const built = buildContextEntities({
    currentIncident: 'inc-now',
    elements: [
      { id: 'el-1', title: 'checkout-api', elementType: 'service', status: 'active' },
      { id: 'el-2', title: 'old-svc', elementType: 'service', status: 'deleted' },
    ],
    sources: {
      attachments: [],
      memoryInPlay: 0,
      integrations: [
        { source: 'datadog', connection: 'c-1', label: 'Datadog (prod)' },
        { source: 'aws', connection: '', label: '' },
      ],
      repos: [
        { owner: 'acme', repo: 'shop' },
        { owner: 'acme', repo: 'shop' },
      ],
      listening: true,
    },
    incidents: [
      { id: 'inc-now', createdAt: '', title: 'now', status: 'open', severity: null, category: null, categoryConfirmed: false },
      { id: 'inc-old', createdAt: '', displayId: 'Acme 41', title: 'Checkout 5xx', status: 'resolved', severity: null, category: null, categoryConfirmed: false },
    ],
    artifacts: [{ artifactId: 'art-1', filename: 'paste.txt' }],
    triggeredAt: '2026-09-21T10:00:00.000Z',
  });

  it('maps each list to attach inputs the server route accepts, dropping deleted elements and duplicates', () => {
    expect(built.components.map((e) => e.name)).toEqual(['checkout-api']);
    expect(built.components[0].attach).toEqual({ kind: 'component', ref: { elementId: 'el-1' }, label: 'checkout-api' });
    expect(built.repos).toHaveLength(1);
    expect(built.repos[0].attach).toEqual({ kind: 'repo', ref: { owner: 'acme', repo: 'shop' }, label: 'acme/shop' });
    expect(built.sources.map((e) => e.name)).toEqual(['Datadog (prod)', 'aws']);
    expect(built.sources[0].attach.ref).toEqual({ source: 'datadog', connection: 'c-1' });
    expect(built.sources[1].attach.ref).toEqual({ source: 'aws' });
    expect(built.artifacts[0].attach).toEqual({ kind: 'artifact', ref: { artifactId: 'art-1' }, label: 'paste.txt' });
  });

  it('offers past incidents by display id and title, never the room itself', () => {
    expect(built.pastIncidents.map((e) => e.name)).toEqual(['Acme 41 · Checkout 5xx']);
    expect(built.pastIncidents[0].attach).toEqual({ kind: 'past_incident', ref: { incidentId: 'inc-old' }, label: 'Acme 41 · Checkout 5xx' });
  });

  it('the picker gets components, repositories and sources only (FR-012)', () => {
    expect(built.mentionable.map((e) => e.kind)).toEqual(['component', 'repo', 'source', 'source']);
    expect(built.triggeredAt).toBe('2026-09-21T10:00:00.000Z');
  });

  it('findContextEntity resolves a mention id across the lists', () => {
    expect(findContextEntity(built, 'repo:acme/shop')?.kind).toBe('repo');
    expect(findContextEntity(built, 'past_incident:inc-old')?.kind).toBe('past_incident');
    expect(findContextEntity(built, 'nope')).toBeUndefined();
  });

  it('is empty, not broken, with nothing loaded', () => {
    const empty = buildContextEntities({ currentIncident: 'x' });
    expect(empty.mentionable).toEqual([]);
    expect(empty.triggeredAt).toBeUndefined();
  });
});

describe('incidentEntityName / triggeredAtOf', () => {
  it('names an incident by display id, number or id prefix', () => {
    expect(incidentEntityName({ id: 'abcdefgh-1', displayId: 'Acme 3', title: null })).toBe('Acme 3');
    expect(incidentEntityName({ id: 'abcdefgh-1', number: 7, title: 't' })).toBe('#7 · t');
    expect(incidentEntityName({ id: 'abcdefgh-1', title: null })).toBe('abcdefgh');
  });
  it('finds the earliest occurredAt', () => {
    const events: IncidentEvent[] = [
      { seq: 1, type: 'a', payload: {}, occurredAt: '2026-09-21T10:05:00Z' },
      { seq: 0, type: 'b', payload: {}, occurredAt: '2026-09-21T10:00:00Z' },
      { seq: 2, type: 'c', payload: {} },
    ];
    expect(triggeredAtOf(events)).toBe('2026-09-21T10:00:00Z');
    expect(triggeredAtOf([])).toBeUndefined();
  });
});
