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

function build() {
  const ownTx = fakeTx();
  // `jest.mock` factories are module-level: clear the call history per build,
  // since `restoreAllMocks` only restores spies.
  persistence.withTenant.mockClear();
  persistence.resolveTenantIdBySlug.mockClear();
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT);
  persistence.withTenant.mockImplementation((async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn(ownTx)) as never);
  const openfga = { writeTuples: jest.fn(async () => undefined), orgObject: (id: string) => `organization:${id}`, incidentObject: (id: string) => `incident:${id}` };
  const realtime = { publishIncidentEvent: jest.fn() };
  const analytics = { capture: jest.fn() };
  const service = new IncidentsService(
    {} as never, // PrismaService — every read goes through the mocked withTenant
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

  it('a failed declaration fails the create — the row never commits without its declaration', async () => {
    const { service, appendEventInTx, openfga, realtime } = build();
    appendEventInTx.mockRejectedValueOnce(new Error('unique violation'));
    await expect(service.create(SLUG, ACTOR)).rejects.toThrow('unique violation');
    expect(openfga.writeTuples).not.toHaveBeenCalled();
    expect(realtime.publishIncidentEvent).not.toHaveBeenCalled();
  });
});
