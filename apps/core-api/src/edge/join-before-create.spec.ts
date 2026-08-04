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
  const prisma = {
    incident: { findMany: jest.fn(async () => opts.incidents ?? []) },
    timelineEvent: { findMany: jest.fn(async () => opts.events ?? []) },
  };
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

  it('checks the declarer’s own open provisional room BEFORE ranking anything', async () => {
    // Both would answer; step 1 must win, or a repeat declaration could be
    // pulled into a stranger's room instead of the declarer's own.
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
    expect(out).toMatchObject({ decision: 'attach', incidentId: 'inc-mine', reason: 'own-open-provisional' });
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
