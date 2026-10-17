import {
  createdEvent,
  externalStatusEvent,
  externalUnavailableEvent,
  linkedEvent,
  projectFollowUps,
  sanitizeDescription,
  updatedEvent,
  type FollowUpEvent,
} from '../src';

const FU = '11111111-1111-4111-8111-111111111111';
const FU2 = '22222222-2222-4222-8222-222222222222';

let seq = 0;
function ev(built: { type: string; payload: Record<string, unknown> }, extra: Partial<FollowUpEvent> = {}): FollowUpEvent {
  seq += 1;
  return { seq, type: built.type, payload: built.payload, occurredAt: `2026-10-17T10:00:${String(seq).padStart(2, '0')}Z`, actorType: 'human', ...extra };
}

beforeEach(() => {
  seq = 0;
});

const created = (id = FU, description = 'Add a connection pool alarm') =>
  ev(createdEvent({ followUpId: id, description, source: { kind: 'manual' }, displayName: 'Dana', ownerName: 'Ravi', ownerUserId: 'u-ravi' }));

describe('projectFollowUps', () => {
  it('creates an open follow-up with its creator, owner name and history', () => {
    const [v] = projectFollowUps([created()]);
    expect(v).toMatchObject({
      followUpId: FU,
      description: 'Add a connection pool alarm',
      ownerName: 'Ravi',
      ownerUserId: 'u-ravi',
      status: 'open',
      source: { kind: 'manual' },
      createdBy: 'Dana',
      lastSeq: 1,
    });
    expect(v.history).toEqual([{ seq: 1, at: expect.any(String), by: 'Dana', change: { kind: 'created' } }]);
  });

  it('applies updates latest-wins in seq order, whatever order the events arrive in', () => {
    const a = created();
    const b = ev(updatedEvent(FU, { status: 'in-progress' }, 'Ravi'));
    const c = ev(updatedEvent(FU, { status: 'done', description: 'Pool alarm at 80%' }, 'Dana'));
    const [v] = projectFollowUps([c, a, b]);
    expect(v.status).toBe('done');
    expect(v.description).toBe('Pool alarm at 80%');
    expect(v.history.map((h) => h.change.kind)).toEqual(['created', 'status', 'description', 'status']);
    expect(v.lastSeq).toBe(3);
  });

  it('clears the owner on a null owner update and records who did it', () => {
    const [v] = projectFollowUps([created(), ev(updatedEvent(FU, { ownerUserId: null, ownerName: null }, 'Dana'))]);
    expect(v.ownerName).toBeUndefined();
    expect(v.ownerUserId).toBeUndefined();
    expect(v.history[1]).toMatchObject({ by: 'Dana', change: { kind: 'owner' } });
  });

  it('ignores a duplicate create and events for unknown follow-ups', () => {
    const list = projectFollowUps([
      created(),
      ev(createdEvent({ followUpId: FU, description: 'other', source: { kind: 'manual' } })),
      ev(updatedEvent(FU2, { status: 'done' })),
    ]);
    expect(list).toHaveLength(1);
    expect(list[0].description).toBe('Add a connection pool alarm');
  });

  it('links at most once: the first link wins', () => {
    const [v] = projectFollowUps([
      created(),
      ev(linkedEvent({ followUpId: FU, issueKey: 'OPS-1', issueUrl: 'https://acme.atlassian.net/browse/OPS-1', displayName: 'Dana' })),
      ev(linkedEvent({ followUpId: FU, issueKey: 'OPS-2', issueUrl: 'https://acme.atlassian.net/browse/OPS-2', displayName: 'Ravi' })),
    ]);
    expect(v.link).toEqual({ system: 'jira', issueKey: 'OPS-1', issueUrl: 'https://acme.atlassian.net/browse/OPS-1', linkedBy: 'Dana' });
  });

  it('names Landfall when the sweep linked it', () => {
    const [v] = projectFollowUps([
      created(),
      ev(linkedEvent({ followUpId: FU, issueKey: 'OPS-1', issueUrl: 'https://x/browse/OPS-1' }), { actorType: 'system' }),
    ]);
    expect(v.link?.linkedBy).toBe('Landfall');
  });

  it('a done status in Jira marks an open follow-up done, attributed to Jira', () => {
    const [v] = projectFollowUps([
      created(),
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'Done', statusCategory: 'done', checkedAt: '2026-10-17T11:00:00Z' }), { actorType: 'system' }),
    ]);
    expect(v.status).toBe('done');
    expect(v.external).toEqual({ statusName: 'Done', statusCategory: 'done', checkedAt: '2026-10-17T11:00:00Z' });
    expect(v.history.slice(-1)[0]).toMatchObject({ by: 'Jira', change: { kind: 'status', status: 'done' } });
  });

  it('a done status in Jira never revives a dropped follow-up (review finding 15)', () => {
    const [v] = projectFollowUps([
      created(),
      ev(updatedEvent(FU, { status: 'dropped' }, 'Dana')),
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'Done', statusCategory: 'done', checkedAt: 'x' })),
    ]);
    expect(v.status).toBe('dropped');
  });

  it('a non-done external status changes nothing but the external block', () => {
    const [v] = projectFollowUps([
      created(),
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'In Progress', statusCategory: 'indeterminate', checkedAt: 'x' })),
    ]);
    expect(v.status).toBe('open');
    expect(v.external?.statusName).toBe('In Progress');
  });

  it('a human update can reopen a follow-up Jira closed', () => {
    const [v] = projectFollowUps([
      created(),
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'Done', statusCategory: 'done', checkedAt: 'x' })),
      ev(updatedEvent(FU, { status: 'open' }, 'Dana')),
    ]);
    expect(v.status).toBe('open');
  });

  it('unavailable keeps the last known status and marks it; a later status clears the mark', () => {
    const base = [
      created(),
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'In Progress', statusCategory: 'indeterminate', checkedAt: 'a' })),
      ev(externalUnavailableEvent({ followUpId: FU, issueKey: 'OPS-1', reason: 'not-found', checkedAt: 'b' })),
    ];
    const [v] = projectFollowUps(base);
    expect(v.external).toEqual({ statusName: 'In Progress', statusCategory: 'indeterminate', checkedAt: 'b', unavailable: 'not-found' });
    expect(v.status).toBe('open');
    const [w] = projectFollowUps([
      ...base,
      ev(externalStatusEvent({ followUpId: FU, issueKey: 'OPS-1', statusName: 'To Do', statusCategory: 'new', checkedAt: 'c' })),
    ]);
    expect(w.external?.unavailable).toBeUndefined();
  });

  it('ignores malformed external payloads', () => {
    const [v] = projectFollowUps([
      created(),
      ev({ type: 'followup.external_status', payload: { followUpId: FU, statusName: 'X', statusCategory: 'weird' } }),
      ev({ type: 'followup.external_unavailable', payload: { followUpId: FU, reason: 'gone' } }),
    ]);
    expect(v.external).toBeUndefined();
  });

  it('defaults an unnamed actor to "Someone", never an id', () => {
    const [v] = projectFollowUps([ev(createdEvent({ followUpId: FU, description: 'x', source: { kind: 'manual' } }), { actorId: 'u-123' })]);
    expect(v.createdBy).toBe('Someone');
  });
});

describe('sanitizeDescription', () => {
  it('trims and strips control characters but keeps line breaks', () => {
    expect(sanitizeDescription('  a\u0000b\u0007\r\nc\t ')).toBe('ab\nc');
  });
  it('refuses empty, non-string and over-long text', () => {
    expect(sanitizeDescription('   ')).toBeUndefined();
    expect(sanitizeDescription(42)).toBeUndefined();
    expect(sanitizeDescription('x'.repeat(2001))).toBeUndefined();
    expect(sanitizeDescription('x'.repeat(2000))).toHaveLength(2000);
  });
});
