// provisional-sweep.spec.ts — story #192, task #235.
//
// The sweep's one job is to close a room nobody confirmed. Everything that can
// go wrong with it is a question of ORDER and RE-READS — a corroborating event
// landing between the query and the append, a second replica getting there
// first, a malformed deadline — and none of that is observable over HTTP. It is
// observable here, so it is tested here; the integration suite proves the
// end-to-end path instead.
import type { AppConfigService } from '@landfall/config';
import { ConflictException } from '@nestjs/common';
import { ProvisionalSweepService } from './provisional-sweep.service';
import {
  EDGE_PROVISIONAL_EVENT,
  PROVISIONAL_EXPIRED_REASON,
  PROVISIONAL_SWEEP_ACTOR,
  hasSecondSignal,
  provisionalPayload,
  provisionalTitle,
  PROVISIONAL_GRACE_MS,
} from './provisional';

const NOW = new Date('2026-08-04T12:00:00.000Z');
const EXPIRED = new Date(NOW.getTime() - PROVISIONAL_GRACE_MS - 1).toISOString();
const FUTURE = new Date(NOW.getTime() + 60_000).toISOString();

/** The three events every provisional incident is seeded with. */
const SEEDED = [
  { seq: 0, type: 'incident.triggered', actorId: 'user-1', payload: {} },
  { seq: 1, type: 'severity.proposed', actorId: 'user-1', payload: {} },
  { seq: 2, type: EDGE_PROVISIONAL_EVENT, actorId: 'user-1', payload: {} },
];

function harness(opts: {
  orgs?: Array<{ id: string; slug: string }>;
  markers?: Array<{ incidentId: string; seq: number; payload: unknown }>;
  timelines: Record<string, Array<Record<string, unknown>>>;
  appendImpl?: jest.Mock;
}) {
  const appended: Array<{ incidentId: string; event: Record<string, unknown>; actor: string }> = [];
  const append =
    opts.appendImpl ??
    jest.fn(async (_slug: string, incidentId: string, event: Record<string, unknown>, actor: string) => {
      appended.push({ incidentId, event, actor });
    });

  const prisma = {
    organization: {
      findMany: jest.fn(async () => opts.orgs ?? [{ id: 'tenant-1', slug: 'acme' }]),
    },
    // withTenant is stubbed by the mock below; the callback receives this.
    timelineEvent: { findMany: jest.fn(async () => opts.markers ?? []) },
    $transaction: undefined,
  };

  const incidents = {
    getTimeline: jest.fn(async (_slug: string, id: string) => opts.timelines[id] ?? []),
    appendEvent: append,
  };

  const svc = new ProvisionalSweepService(
      { runsBackgroundRole: () => true } as unknown as AppConfigService,     prisma as never,
    incidents as never,
  );
  return { svc, prisma, incidents, appended, append };
}

// `withTenant` opens a real transaction; here it just hands the callback the
// stub client, which is exactly the contract the sweep depends on.
jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(async (prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn(prisma),
  ),
}));

describe('hasSecondSignal (pure)', () => {
  it('the three seeding events can never self-corroborate', () => {
    expect(hasSecondSignal(SEEDED, 2)).toBe(false);
  });

  it('any later event by anyone else is a second signal', () => {
    expect(
      hasSecondSignal([...SEEDED, { seq: 3, type: 'edge.participant.joined', actorId: 'user-2' }], 2),
    ).toBe(true);
  });

  it('does not count the sweep’s own writes — otherwise one archive would look like corroboration for the next', () => {
    expect(
      hasSecondSignal(
        [...SEEDED, { seq: 3, type: 'status.changed', actorId: PROVISIONAL_SWEEP_ACTOR }],
        2,
      ),
    ).toBe(false);
  });

  it('counts an event of a type nobody has invented yet — the rule is blunt on purpose', () => {
    expect(hasSecondSignal([...SEEDED, { seq: 3, type: 'some.future.event', actorId: 'x' }], 2)).toBe(
      true,
    );
  });

  // --- self-corroboration (review round 2, blocking #2) ---------------------
  //
  // `attach()` calls `EdgeService.join()` on EVERY attach, including the
  // own-open-provisional path, and that append is authored by the declarer. So
  // without excluding them, an engineer who re-declares the same category
  // re-joins their own room and corroborates it permanently — the room never
  // self-archives even though nobody else ever looked at it.

  it('does not count the declarer’s own re-join — that is one person, not two', () => {
    expect(
      hasSecondSignal(
        [...SEEDED, { seq: 3, type: 'edge.participant.joined', actorId: 'user-1' }],
        2,
        'user-1',
      ),
    ).toBe(false);
  });

  it('still counts a DIFFERENT engineer joining the same room', () => {
    expect(
      hasSecondSignal(
        [...SEEDED, { seq: 3, type: 'edge.participant.joined', actorId: 'user-2' }],
        2,
        'user-1',
      ),
    ).toBe(true);
  });

  it('counts a later event by someone else even when the declarer also re-joined', () => {
    expect(
      hasSecondSignal(
        [
          ...SEEDED,
          { seq: 3, type: 'edge.participant.joined', actorId: 'user-1' },
          { seq: 4, type: 'chat.message', actorId: 'user-9' },
        ],
        2,
        'user-1',
      ),
    ).toBe(true);
  });

  it('falls back to the laxer sweep-actor-only rule when the marker predates `declaredBy`', () => {
    // Erring toward LEAVING a room open is the safe direction for a missing
    // field: it never closes a room on the strength of something the payload
    // did not actually say.
    expect(
      hasSecondSignal(
        [...SEEDED, { seq: 3, type: 'edge.participant.joined', actorId: 'user-1' }],
        2,
      ),
    ).toBe(true);
  });
});

describe('provisional payload + title', () => {
  it('stamps the deadline into the event so every replica agrees without a shared clock', () => {
    const p = provisionalPayload(
      { category: 'database', entityHints: ['orders-db'], startedAt: NOW.toISOString() },
      'user-1',
      NOW,
    );
    expect(p.provisionalUntil).toBe(new Date(NOW.getTime() + PROVISIONAL_GRACE_MS).toISOString());
    expect(p).toMatchObject({ provisional: true, category: 'database', declaredBy: 'user-1' });
  });

  it('says "Provisional" in the title, where a human scanning the incident list will see it', () => {
    const t = provisionalTitle({
      category: 'kubernetes',
      entityHints: ['payments-api'],
      startedAt: NOW.toISOString(),
    });
    expect(t).toContain('Provisional');
    expect(t).toContain('payments-api');
  });

  it('is still readable when the intent named nothing', () => {
    expect(
      provisionalTitle({ category: 'logs', entityHints: [], startedAt: NOW.toISOString() }),
    ).toBe('Provisional: logs investigation (unspecified target)');
  });
});

describe('ProvisionalSweepService', () => {
  it('archives an expired, uncorroborated incident with the generic status.changed event', async () => {
    const { svc, appended } = harness({
      markers: [{ incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: EXPIRED } }],
      timelines: { 'inc-1': SEEDED },
    });

    await svc.sweep(NOW);

    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({
      incidentId: 'inc-1',
      actor: PROVISIONAL_SWEEP_ACTOR,
      event: {
        type: 'status.changed',
        expectedSeq: 3,
        payload: { status: 'archived', reason: PROVISIONAL_EXPIRED_REASON },
      },
    });
  });

  it('leaves a CORROBORATED incident open — the criterion the whole feature turns on', async () => {
    const { svc, appended } = harness({
      markers: [{ incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: EXPIRED } }],
      timelines: {
        'inc-1': [...SEEDED, { seq: 3, type: 'edge.participant.joined', actorId: 'user-2' }],
      },
    });

    await svc.sweep(NOW);
    expect(appended).toHaveLength(0);
  });

  it('leaves an incident still inside its grace window alone', async () => {
    const { svc, appended } = harness({
      markers: [{ incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: FUTURE } }],
      timelines: { 'inc-1': SEEDED },
    });

    await svc.sweep(NOW);
    expect(appended).toHaveLength(0);
  });

  it('is idempotent: an already-archived incident is not archived twice', async () => {
    const { svc, appended } = harness({
      markers: [{ incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: EXPIRED } }],
      timelines: {
        'inc-1': [
          ...SEEDED,
          { seq: 3, type: 'status.changed', actorId: PROVISIONAL_SWEEP_ACTOR, payload: { status: 'archived' } },
        ],
      },
    });

    await svc.sweep(NOW);
    expect(appended).toHaveLength(0);
  });

  it('re-reads after a lost concurrency race, and does NOT archive if the winner’s event corroborates', async () => {
    // Replica B appended a real event at seq 3 while this sweep was deciding.
    // The ConflictException sends us back through the re-read, which must now
    // see corroboration and stand down — not retry the archive at seq 4.
    let timeline = [...SEEDED];
    const append = jest.fn(async () => {
      timeline = [...SEEDED, { seq: 3, type: 'chat.message', actorId: 'user-2', payload: {} }];
      throw new ConflictException('seq taken');
    });
    const incidents = {
      getTimeline: jest.fn(async () => timeline),
      appendEvent: append,
    };
    const prisma = {
      organization: { findMany: jest.fn(async () => [{ id: 't', slug: 'acme' }]) },
      timelineEvent: {
        findMany: jest.fn(async () => [
          { incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: EXPIRED } },
        ]),
      },
    };
    const svc = new ProvisionalSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma as never, incidents as never);

    await svc.sweep(NOW);

    expect(append).toHaveBeenCalledTimes(1); // tried once, then stood down
    expect(incidents.getTimeline).toHaveBeenCalledTimes(2); // re-read after the conflict
  });

  it('never archives on an unparseable or missing deadline', async () => {
    const { svc, appended } = harness({
      markers: [
        { incidentId: 'inc-bad', seq: 2, payload: { provisionalUntil: 'not-a-date' } },
        { incidentId: 'inc-missing', seq: 2, payload: {} },
      ],
      timelines: { 'inc-bad': SEEDED, 'inc-missing': SEEDED },
    });

    await svc.sweep(NOW);
    expect(appended).toHaveLength(0);
  });

  it('discovery is NOT filtered by edgeAutoAttachEnabled', async () => {
    // Filtering on the flag stranded every provisional incident belonging to an
    // organization that turned the feature off mid-grace-window; see the
    // behavioural regression below for why that is unrecoverable.
    const { svc, prisma } = harness({ markers: [], timelines: {} });
    await svc.sweep(NOW);
    const args = (
      prisma.organization.findMany.mock.calls[0] as unknown as unknown[]
    )?.[0] as Record<string, unknown> | undefined;
    expect(args?.['where']).toBeUndefined();
  });

  it('archives a provisional incident whose org disabled the feature mid-window', async () => {
    // The stranding bug, stated as a behaviour: the flag is off at sweep time
    // (an admin flipped it after the room was opened) and the room is still
    // expired, uncorroborated, and open. Nothing else ever clears the marker,
    // so if this sweep skips the org the incident is open forever.
    const { svc, appended } = harness({
      orgs: [{ id: 'tenant-off', slug: 'opted-out' }],
      markers: [
        { incidentId: 'inc-stranded', seq: 2, payload: { provisionalUntil: EXPIRED } },
      ],
      timelines: { 'inc-stranded': SEEDED },
    });

    await svc.sweep(NOW);

    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({
      incidentId: 'inc-stranded',
      event: expect.objectContaining({ type: 'status.changed' }),
    });
  });

  it('skips markers whose incident is already archived', async () => {
    const { svc, prisma } = harness({ markers: [], timelines: {} });
    await svc.sweep(NOW);
    const args = (
      prisma.timelineEvent.findMany.mock.calls[0] as unknown as unknown[]
    )?.[0] as Record<string, unknown> | undefined;
    // Markers are never cleared, so an unfiltered window fills with archived
    // rooms and starves the still-pending ones out of SWEEP_LIMIT.
    expect(args?.['where']).toMatchObject({ incident: expect.anything() });
    expect(args?.['orderBy']).toEqual({ occurredAt: 'asc' });
  });

  it('one incident’s failure does not abort the rest of its organization', async () => {
    const incidents = {
      getTimeline: jest.fn(async (_s: string, id: string) => {
        if (id === 'inc-bad') throw new Error('this one is unreadable');
        return SEEDED;
      }),
      appendEvent: jest.fn(async () => undefined),
    };
    const prisma = {
      organization: { findMany: jest.fn(async () => [{ id: 't1', slug: 'one' }]) },
      timelineEvent: {
        findMany: jest.fn(async () => [
          { incidentId: 'inc-bad', seq: 2, payload: { provisionalUntil: EXPIRED } },
          { incidentId: 'inc-good', seq: 2, payload: { provisionalUntil: EXPIRED } },
        ]),
      },
    };
    const svc = new ProvisionalSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma as never, incidents as never);

    await expect(svc.sweep(NOW)).resolves.toBeUndefined();
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1); // inc-good still archived
  });

  it('one organization’s failure does not abort the rest of the sweep', async () => {
    const timelines: Record<string, Array<Record<string, unknown>>> = { 'inc-2': SEEDED };
    const incidents = {
      getTimeline: jest.fn(async (_s: string, id: string) => {
        if (id === 'inc-1') throw new Error('tenant 1 is having a bad day');
        return timelines[id] ?? [];
      }),
      appendEvent: jest.fn(async () => undefined),
    };
    const prisma = {
      organization: {
        findMany: jest.fn(async () => [
          { id: 't1', slug: 'one' },
          { id: 't2', slug: 'two' },
        ]),
      },
      timelineEvent: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ incidentId: 'inc-1', seq: 2, payload: { provisionalUntil: EXPIRED } }])
          .mockResolvedValueOnce([{ incidentId: 'inc-2', seq: 2, payload: { provisionalUntil: EXPIRED } }]),
      },
    };
    const svc = new ProvisionalSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma as never, incidents as never);

    await expect(svc.sweep(NOW)).resolves.toBeUndefined();
    expect(incidents.appendEvent).toHaveBeenCalledTimes(1); // org two still swept
  });

  it('does nothing at all when there is no organization to sweep', async () => {
    const { svc, prisma, appended } = harness({ orgs: [], markers: [], timelines: {} });
    await svc.sweep(NOW);
    expect(appended).toHaveLength(0);
    expect(prisma.timelineEvent.findMany).not.toHaveBeenCalled();
  });
});
