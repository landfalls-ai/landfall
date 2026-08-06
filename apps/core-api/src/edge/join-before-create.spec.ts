// join-before-create.spec.ts — story #192, task #235.
//
// What is provable ONLY here (and not over HTTP) is ORDER and RESTRAINT: that
// the three resolution steps run in the stated order and stop at the first
// answer, that creating an incident is genuinely the last resort, and that the
// provisional path never starts a diagnosis agent. The integration suite proves
// the paths end-to-end against real Postgres; this proves they cannot be
// reached in the wrong order.
import { JoinBeforeCreateResolver } from './join-before-create.resolver';
import type { ResolvableIntent } from './declared-intent.resolver';
import { EDGE_PROVISIONAL_EVENT, EDGE_INVESTIGATION_SOURCE } from './provisional';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(async (prisma: unknown, _t: string, fn: (tx: unknown) => unknown) => fn(prisma)),
}));

const INPUT: ResolvableIntent = {
  tenantId: 'tenant-1',
  slug: 'acme',
  humanActorId: 'user-1',
  intent: {
    category: 'kubernetes',
    entityHints: ['payments-api'],
    startedAt: '2026-08-04T10:00:00.000Z',
  },
};

function build(opts: {
  incidents?: Array<{ id: string; title: string | null; status: string | null }>;
  events?: Array<{ incidentId: string; type: string; payload: unknown }>;
}) {
  // `$transaction` here is the LOCK-holding transaction `resolve()` wraps the
  // whole decision in, not the candidate read (`withTenant` is mocked above).
  // It runs the callback the way Postgres would once the advisory lock is held.
  const prisma: Record<string, any> = {
    incident: { findMany: jest.fn(async () => opts.incidents ?? []) },
    timelineEvent: { findMany: jest.fn(async () => opts.events ?? []) },
    $executeRaw: jest.fn(async () => 1),
  };
  prisma.$transaction = jest.fn(
    async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  );
  const incidents = { appendSystemEvent: jest.fn(async () => undefined) };
  const edge = { join: jest.fn(async () => ({ agentInstanceId: 'a1' })) };
  const config = { webBaseUrl: 'https://app.example' };
  const triggers = {
    ingestEdgeInvestigation: jest.fn(
      async (_normalized: Record<string, unknown>, _slug: string, _actor: string) => ({
        incidentId: 'inc-new',
      }),
    ),
  };
  const svc = new JoinBeforeCreateResolver(
    prisma as never,
    incidents as never,
    edge as never,
    config as never,
    triggers as never,
  );
  return { svc, prisma, incidents, edge, triggers };
}

describe('JoinBeforeCreateResolver — join before create', () => {
  it('attaches to a matching OPEN incident and creates nothing', async () => {
    const { svc, triggers, edge } = build({
      incidents: [{ id: 'inc-open', title: '5xx spike', status: 'open' }],
      events: [
        {
          incidentId: 'inc-open',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });

    const out = await svc.resolve(INPUT);

    expect(out).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-open',
      workspaceUrl: 'https://app.example/o/acme/incidents/inc-open',
    });
    // The acceptance criterion, stated as an assertion: a matched intent never
    // duplicates an incident.
    expect(triggers.ingestEdgeInvestigation).not.toHaveBeenCalled();
    expect(edge.join).toHaveBeenCalledWith('acme', 'inc-open', 'user-1', expect.any(String));
  });

  it('prefers the incident the declaration NAMES over the declarer’s own unrelated provisional room', async () => {
    // Both would answer, and they disagree. The named entity is the more
    // specific answer and must win: `findOwnOpenProvisional` matches only on
    // (declarer, category) and never reads `entityHints`, so letting it go
    // first routed an engineer who named `payments-api` into their own stale
    // `kubernetes` room while the real `payments-api` incident — the room the
    // whole feature exists to get them into — never learned anyone was on it.
    const { svc } = build({
      incidents: [
        { id: 'inc-mine', title: 'Provisional', status: 'open' },
        { id: 'inc-other', title: 'other', status: 'open' },
      ],
      events: [
        {
          incidentId: 'inc-mine',
          type: EDGE_PROVISIONAL_EVENT,
          payload: { declaredBy: 'user-1', category: 'kubernetes' },
        },
        {
          incidentId: 'inc-other',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });

    const out = await svc.resolve(INPUT);
    expect(out).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-other',
      reason: 'matched-open-incident',
    });
  });

  it('falls back to the declarer’s own provisional room when nothing matches the entity', async () => {
    // The repeat-declaration case, which is what step 2 is FOR: the same person
    // declaring the same category again with nothing recognizable named. It
    // must still converge on their one room rather than opening a second.
    const { svc, triggers } = build({
      incidents: [
        { id: 'inc-mine', title: 'Provisional', status: 'open' },
        { id: 'inc-unrelated', title: 'other', status: 'open' },
      ],
      events: [
        {
          incidentId: 'inc-mine',
          type: EDGE_PROVISIONAL_EVENT,
          payload: { declaredBy: 'user-1', category: 'kubernetes' },
        },
        {
          incidentId: 'inc-unrelated',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'billing-api' } },
        },
      ],
    });

    const out = await svc.resolve({
      ...INPUT,
      intent: { ...INPUT.intent, entityHints: [] },
    });

    expect(out).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-mine',
      reason: 'own-open-provisional',
    });
    expect(triggers.ingestEdgeInvestigation).not.toHaveBeenCalled();
  });

  it('still converges on ONE room when a repeat declaration names a hint the room was never keyed on', async () => {
    // Only the FIRST hint becomes the new room's entity (`entityHints.slice(0,1)`
    // in `openProvisional`), so a later declaration naming only the second hint
    // matches nothing. Step 2 has to catch it, which is why the fix reorders the
    // steps rather than gating step 2 on "no hints at all" — under that narrower
    // version this opens a fresh junk room every time.
    const { svc, triggers } = build({
      incidents: [{ id: 'inc-mine', title: 'Provisional', status: 'open' }],
      events: [
        {
          incidentId: 'inc-mine',
          type: EDGE_PROVISIONAL_EVENT,
          payload: { declaredBy: 'user-1', category: 'kubernetes' },
        },
        {
          incidentId: 'inc-mine',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });

    const out = await svc.resolve({
      ...INPUT,
      intent: { ...INPUT.intent, entityHints: ['checkout-worker'] },
    });

    expect(out).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-mine',
      reason: 'own-open-provisional',
    });
    expect(triggers.ingestEdgeInvestigation).not.toHaveBeenCalled();
  });

  it('opens a provisional incident only when nothing matched, and marks it', async () => {
    const { svc, triggers, incidents } = build({ incidents: [], events: [] });

    const out = await svc.resolve(INPUT);

    expect(out).toMatchObject({ decision: 'open', incidentId: 'inc-new' });
    const normalized = triggers.ingestEdgeInvestigation.mock.calls[0][0];
    expect(normalized['source']).toBe(EDGE_INVESTIGATION_SOURCE);
    expect(normalized['entityHints']).toEqual(['service:payments-api']);
    expect(incidents.appendSystemEvent).toHaveBeenCalledWith(
      'acme',
      'inc-new',
      expect.objectContaining({ type: EDGE_PROVISIONAL_EVENT, expectedSeq: 2 }),
      'user-1',
    );
  });

  it('never attaches to a closed/archived incident — it opens instead', async () => {
    const { svc, triggers } = build({
      incidents: [{ id: 'inc-done', title: 'old', status: 'archived' }],
      events: [
        {
          incidentId: 'inc-done',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });

    const out = await svc.resolve(INPUT);
    expect(out.decision).toBe('open');
    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalled();
  });

  // Every terminal status the rest of the product recognizes, not just the three
  // this file used to hand-roll. `mitigated`/`recovered`/`done` are all settable
  // through the generic append endpoint and all count as finished in
  // `incidents.service.ts` and the org-metrics rollups — a room closed with one
  // of them used to read as "still open" here, so an unrelated declaration got
  // attached into an incident everyone believed was over.
  it.each(['resolved', 'closed', 'mitigated', 'recovered', 'done', 'ARCHIVED'])(
    'never attaches to an incident closed with status %s',
    async (status) => {
      const { svc, triggers } = build({
        incidents: [{ id: 'inc-done', title: 'old', status }],
        events: [
          {
            incidentId: 'inc-done',
            type: 'incident.triggered',
            payload: { entity: { kind: 'service', id: 'payments-api' } },
          },
        ],
      });

      const out = await svc.resolve(INPUT);
      expect(out.decision).toBe('open');
      expect(triggers.ingestEdgeInvestigation).toHaveBeenCalled();
    },
  );

  it('treats an incident with a NULL status as open rather than as a reason to duplicate', async () => {
    // `status` is a read-model column and predates feature 040's repair for
    // trigger-created incidents; a `NOT IN (...)` filter in SQL would silently
    // drop these and open a second room next to a live one.
    const { svc, triggers } = build({
      incidents: [{ id: 'inc-null', title: null, status: null }],
      events: [
        {
          incidentId: 'inc-null',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });

    const out = await svc.resolve(INPUT);
    expect(out).toMatchObject({ decision: 'attach', incidentId: 'inc-null' });
    expect(triggers.ingestEdgeInvestigation).not.toHaveBeenCalled();
  });

  it('a failed edge join still returns the room — a presence hiccup is not a refusal', async () => {
    const { svc, edge } = build({
      incidents: [{ id: 'inc-open', title: 't', status: 'open' }],
      events: [
        {
          incidentId: 'inc-open',
          type: 'incident.triggered',
          payload: { entity: { kind: 'service', id: 'payments-api' } },
        },
      ],
    });
    edge.join.mockRejectedValueOnce(new Error('presence unavailable'));

    const out = await svc.resolve(INPUT);
    expect(out).toMatchObject({ decision: 'attach', incidentId: 'inc-open' });
  });

  it('degrades to `none` — not `open` — if the provisional marker cannot be written', async () => {
    // An unmarked incident is one the sweep will never archive. Reporting it as
    // `open` would hand the member a link to a room the system has lost track of.
    const { svc, incidents } = build({ incidents: [], events: [] });
    incidents.appendSystemEvent.mockRejectedValueOnce(new Error('seq conflict'));

    const out = await svc.resolve(INPUT);
    expect(out).toMatchObject({ decision: 'none', reason: 'provisional-marker-failed' });
  });

  // --- the read-then-write race (review round 1, blocking #1) ---------------
  //
  // `loadCandidates` is a plain read and `openProvisional` an unconditional
  // write in another transaction. Without a lock spanning both, two concurrent
  // declarations for the same person and category each read "nothing matched"
  // and each open a room for one investigation.

  it('holds advisory locks on the entity AND on (declarer, category) across read AND write', async () => {
    const { svc, prisma, triggers } = build({ incidents: [], events: [] });

    await svc.resolve(INPUT);

    expect(prisma.$executeRaw).toHaveBeenCalled();
    const keys = (prisma.$executeRaw as jest.Mock).mock.calls.flatMap(
      (call: unknown[]) => call.slice(1),
    );
    // The ENTITY key is the one that serializes two different people; the
    // declarer key only covers the hint-less repeat case (review round 2).
    expect(keys).toContain('edge-intent:tenant-1:e:payments-api');
    expect(keys).toContain('edge-intent:tenant-1:d:user-1:kubernetes');
    // The write must happen INSIDE the lock-holding transaction, not after it.
    const txCall = (prisma.$transaction as jest.Mock).mock.results[0]
      .value as Promise<unknown>;
    await txCall;
    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalled();
  });

  it('takes its locks in sorted order, so two overlapping declarations cannot deadlock', async () => {
    const { svc, prisma } = build({ incidents: [], events: [] });

    await svc.resolve({
      ...INPUT,
      intent: { ...INPUT.intent, entityHints: ['zeta-svc', 'alpha-svc'] },
    });

    const keys = (prisma.$executeRaw as jest.Mock).mock.calls.flatMap(
      (call: unknown[]) => call.slice(1),
    ) as string[];
    expect(keys).toEqual([...keys].sort());
  });

  it('normalizes hints, so PAYMENTS-API and payments-api take the SAME lock', async () => {
    const { svc, prisma } = build({ incidents: [], events: [] });

    await svc.resolve({
      ...INPUT,
      intent: { ...INPUT.intent, entityHints: ['  PAYMENTS-API  '] },
    });

    const keys = (prisma.$executeRaw as jest.Mock).mock.calls.flatMap(
      (call: unknown[]) => call.slice(1),
    );
    expect(keys).toContain('edge-intent:tenant-1:e:payments-api');
  });

  it('serializes two concurrent declarations into ONE provisional incident', async () => {
    // The lock is modelled the way Postgres behaves: the second caller waits,
    // and by the time it reads, the first caller's room exists.
    const created: Array<{ id: string }> = [];
    const { svc, prisma, triggers } = build({ incidents: [], events: [] });

    prisma.incident.findMany.mockImplementation(async () =>
      created.map((c) => ({
        id: c.id,
        title: 'Provisional',
        status: 'open',
        createdAt: new Date('2026-08-04T10:00:00.000Z'),
      })),
    );
    prisma.timelineEvent.findMany.mockImplementation(async () =>
      created.map((c) => ({
        incidentId: c.id,
        type: EDGE_PROVISIONAL_EVENT,
        payload: { declaredBy: 'user-1', category: 'kubernetes' },
      })),
    );
    triggers.ingestEdgeInvestigation.mockImplementation(async () => {
      const id = `inc-${created.length + 1}`;
      created.push({ id });
      return { incidentId: id };
    });

    let queue: Promise<unknown> = Promise.resolve();
    (prisma.$transaction as jest.Mock).mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const next = queue.then(() => fn(prisma));
        queue = next.then(
          () => undefined,
          () => undefined,
        );
        return next;
      },
    );

    const [a, b] = await Promise.all([svc.resolve(INPUT), svc.resolve(INPUT)]);

    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalledTimes(1);
    expect(a.incidentId).toBe('inc-1');
    expect(b).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-1',
      reason: 'own-open-provisional',
    });
  });

  // --- the CROSS-DECLARER race (review round 2, blocking #1) ----------------
  //
  // The round-1 lock was keyed on the declarer, so it serialized a person
  // against themselves and nobody else. Two engineers converging on one real
  // outage — the single most realistic trigger for this whole feature — took
  // two different keys, both missed, and both opened a room. The test below is
  // the one the previous rounds did not have: two DISTINCT `humanActorId`s.

  it('serializes two DIFFERENT engineers on the same entity into ONE incident', async () => {
    const created: Array<{ id: string }> = [];
    const { svc, prisma, triggers } = build({ incidents: [], events: [] });

    prisma.incident.findMany.mockImplementation(async () =>
      created.map((c) => ({
        id: c.id,
        title: 'Provisional: kubernetes investigation (payments-api)',
        status: 'open',
        createdAt: new Date('2026-08-04T10:00:00.000Z'),
      })),
    );
    // Both events, because the second engineer can only reach this room through
    // the ENTITY match — `findOwnOpenProvisional` is declarer-scoped and will
    // (correctly) not fire for them.
    prisma.timelineEvent.findMany.mockImplementation(async () =>
      created.flatMap((c) => [
        {
          incidentId: c.id,
          type: 'incident.triggered',
          payload: { entity: { id: 'payments-api' } },
        },
        {
          incidentId: c.id,
          type: EDGE_PROVISIONAL_EVENT,
          payload: { declaredBy: 'user-1', category: 'kubernetes' },
        },
      ]),
    );
    triggers.ingestEdgeInvestigation.mockImplementation(async () => {
      const id = `inc-${created.length + 1}`;
      created.push({ id });
      return { incidentId: id };
    });

    let queue: Promise<unknown> = Promise.resolve();
    (prisma.$transaction as jest.Mock).mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const next = queue.then(() => fn(prisma));
        queue = next.then(
          () => undefined,
          () => undefined,
        );
        return next;
      },
    );

    const [a, b] = await Promise.all([
      svc.resolve(INPUT),
      svc.resolve({ ...INPUT, humanActorId: 'user-2' }),
    ]);

    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalledTimes(1);
    expect(a.incidentId).toBe('inc-1');
    expect(b).toMatchObject({
      decision: 'attach',
      incidentId: 'inc-1',
      reason: 'matched-open-incident',
    });
  });

  it('resolves unserialized rather than refusing when the lock cannot be taken', async () => {
    const { svc, triggers, prisma } = build({ incidents: [], events: [] });
    (prisma.$transaction as jest.Mock).mockRejectedValueOnce(
      new Error('Timed out fetching a new connection from the pool'),
    );

    const out = await svc.resolve(INPUT);

    // A declaration is not worth failing over a lock we could not get; the
    // pre-lock behaviour is the correct degradation.
    expect(out.decision).toBe('open');
    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalledTimes(1);
  });

  it('does not re-run the decision when the lock transaction fails AFTER it committed', async () => {
    // The writes happen on other connections and are not rolled back by the
    // lock transaction, so reporting a failure here would be a lie AND running
    // the decision again would create the duplicate the lock just prevented.
    const { svc, triggers, prisma } = build({ incidents: [], events: [] });
    (prisma.$transaction as jest.Mock).mockImplementation(
      async (fn: (tx: unknown) => Promise<unknown>) => {
        await fn(prisma);
        throw new Error('Transaction already closed');
      },
    );

    const out = await svc.resolve(INPUT);

    expect(out).toMatchObject({ decision: 'open', incidentId: 'inc-new' });
    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalledTimes(1);
  });

  it('propagates a genuine failure of the decision itself', async () => {
    const { svc, triggers } = build({ incidents: [], events: [] });
    triggers.ingestEdgeInvestigation.mockRejectedValueOnce(new Error('db down'));

    await expect(svc.resolve(INPUT)).rejects.toThrow('db down');
    expect(triggers.ingestEdgeInvestigation).toHaveBeenCalledTimes(1);
  });

  it('carries no raw text anywhere into the trigger payload', async () => {
    // #231's schema is what guarantees no command line arrived; this asserts
    // this file does not reintroduce free text on the way back out.
    const { svc, triggers } = build({ incidents: [], events: [] });
    await svc.resolve(INPUT);
    const normalized = triggers.ingestEdgeInvestigation.mock.calls[0][0];
    expect(Object.keys(normalized['rawPayload'] as object).sort()).toEqual([
      'category',
      'declaredBy',
      'entityHints',
      'startedAt',
    ]);
  });
});
