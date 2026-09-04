// duplicate-alerts.spec.ts — 20260904-090804 (FR-012): the backlog cleanup's
// planning logic. Keep the newest open room per title+entity, archive the
// rest, never touch a room a person or companion acted in, idempotent.
import { fallbackIdentity, planDuplicateArchives, type DuplicateCandidate } from '../src/duplicate-alerts';

const c = (id: string, createdAt: string, overrides: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  id,
  title: '[core-api] Log volume above expected on dev',
  entity: 'service:core-api',
  status: 'open',
  createdAt,
  actorTypes: ['system'],
  ...overrides,
});

describe('planDuplicateArchives', () => {
  it('keeps the newest open room per identity and archives the rest, naming the kept room', () => {
    const plan = planDuplicateArchives([c('a', '2026-08-21T10:00:00Z'), c('b', '2026-08-21T12:00:00Z'), c('c', '2026-08-21T11:00:00Z')]);
    expect(plan.kept).toEqual([{ identity: fallbackIdentity('[core-api] Log volume above expected on dev', 'service:core-api'), id: 'b', siblings: 2 }]);
    expect(plan.archive.map((x) => [x.id, x.keptIncidentId])).toEqual([['c', 'b'], ['a', 'b']]);
    expect(plan.protectedRooms).toEqual([]);
  });

  it('leaves a room that is the only one for its alert untouched', () => {
    const plan = planDuplicateArchives([c('a', '2026-08-21T10:00:00Z'), c('z', '2026-08-21T10:00:00Z', { title: 'Something else' })]);
    expect(plan.archive).toEqual([]);
    expect(plan.kept).toEqual([]);
  });

  it('ignores rooms that are already ended, so a second run archives nothing', () => {
    const first = planDuplicateArchives([c('a', '2026-08-21T10:00:00Z'), c('b', '2026-08-21T12:00:00Z')]);
    expect(first.archive.map((x) => x.id)).toEqual(['a']);
    const second = planDuplicateArchives([c('a', '2026-08-21T10:00:00Z', { status: 'archived' }), c('b', '2026-08-21T12:00:00Z')]);
    expect(second.archive).toEqual([]);
    expect(second.kept).toEqual([]);
  });

  it('protects a room with human or edge activity and lists it instead; agent and system activity do not protect', () => {
    const plan = planDuplicateArchives([
      c('a', '2026-08-21T10:00:00Z', { actorTypes: ['system', 'human'] }),
      c('b', '2026-08-21T11:00:00Z', { actorTypes: ['system', 'agent'] }),
      c('c', '2026-08-21T12:00:00Z'),
      c('d', '2026-08-21T09:00:00Z', { actorTypes: ['edge'] }),
    ]);
    expect(plan.kept[0].id).toBe('c');
    expect(plan.archive.map((x) => x.id)).toEqual(['b']);
    expect(plan.protectedRooms.map((x) => [x.id, x.actorTypes])).toEqual([
      ['a', ['human']],
      ['d', ['edge']],
    ]);
  });

  it('identity is case- and whitespace-insensitive on title and entity', () => {
    expect(fallbackIdentity(' Alert ', 'Service:X')).toBe(fallbackIdentity('alert', 'service:x'));
  });
});
