// opsgenie-link.spec.ts — task #385 (story #207, tasks.md T009).
//
// The three things worth proving about an index that decides "open a new war
// room or attach to an existing one", none of which need a database:
//
//   * a miss is a miss — an unknown alert id and ANOTHER TENANT'S alert id are
//     the same `null`, because the tenant is part of the lookup key rather than
//     a filter over a wider read;
//   * `createLink` composes into the caller's transaction when it is given one,
//     and opens its own tenant-scoped transaction when it is not — the open path
//     must not be able to commit a link for an incident that rolled back;
//   * "open" is the fold over the timeline that the rest of the platform already
//     uses, not a second definition, and an incident this tenant cannot see is
//     never open (attach-to-nothing is the safe direction);
//   * `relinkAlert` is a COMPARE-AND-SWAP, so of two overlapping re-fire
//     deliveries exactly one commits — the loser is refused rather than allowed
//     to overwrite the winner's link and orphan the room it just opened.

import {
  OpsgenieLinkConflictError,
  OpsgenieLinkService,
} from './opsgenie-link.service';

// Real UUIDs: `withTenant` asserts the shape, which is part of the isolation
// guard rail this service rides on.
const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const INCIDENT = '33333333-3333-4333-8333-333333333333';

const ALERT = 'a1b2c3d4-0000-0000-0000-00000000abcd';

interface Row {
  id: string;
  tenantId: string;
  opsgenieAlertId: string;
  incidentId: string;
  createdAt: Date;
}

/**
 * A stand-in for the tenant-scoped transaction client. It stores link rows under
 * the SAME compound key the schema's `@@unique([tenantId, opsgenieAlertId])`
 * enforces, so a cross-tenant read misses here for the same reason it misses in
 * Postgres.
 */
function fakeTx(seed: {
  links?: Row[];
  incidents?: Array<{ id: string; tenantId: string }>;
  events?: Array<{
    incidentId: string;
    tenantId: string;
    seq: number;
    type: string;
    payload: unknown;
  }>;
} = {}) {
  const links = [...(seed.links ?? [])];
  const incidents = seed.incidents ?? [];
  const events = seed.events ?? [];

  return {
    links,
    executeRawCalls: 0,
    $executeRaw: jest.fn(async () => 1),
    opsgenieAlertLink: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            tenantId_opsgenieAlertId: {
              tenantId: string;
              opsgenieAlertId: string;
            };
          };
        }) => {
          const key = where.tenantId_opsgenieAlertId;
          return (
            links.find(
              (l) =>
                l.tenantId === key.tenantId &&
                l.opsgenieAlertId === key.opsgenieAlertId,
            ) ?? null
          );
        },
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            tenantId: string;
            opsgenieAlertId: string;
            incidentId: string;
          };
        }) => {
          const clash = links.find(
            (l) =>
              l.tenantId === data.tenantId &&
              l.opsgenieAlertId === data.opsgenieAlertId,
          );
          if (clash) {
            // Stands in for the unique-constraint violation the schema raises.
            throw new Error('Unique constraint failed');
          }
          const row: Row = {
            id: `link-${links.length + 1}`,
            createdAt: new Date('2026-08-08T00:00:00Z'),
            ...data,
          };
          links.push(row);
          return row;
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: {
            tenantId: string;
            opsgenieAlertId: string;
            incidentId: string;
          };
          data: { incidentId: string };
        }) => {
          // The whole predicate, `incidentId` included — this stub answers
          // `{count: 0}` for a stale expected value for the same reason Postgres
          // does: the `WHERE` no longer matches the row.
          const matched = links.filter(
            (l) =>
              l.tenantId === where.tenantId &&
              l.opsgenieAlertId === where.opsgenieAlertId &&
              l.incidentId === where.incidentId,
          );
          for (const row of matched) row.incidentId = data.incidentId;
          return { count: matched.length };
        },
      ),
    },
    incident: {
      findFirst: jest.fn(
        async ({ where }: { where: { id: string; tenantId: string } }) =>
          incidents.find(
            (i) => i.id === where.id && i.tenantId === where.tenantId,
          ) ?? null,
      ),
    },
    timelineEvent: {
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: { incidentId: string; tenantId: string };
        }) =>
          events
            .filter(
              (e) =>
                e.incidentId === where.incidentId &&
                e.tenantId === where.tenantId,
            )
            .sort((a, b) => a.seq - b.seq)
            .map((e) => ({ type: e.type, payload: e.payload })),
      ),
    },
  };
}

/** A `PrismaService` stand-in whose `$transaction` hands back `tx`. */
function fakePrisma(tx: ReturnType<typeof fakeTx>) {
  return {
    $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
  };
}

function serviceOver(tx: ReturnType<typeof fakeTx>) {
  const prisma = fakePrisma(tx);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { service: new OpsgenieLinkService(prisma as any), prisma };
}

const link = (over: Partial<Row> = {}): Row => ({
  id: 'link-0',
  tenantId: TENANT,
  opsgenieAlertId: ALERT,
  incidentId: INCIDENT,
  createdAt: new Date('2026-08-07T00:00:00Z'),
  ...over,
});

describe('OpsgenieLinkService.findLink', () => {
  it('returns null for an alert id this tenant has never seen', async () => {
    const tx = fakeTx();
    const { service } = serviceOver(tx);

    await expect(service.findLink(TENANT, ALERT)).resolves.toBeNull();
  });

  it('returns the row for a known (tenant, alert) pair', async () => {
    const tx = fakeTx({ links: [link()] });
    const { service } = serviceOver(tx);

    await expect(service.findLink(TENANT, ALERT)).resolves.toMatchObject({
      tenantId: TENANT,
      opsgenieAlertId: ALERT,
      incidentId: INCIDENT,
    });
  });

  it("never reads another tenant's link, even with the exact alert id", async () => {
    // Opsgenie alert ids are not secret — they are visible in alert URLs — so
    // this is the case an organization with a valid secret of its OWN could
    // otherwise use to learn which room another organization's alert opened.
    const tx = fakeTx({ links: [link({ tenantId: OTHER_TENANT })] });
    const { service } = serviceOver(tx);

    await expect(service.findLink(TENANT, ALERT)).resolves.toBeNull();
  });

  it('opens its own tenant-scoped transaction when given none', async () => {
    const tx = fakeTx();
    const { service, prisma } = serviceOver(tx);

    await service.findLink(TENANT, ALERT);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // `withTenant` sets the RLS GUC before touching a table.
    expect(tx.$executeRaw).toHaveBeenCalled();
  });
});

describe('OpsgenieLinkService.createLink', () => {
  it('writes the link and returns it', async () => {
    const tx = fakeTx();
    const { service } = serviceOver(tx);

    const created = await service.createLink(TENANT, ALERT, INCIDENT);

    expect(created).toMatchObject({
      tenantId: TENANT,
      opsgenieAlertId: ALERT,
      incidentId: INCIDENT,
    });
    await expect(service.findLink(TENANT, ALERT)).resolves.toMatchObject({
      incidentId: INCIDENT,
    });
  });

  it("composes into the caller's transaction, opening none of its own", async () => {
    // The open path creates the link in the SAME transaction as the incident it
    // points at. A second transaction here would let the link commit while the
    // incident rolled back, leaving every later Create attaching to a room that
    // does not exist.
    const tx = fakeTx();
    const { service, prisma } = serviceOver(tx);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await service.createLink(TENANT, ALERT, INCIDENT, tx as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.opsgenieAlertLink.create).toHaveBeenCalledTimes(1);
  });

  it('lets the unique constraint settle a racing second Create', async () => {
    const tx = fakeTx({ links: [link()] });
    const { service } = serviceOver(tx);

    await expect(
      service.createLink(TENANT, ALERT, INCIDENT),
    ).rejects.toThrow(/Unique constraint/);
    expect(tx.links).toHaveLength(1);
  });
});

describe('OpsgenieLinkService.relinkAlert', () => {
  const REOPENED = '44444444-4444-4444-8444-444444444444';
  const RACED = '55555555-5555-4555-8555-555555555555';

  it('re-points an existing link at the newly opened incident', async () => {
    // The alert fired again after its room was resolved. Without this, the id
    // stays pinned to a closed incident and EVERY later Create opens another
    // room — an incident storm on a re-firing alert.
    const tx = fakeTx({ links: [link()] });
    const { service } = serviceOver(tx);

    await service.relinkAlert(TENANT, ALERT, REOPENED, INCIDENT);

    await expect(service.findLink(TENANT, ALERT)).resolves.toMatchObject({
      incidentId: REOPENED,
    });
    // Re-pointed, not duplicated: `@@unique([tenantId, opsgenieAlertId])`
    // permits exactly one row per alert.
    expect(tx.links).toHaveLength(1);
  });

  it("composes into the caller's transaction, opening none of its own", async () => {
    // Same reason `createLink` must: the re-point has to commit with the new
    // incident or not at all, or the link outlives a rolled-back room.
    const tx = fakeTx({ links: [link()] });
    const { service, prisma } = serviceOver(tx);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await service.relinkAlert(TENANT, ALERT, REOPENED, INCIDENT, tx as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.opsgenieAlertLink.updateMany).toHaveBeenCalledTimes(1);
  });

  it("addresses no row in another tenant's namespace", async () => {
    const tx = fakeTx({ links: [link()] });
    const { service } = serviceOver(tx);

    await expect(
      service.relinkAlert(OTHER_TENANT, ALERT, REOPENED, INCIDENT),
    ).rejects.toBeInstanceOf(OpsgenieLinkConflictError);
    // The victim's link is untouched — the predicate carries the tenant, so
    // another tenant naming this alert id addresses nothing at all.
    await expect(service.findLink(TENANT, ALERT)).resolves.toMatchObject({
      incidentId: INCIDENT,
    });
  });

  it('swaps ONLY while the link still points where the caller read it', async () => {
    // The concurrent re-fire, as the losing request sees it. Delivery A has
    // already re-pointed the row at its own new incident and committed; B is
    // still holding the value it read a moment ago. An unconditional UPDATE
    // here would match, overwrite, and answer 202 — leaving A's war room open,
    // linked to nothing, and invisible to every later de-dup check, because all
    // of them key off this one row.
    const tx = fakeTx({ links: [link({ incidentId: RACED })] });
    const { service } = serviceOver(tx);

    await expect(
      service.relinkAlert(TENANT, ALERT, REOPENED, INCIDENT),
    ).rejects.toBeInstanceOf(OpsgenieLinkConflictError);

    // The winner's link survives untouched. The loser's throw rolls its own
    // transaction back — the incident it created included — and becomes the
    // contract's 503, so Opsgenie retries and the retry attaches to the winner.
    await expect(service.findLink(TENANT, ALERT)).resolves.toMatchObject({
      incidentId: RACED,
    });
    expect(tx.links).toHaveLength(1);
  });

  it('refuses a link that vanished between the read and the write', async () => {
    // Same failure direction as the race, from the other cause: nothing to
    // re-point means the caller must not commit an incident this index will
    // never name.
    const tx = fakeTx();
    const { service } = serviceOver(tx);

    await expect(
      service.relinkAlert(TENANT, ALERT, REOPENED, INCIDENT),
    ).rejects.toBeInstanceOf(OpsgenieLinkConflictError);
    expect(tx.links).toHaveLength(0);
  });
});

describe('OpsgenieLinkService.isIncidentOpen', () => {
  const incidents = [{ id: INCIDENT, tenantId: TENANT }];
  const event = (seq: number, type: string, payload: unknown = {}) => ({
    incidentId: INCIDENT,
    tenantId: TENANT,
    seq,
    type,
    payload,
  });

  it('is open for a trigger-created incident that has no status event yet', async () => {
    // The trigger gateway never appends `incident.opened`; the projection folds
    // `incident.triggered` to status `open`. "No status yet" must not read as
    // closed, or every Opsgenie follow-up would open a duplicate room.
    const tx = fakeTx({
      incidents,
      events: [event(0, 'incident.triggered', { title: 'Checkout 5xx' })],
    });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(true);
  });

  it('is open while the latest status is a working one', async () => {
    const tx = fakeTx({
      incidents,
      events: [
        event(0, 'incident.triggered', { title: 'Checkout 5xx' }),
        event(1, 'status.changed', { status: 'investigating' }),
      ],
    });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(true);
  });

  it('is closed once the latest status is terminal', async () => {
    const tx = fakeTx({
      incidents,
      events: [
        event(0, 'incident.triggered', { title: 'Checkout 5xx' }),
        event(1, 'status.changed', { status: 'resolved' }),
      ],
    });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(false);
  });

  it('folds by seq, so a re-opened incident is open again', async () => {
    const tx = fakeTx({
      incidents,
      events: [
        event(2, 'status.changed', { status: 'investigating' }),
        event(0, 'incident.triggered', { title: 'Checkout 5xx' }),
        event(1, 'status.changed', { status: 'resolved' }),
      ],
    });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(true);
  });

  it('is not open for an incident this tenant cannot see', async () => {
    const tx = fakeTx({
      incidents: [{ id: INCIDENT, tenantId: OTHER_TENANT }],
      events: [event(0, 'incident.triggered')],
    });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(false);
    // Not open AND not read: the timeline is never touched for an incident the
    // tenant predicate already refused.
    expect(tx.timelineEvent.findMany).not.toHaveBeenCalled();
  });

  it('is not open for an incident that does not exist at all', async () => {
    const tx = fakeTx({ incidents: [] });
    const { service } = serviceOver(tx);

    await expect(service.isIncidentOpen(TENANT, INCIDENT)).resolves.toBe(false);
  });
});
