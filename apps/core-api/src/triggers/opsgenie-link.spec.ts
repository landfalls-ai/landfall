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
  const events = [...(seed.events ?? [])];

  return {
    links,
    // Exposed so `serviceOver`'s `appendSystemEvent` can put what it appended
    // BACK on the timeline this client reads. Without that the fake would let a
    // redelivery pass every time — the second delivery would read a timeline
    // that never learned about the first — and #398's whole guarantee would be
    // untestable without a database.
    events,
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
            .map((e) => ({ seq: e.seq, type: e.type, payload: e.payload })),
      ),
      // REFUSES TO ANSWER, deliberately (task #398). `recordAction` used to
      // read `MAX(seq)` through this aggregate and would now have to read the
      // timeline a SECOND time to recognize a redelivery; both answers come out
      // of the one `findMany` above instead. A stub that quietly worked would
      // let that second round-trip back in without a test noticing, which is
      // precisely what FR-011's "no additional round-trip" forbids.
      aggregate: jest.fn(async () => {
        throw new Error(
          'timelineEvent.aggregate: the Opsgenie append path reads the ' +
            'timeline once, via findMany — see task #398 (FR-011).',
        );
      }),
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
  // The ONE write seam this service has. Stubbing it rather than a Prisma
  // `create` is deliberate: it is what proves `recordAction` appends through
  // `IncidentsService` — the shared, audited, projection-aware append — instead
  // of inserting a timeline row of its own behind the platform's back.
  // Typed to the real `appendSystemEvent` signature rather than `jest.fn()`, so
  // the assertions below read the arguments as themselves instead of casting a
  // structureless array — a cast would keep passing if the call shape changed.
  const appendSystemEvent = jest.fn(
    async (
      _slug: string,
      incidentId: string,
      dto: {
        type: string;
        expectedSeq: number;
        payload: Record<string, unknown>;
      },
      _actorId: string,
    ): Promise<unknown> => {
      // A successful append lands on the timeline, exactly as the real one
      // does — so the NEXT delivery reads a timeline that already carries it.
      tx.events.push({
        incidentId,
        tenantId: TENANT,
        seq: dto.expectedSeq,
        type: dto.type,
        payload: dto.payload,
      });
      return {};
    },
  );
  const incidents = { appendSystemEvent };
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    service: new OpsgenieLinkService(prisma as any, incidents as any),
    prisma,
    appendSystemEvent,
  };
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

// ─── recordAction (T020 / issue #396) ────────────────────────────────────────
//
// US2's write. Four things are worth proving without a database, and they are
// the four ways this specific method goes wrong:
//
//   * the RIGHT event for the action, never the other one and never both — the
//     one requirement a reader of the timeline cannot recover from if it is
//     wrong, since `opsgenie.alert.closed` on an acknowledged alert is a
//     plausible-looking lie;
//   * a link MISS writes NOTHING — not a timeline event, not a partial one
//     (FR-007). A `recorded` answer for an append that did not happen would
//     tell Opsgenie the fact is on the timeline when it is not;
//   * it never touches the incident's own status (FR-008), which here means it
//     appends exactly one event and that event is one of the two;
//   * the tenant is part of the lookup, so another tenant's alert id is a miss
//     rather than a cross-tenant write.
describe('OpsgenieLinkService.recordAction', () => {
  const ORG = { id: TENANT, slug: 'acme' };
  const ACTION_AT = '2026-08-09T10:15:00.000Z';
  const event = (seq: number, type: string, payload: unknown = {}) => ({
    incidentId: INCIDENT,
    tenantId: TENANT,
    seq,
    type,
    payload,
  });

  it.each([
    ['Acknowledge', 'opsgenie.alert.acknowledged'] as const,
    ['Close', 'opsgenie.alert.closed'] as const,
  ])('appends %s as %s on a linked alert', async (_action, eventType) => {
    const tx = fakeTx({
      links: [link()],
      incidents: [{ id: INCIDENT, tenantId: TENANT }],
      events: [event(0, 'incident.triggered')],
    });
    const { service, appendSystemEvent } = serviceOver(tx);

    await expect(
      service.recordAction(ORG, ALERT, eventType, ACTION_AT),
    ).resolves.toEqual({ outcome: 'recorded', incidentId: INCIDENT });

    // Exactly one append, of exactly this type. "Never both" is the assertion
    // the call count carries; "never the other one" is the type.
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
    const [slug, incidentId, dto, actorId] = appendSystemEvent.mock.calls[0];
    expect(slug).toBe('acme');
    expect(incidentId).toBe(INCIDENT);
    expect(dto.type).toBe(eventType);
    expect(actorId).toBe('opsgenie');
    // The frozen `OpsgenieAlertActionPayloadSchema` shape, exactly — no extra
    // keys smuggled into a merged contract.
    expect(dto.payload).toEqual({
      opsgenieAlertId: ALERT,
      actionAt: ACTION_AT,
    });
  });

  it('appends Opsgenie’s own actionAt, never a clock read of its own', async () => {
    // The property #398's redelivery de-dup rests on, seen from the other side:
    // two DISTINCT acknowledgements of a flapping alert must each carry the
    // stamp they were delivered with. A `new Date()` here would make both say
    // "now", which is both a lie about when it happened and — since the de-dup
    // key is `(alertId, actionAt)` — a coin toss over whether the second is
    // kept at all.
    const LATER = '2026-08-09T11:47:00.000Z';
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);

    await service.recordAction(
      ORG,
      ALERT,
      'opsgenie.alert.acknowledged',
      ACTION_AT,
    );
    await service.recordAction(
      ORG,
      ALERT,
      'opsgenie.alert.acknowledged',
      LATER,
    );

    const stamps = appendSystemEvent.mock.calls.map(
      (c) => c[2].payload.actionAt,
    );
    expect(stamps).toEqual([ACTION_AT, LATER]);
  });

  it('writes NOTHING for an alert with no link (FR-007)', async () => {
    const tx = fakeTx({ links: [] });
    const { service, appendSystemEvent } = serviceOver(tx);

    await expect(
      service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT),
    ).resolves.toEqual({ outcome: 'ignored' });
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('is a miss — not a cross-tenant write — for another tenant’s alert id', async () => {
    // Opsgenie alert ids sit in alert URLs and are not secret, so this is the
    // path an organization holding a valid secret for its OWN connection would
    // take to append to someone else's room.
    const tx = fakeTx({ links: [link({ tenantId: OTHER_TENANT })] });
    const { service, appendSystemEvent } = serviceOver(tx);

    await expect(
      service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT),
    ).resolves.toEqual({ outcome: 'ignored' });
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('records on a linked room even after it was resolved', async () => {
    // Deliberately NOT gated on `isIncidentOpen`, unlike the Create path: an
    // Acknowledge arriving after a human resolved the room is still a true fact
    // about that alert, and dropping it would lose the record of an alert that
    // kept firing after someone declared it handled.
    const tx = fakeTx({
      links: [link()],
      incidents: [{ id: INCIDENT, tenantId: TENANT }],
      events: [event(0, 'incident.triggered'), event(1, 'status.changed')],
    });
    const { service, appendSystemEvent } = serviceOver(tx);

    await expect(
      service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT),
    ).resolves.toEqual({ outcome: 'recorded', incidentId: INCIDENT });
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('appends after the incident’s last event, not over it', async () => {
    const tx = fakeTx({
      links: [link()],
      incidents: [{ id: INCIDENT, tenantId: TENANT }],
      events: [event(0, 'incident.triggered'), event(1, 'severity.proposed')],
    });
    const { service, appendSystemEvent } = serviceOver(tx);

    await service.recordAction(
      ORG,
      ALERT,
      'opsgenie.alert.acknowledged',
      ACTION_AT,
    );

    expect(appendSystemEvent.mock.calls[0][2].expectedSeq).toBe(2);
  });

  it('retries the optimistic-concurrency conflict a concurrent writer causes', async () => {
    // An Acknowledge and a Close seconds apart legitimately compute the same
    // next seq. Letting the loser's conflict escape would answer 503 for a
    // delivery that was authentic and processable — and Opsgenie retries a
    // non-2xx with backoff before disabling the integration outright.
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);
    appendSystemEvent
      .mockRejectedValueOnce(new Error('expectedSeq stale (7)'))
      .mockResolvedValueOnce({});

    await expect(
      service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT),
    ).resolves.toEqual({ outcome: 'recorded', incidentId: INCIDENT });
    expect(appendSystemEvent).toHaveBeenCalledTimes(2);
  });

  // ─── T021a / #398: redelivery is idempotent (FR-011) ──────────────────────
  //
  // Opsgenie retries any delivery it did not see a 2xx for, so "the same
  // Acknowledge arrives twice" is ordinary traffic rather than an edge case.
  // What must NOT happen is a second event: a timeline saying an alert was
  // acknowledged twice, at the same instant, by the same actor, is a false
  // record of what Opsgenie did — and the postmortem reads that timeline.
  describe('redelivery (task #398, FR-011)', () => {
    it.each([
      ['Acknowledge', 'opsgenie.alert.acknowledged'] as const,
      ['Close', 'opsgenie.alert.closed'] as const,
    ])(
      'a redelivered %s appends nothing the second time, and still succeeds',
      async (_action, eventType) => {
        const tx = fakeTx({
          links: [link()],
          incidents: [{ id: INCIDENT, tenantId: TENANT }],
          events: [event(0, 'incident.triggered')],
        });
        const { service, appendSystemEvent } = serviceOver(tx);

        const first = await service.recordAction(
          ORG,
          ALERT,
          eventType,
          ACTION_AT,
        );
        const second = await service.recordAction(
          ORG,
          ALERT,
          eventType,
          ACTION_AT,
        );

        // Idempotent SUCCESS, not an error: an error would make Opsgenie retry
        // a delivery there is nothing left to do with.
        expect(first).toEqual({ outcome: 'recorded', incidentId: INCIDENT });
        expect(second).toEqual(first);
        expect(appendSystemEvent).toHaveBeenCalledTimes(1);
      },
    );

    it('does not let an Acknowledge suppress the Close that follows it', async () => {
      // Both actions can legitimately carry the same `actionAt` — an alert
      // acknowledged and closed in one gesture. The de-dup key includes the
      // event type precisely so the second is not read as a re-delivery of the
      // first, which would lose the fact that the alert closed at all.
      const tx = fakeTx({ links: [link()] });
      const { service, appendSystemEvent } = serviceOver(tx);

      await service.recordAction(
        ORG,
        ALERT,
        'opsgenie.alert.acknowledged',
        ACTION_AT,
      );
      await service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT);

      expect(appendSystemEvent).toHaveBeenCalledTimes(2);
      expect(appendSystemEvent.mock.calls.map((c) => c[2].type)).toEqual([
        'opsgenie.alert.acknowledged',
        'opsgenie.alert.closed',
      ]);
    });

    it('keeps a genuinely later acknowledgement of the same alert', async () => {
      // A flapping alert acknowledged twice is two facts, not one repeated —
      // and `actionAt` is what tells them apart.
      const tx = fakeTx({ links: [link()] });
      const { service, appendSystemEvent } = serviceOver(tx);

      await service.recordAction(
        ORG,
        ALERT,
        'opsgenie.alert.acknowledged',
        ACTION_AT,
      );
      await service.recordAction(
        ORG,
        ALERT,
        'opsgenie.alert.acknowledged',
        '2026-08-09T12:00:00.000Z',
      );

      expect(appendSystemEvent).toHaveBeenCalledTimes(2);
    });

    it('does not read a DIFFERENT alert’s action as a redelivery of this one', async () => {
      // One room can carry two linked alerts' events over its life. Keying on
      // `actionAt` alone would let a coincident timestamp swallow a real one.
      const tx = fakeTx({
        links: [link()],
        events: [
          event(0, 'incident.triggered'),
          event(1, 'opsgenie.alert.acknowledged', {
            opsgenieAlertId: 'some-other-alert',
            actionAt: ACTION_AT,
          }),
        ],
      });
      const { service, appendSystemEvent } = serviceOver(tx);

      await service.recordAction(
        ORG,
        ALERT,
        'opsgenie.alert.acknowledged',
        ACTION_AT,
      );

      expect(appendSystemEvent).toHaveBeenCalledTimes(1);
    });

    it('re-checks after losing the seq race, so the retry does not duplicate', async () => {
      // The cross-replica case (Principle III), reduced to one process: two
      // copies of one redelivery both read a timeline without the event, one
      // wins the append, and the loser's retry must see the winner's event —
      // which only works because the check lives INSIDE the retry loop.
      const tx = fakeTx({ links: [link()] });
      const { service, appendSystemEvent } = serviceOver(tx);
      const real = appendSystemEvent.getMockImplementation()!;
      appendSystemEvent.mockImplementationOnce(async (...args) => {
        // The winner's write lands first, then this one is refused.
        await real(...args);
        throw new Error('expectedSeq stale (1)');
      });

      await expect(
        service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT),
      ).resolves.toEqual({ outcome: 'recorded', incidentId: INCIDENT });

      // One rejected attempt, and NO second attempt — the retry read the
      // timeline, found the event already there, and skipped.
      expect(appendSystemEvent).toHaveBeenCalledTimes(1);
    });

    it('reads the timeline ONCE per attempt — no extra round-trip for the check', async () => {
      // FR-011's cost constraint, asserted rather than asserted-in-a-comment.
      // `fakeTx.timelineEvent.aggregate` throws, so a `MAX(seq)` query would
      // fail this outright; this counts the read that remains.
      const tx = fakeTx({ links: [link()] });
      const { service } = serviceOver(tx);

      await service.recordAction(
        ORG,
        ALERT,
        'opsgenie.alert.acknowledged',
        ACTION_AT,
      );

      expect(tx.timelineEvent.findMany).toHaveBeenCalledTimes(1);
      expect(tx.timelineEvent.aggregate).not.toHaveBeenCalled();
    });
  });

  it('propagates a non-conflict failure rather than reporting a false success', async () => {
    // The caller turns this into the contract's 503. Swallowing it would tell
    // Opsgenie the event is on the timeline when it is not, and Opsgenie is the
    // only party that can send it again.
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);
    appendSystemEvent.mockRejectedValue(new Error('database is down'));

    await expect(
      service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT),
    ).rejects.toThrow('database is down');
  });
});
