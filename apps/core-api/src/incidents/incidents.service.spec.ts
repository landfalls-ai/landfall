// incidents.service.spec.ts — feature 20260904-095747 (main-context
// integrity), User Story 5 / FR-021 (research.md R6, task T043).
//
// The property under test: `IncidentsService.create()` gives a HAND-DECLARED
// incident (`source === 'manual'`, the web's `POST /o/:slug/incidents`) its
// declaration — `incident.opened` at seq 0, actor = the declaring human —
// INSIDE the creating transaction, and fans it out to realtime after the
// commit, while the trigger and demo sources are left exactly as they were
// (each appends its own seq-0 event afterwards; a declaration here would
// collide on UNIQUE(incident_id, seq)).
//
// `withTenant` is mocked the way `triggers/github.service.spec.ts` does it:
// the callback runs against a fake tx whose few Prisma calls answer from
// literals. `appendEventInTx` is spied on, not exercised — its refold /
// outbox behaviour is covered by the Testcontainers suites; what THIS spec
// pins is that `create()` calls it, with what, and in which transaction.
import { resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { IncidentsService } from './incidents.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(),
  resolveTenantIdBySlug: jest.fn(),
}));
const persistence = { withTenant: jest.mocked(withTenant), resolveTenantIdBySlug: jest.mocked(resolveTenantIdBySlug) };

const TENANT = '11111111-1111-4111-8111-111111111111';
const SLUG = 'acme';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const INCIDENT = '33333333-3333-4333-8333-333333333333';

function fakeTx() {
  return {
    organization: {
      update: jest.fn(async () => ({ incidentCounter: 7 })),
      findUnique: jest.fn(async () => ({ name: 'Acme' })),
    },
    incident: {
      create: jest.fn(async () => ({
        id: INCIDENT,
        tenantId: TENANT,
        number: 7,
        createdAt: new Date('2026-09-04T10:00:00.000Z'),
        title: null,
        status: null,
        severity: null,
      })),
    },
    incidentMetrics: { create: jest.fn(async () => ({})) },
  };
}

function build(prisma: unknown = {}) {
  const ownTx = fakeTx();
  // `jest.mock` factories are module-level: clear the call history per build,
  // since `restoreAllMocks` only restores spies.
  persistence.withTenant.mockClear();
  persistence.resolveTenantIdBySlug.mockClear();
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT);
  persistence.withTenant.mockImplementation((async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn(ownTx)) as never);
  const openfga = { writeTuples: jest.fn(async () => undefined) };
  const realtime = { publishIncidentEvent: jest.fn() };
  const analytics = { capture: jest.fn() };
  const service = new IncidentsService(
    prisma as never, // PrismaService — every tenant read goes through the mocked withTenant; `user` only for the declarer's name
    {} as never, // OutboxService — only reached via appendEventInTx, which is spied
    openfga as never,
    realtime as never,
    {} as never, // MailerService
    {} as never, // AppConfigService
    analytics as never,
  );
  const declared = { seq: 0, type: 'incident.opened', actorType: 'human', actorId: ACTOR, payload: { number: 7 }, occurredAt: '2026-09-04T10:00:00.000Z' };
  const appendEventInTx = jest
    .spyOn(service, 'appendEventInTx')
    .mockResolvedValue({ event: declared as never, resolvedNotice: null });
  return { service, ownTx, openfga, realtime, analytics, appendEventInTx, declared };
}

describe('IncidentsService.create — the declaration event (FR-021)', () => {
  afterEach(() => jest.restoreAllMocks());

  it("a web declare ('manual') appends incident.opened at seq 0 in the creating transaction, as the declaring human", async () => {
    const { service, ownTx, appendEventInTx, realtime, declared } = build();
    const view = await service.create(SLUG, ACTOR);

    expect(view.id).toBe(INCIDENT);
    expect(appendEventInTx).toHaveBeenCalledTimes(1);
    expect(appendEventInTx).toHaveBeenCalledWith(
      ownTx, // the SAME tx the row was created in — never a second transaction
      TENANT,
      INCIDENT,
      { type: 'incident.opened', expectedSeq: 0, payload: {} },
      'human',
      ACTOR,
    );
    // The row is created before the declaration is appended (the append's
    // existence check reads it back inside the tx).
    expect(ownTx.incident.create.mock.invocationCallOrder[0]).toBeLessThan(appendEventInTx.mock.invocationCallOrder[0]);
    // The post-commit effect appendEventInTx skips is reproduced: the
    // committed event is fanned out to the incident's realtime room.
    expect(realtime.publishIncidentEvent).toHaveBeenCalledTimes(1);
    expect(realtime.publishIncidentEvent).toHaveBeenCalledWith(TENANT, INCIDENT, declared);
    // And published AFTER the transaction callback returned, never inside it.
    expect(appendEventInTx.mock.invocationCallOrder[0]).toBeLessThan(realtime.publishIncidentEvent.mock.invocationCallOrder[0]);
  });

  it('the default source is manual: the controller call shape declares too', async () => {
    const { service, appendEventInTx } = build();
    await service.create(SLUG, ACTOR, undefined);
    expect(appendEventInTx).toHaveBeenCalledWith(expect.anything(), TENANT, INCIDENT, expect.objectContaining({ type: 'incident.opened', expectedSeq: 0 }), 'human', ACTOR);
  });

  it.each(['trigger', 'demo'] as const)("a '%s' create appends nothing — that path declares itself at seq 0", async (source) => {
    const { service, appendEventInTx, realtime, analytics } = build();
    await service.create(SLUG, ACTOR, undefined, source);
    expect(appendEventInTx).not.toHaveBeenCalled();
    expect(realtime.publishIncidentEvent).not.toHaveBeenCalled();
    // The analytics capture is unchanged by the declaration (feature 102).
    expect(analytics.capture).toHaveBeenCalledWith(source === 'trigger' ? null : ACTOR, 'incident.created', { source, is_demo: source === 'demo' });
  });

  it("a caller-supplied transaction receives the declaration; nothing is published, since the caller owns the commit", async () => {
    const { service, appendEventInTx, realtime } = build();
    const callerTx = fakeTx();
    await service.create(SLUG, ACTOR, callerTx as never, 'manual');
    expect(appendEventInTx).toHaveBeenCalledWith(callerTx, TENANT, INCIDENT, expect.objectContaining({ type: 'incident.opened' }), 'human', ACTOR);
    expect(persistence.withTenant).toHaveBeenCalledTimes(1); // resolveOrg only — no second transaction for the create
    expect(realtime.publishIncidentEvent).not.toHaveBeenCalled();
  });

  // 2026-09-28 (room copy and declare): the Declare dialog's title, severity
  // and description ride the declaration, with who declared it.
  it('a declared title, severity and description ride incident.opened with the declarer name', async () => {
    const findUnique = jest.fn(async () => ({ displayName: 'Dana Levi', email: 'dana@acme.test' }));
    const { service, appendEventInTx } = build({ user: { findUnique } });
    await service.create(SLUG, ACTOR, undefined, 'manual', {
      title: 'Checkout errors',
      severity: 'sev2',
      description: '5xx on /pay since 14:02',
    });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: ACTOR } }));
    expect(appendEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      INCIDENT,
      {
        type: 'incident.opened',
        expectedSeq: 0,
        payload: {
          title: 'Checkout errors',
          severity: 'sev2',
          description: '5xx on /pay since 14:02',
          displayName: 'Dana Levi',
        },
      },
      'human',
      ACTOR,
    );
  });

  it('falls back to the email local part when the declarer has no display name, and omits empty fields', async () => {
    const findUnique = jest.fn(async () => ({ displayName: '  ', email: 'dana@acme.test' }));
    const { service, appendEventInTx } = build({ user: { findUnique } });
    await service.create(SLUG, ACTOR, undefined, 'manual', { title: 'Checkout errors' });
    expect(appendEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      INCIDENT,
      { type: 'incident.opened', expectedSeq: 0, payload: { title: 'Checkout errors', displayName: 'dana' } },
      'human',
      ACTOR,
    );
  });

  it('a failed profile read never fails the declare; the name is simply omitted', async () => {
    const findUnique = jest.fn(async () => {
      throw new Error('db down');
    });
    const { service, appendEventInTx } = build({ user: { findUnique } });
    await service.create(SLUG, ACTOR, undefined, 'manual', { title: 'Checkout errors', severity: 'sev1' });
    expect(appendEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      INCIDENT,
      { type: 'incident.opened', expectedSeq: 0, payload: { title: 'Checkout errors', severity: 'sev1' } },
      'human',
      ACTOR,
    );
  });

  it('the trigger path ignores a declaration body entirely', async () => {
    const findUnique = jest.fn(async () => ({ displayName: 'Dana', email: null }));
    const { service, appendEventInTx } = build({ user: { findUnique } });
    await service.create(SLUG, ACTOR, undefined, 'trigger', { title: 'ignored' });
    expect(appendEventInTx).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  // specs/20261002-124029-practice-rooms: a Demo sandbox room is opened by the
  // trigger core, and analytics still has to know it never really happened.
  it('a Demo sandbox room created through the trigger path reports is_demo: true, with no invented person', async () => {
    const { service, analytics, appendEventInTx } = build();
    await service.create(SLUG, 'cloudwatch', undefined, 'trigger', undefined, true);
    expect(analytics.capture).toHaveBeenCalledWith(null, 'incident.created', { source: 'trigger', is_demo: true });
    expect(appendEventInTx).not.toHaveBeenCalled();
  });

  it('a failed declaration fails the create — the row never commits without its declaration', async () => {
    const { service, appendEventInTx, openfga, realtime } = build();
    appendEventInTx.mockRejectedValueOnce(new Error('unique violation'));
    await expect(service.create(SLUG, ACTOR)).rejects.toThrow('unique violation');
    expect(openfga.writeTuples).not.toHaveBeenCalled();
    expect(realtime.publishIncidentEvent).not.toHaveBeenCalled();
  });
});

// 2026-09-28 (room copy and declare), PR review: `incident.opened` is a
// human-only type now, so the public append stamps the acting member's own
// name on it, and a name the client typed never survives, not even when the
// profile read fails. The room renders the seq-0 row as "<name> declared this
// incident", so this is what keeps that line from being forged.
describe('IncidentsService.appendEvent — the declarer name is the server\'s word', () => {
  afterEach(() => jest.restoreAllMocks());

  function buildAppend(findUnique: jest.Mock) {
    const { service } = build({ user: { findUnique } });
    const appendInternal = jest
      .spyOn(service as unknown as { appendInternal: (...args: unknown[]) => Promise<unknown> }, 'appendInternal')
      .mockResolvedValue({ seq: 3 });
    return { service, appendInternal };
  }

  it('overwrites a displayName the client put on an incident.opened with the member\'s own', async () => {
    const findUnique = jest.fn(async () => ({ displayName: 'Dana Levi', email: 'dana@acme.test' }));
    const { service, appendInternal } = buildAppend(findUnique);
    await service.appendEvent(
      SLUG,
      INCIDENT,
      { type: 'incident.opened', expectedSeq: 3, payload: { title: 'x', severity: 'sev1', displayName: 'Someone Else' } },
      ACTOR,
    );
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: ACTOR } }));
    expect(appendInternal).toHaveBeenCalledWith(
      SLUG,
      INCIDENT,
      { type: 'incident.opened', expectedSeq: 3, payload: { title: 'x', severity: 'sev1', displayName: 'Dana Levi' } },
      'human',
      ACTOR,
    );
  });

  it.each(['incident.opened', 'chat.message', 'severity.changed'])(
    'drops a client-supplied displayName on %s when the profile read fails',
    async (type) => {
      const findUnique = jest.fn(async () => {
        throw new Error('db down');
      });
      const { service, appendInternal } = buildAppend(findUnique);
      await service.appendEvent(SLUG, INCIDENT, { type, expectedSeq: 3, payload: { text: 'hi', displayName: 'Dana' } }, ACTOR);
      const sent = appendInternal.mock.calls[0]?.[2] as { payload: Record<string, unknown> };
      expect(sent.payload).toEqual({ text: 'hi' });
    },
  );

  it('drops it when the profile has neither a name nor an email', async () => {
    const findUnique = jest.fn(async () => null);
    const { service, appendInternal } = buildAppend(findUnique);
    await service.appendEvent(SLUG, INCIDENT, { type: 'incident.opened', expectedSeq: 3, payload: { title: 'x', displayName: 'Dana' } }, ACTOR);
    const sent = appendInternal.mock.calls[0]?.[2] as { payload: Record<string, unknown> };
    expect(sent.payload).toEqual({ title: 'x' });
  });

  it('reads no profile for a type that is neither chat nor human-only', async () => {
    const findUnique = jest.fn(async () => ({ displayName: 'Dana Levi', email: null }));
    const { service, appendInternal } = buildAppend(findUnique);
    const dto = { type: 'edge.note', expectedSeq: 3, payload: { text: 'n' } };
    await service.appendEvent(SLUG, INCIDENT, dto, ACTOR);
    expect(findUnique).not.toHaveBeenCalled();
    expect(appendInternal).toHaveBeenCalledWith(SLUG, INCIDENT, dto, 'human', ACTOR);
  });
});
