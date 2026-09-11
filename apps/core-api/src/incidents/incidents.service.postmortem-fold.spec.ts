// incidents.service.postmortem-fold.spec.ts — specs/20260911-153730-org-
// signin-dashboard, T027/T028 (corrected during implementation: the fold
// lives in `IncidentsService.computeRollup`, not `@landfall/org-metrics`
// — see that method's own doc comment — so this test exercises it through
// the existing public repair path, `rebuildIncidentMetrics`, the same
// harness shape `incidents.service.spec.ts` already uses for `create()`).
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
const INCIDENT = '33333333-3333-4333-8333-333333333333';

function buildService() {
  return new IncidentsService(
    {} as never,
    {} as never,
    { writeTuples: jest.fn() } as never,
    { publishIncidentEvent: jest.fn() } as never,
    {} as never,
    {} as never,
    { capture: jest.fn() } as never,
  );
}

function fakeTx(events: Array<{ seq: number; type: string; occurredAt: Date; payload: unknown }>) {
  const upsert = jest.fn(async () => ({}));
  return {
    organization: { findUnique: jest.fn(async () => ({ name: 'Acme' })) },
    incident: { findMany: jest.fn(async () => [{ id: INCIDENT }]) },
    timelineEvent: {
      findMany: jest.fn(async () => events.map((e) => ({ ...e, seq: BigInt(e.seq) }))),
    },
    incidentMetrics: { upsert },
  };
}

function setup(events: Array<{ seq: number; type: string; occurredAt: Date; payload: unknown }>) {
  const tx = fakeTx(events);
  persistence.withTenant.mockReset();
  persistence.resolveTenantIdBySlug.mockReset();
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT);
  persistence.withTenant.mockImplementation((async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn(tx)) as never);
  return { service: buildService(), tx };
}

describe('IncidentsService.computeRollup — postmortem status fold (research.md R5a)', () => {
  it('sets postmortemStatus="draft" and postmortemUpdatedAt from a scribe.postmortem.drafted event', async () => {
    const draftedAt = new Date('2026-09-10T08:00:00.000Z');
    const { service, tx } = setup([
      { seq: 0, type: 'incident.opened', occurredAt: new Date('2026-09-10T07:00:00.000Z'), payload: {} },
      { seq: 1, type: 'scribe.postmortem.drafted', occurredAt: draftedAt, payload: {} },
    ]);
    await service.rebuildIncidentMetrics(SLUG);
    expect(tx.incidentMetrics.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          postmortemStatus: 'draft',
          postmortemUpdatedAt: draftedAt,
        }),
      }),
    );
  });

  it('leaves postmortemStatus null when no scribe.postmortem.drafted event exists', async () => {
    const { service, tx } = setup([
      { seq: 0, type: 'incident.opened', occurredAt: new Date('2026-09-10T07:00:00.000Z'), payload: {} },
    ]);
    await service.rebuildIncidentMetrics(SLUG);
    expect(tx.incidentMetrics.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ postmortemStatus: null, postmortemUpdatedAt: null }),
      }),
    );
  });

  it('takes the LAST matching event, defensively, if more than one ever exists', async () => {
    const first = new Date('2026-09-10T08:00:00.000Z');
    const second = new Date('2026-09-11T08:00:00.000Z');
    const { service, tx } = setup([
      { seq: 0, type: 'scribe.postmortem.drafted', occurredAt: first, payload: {} },
      { seq: 1, type: 'scribe.postmortem.drafted', occurredAt: second, payload: {} },
    ]);
    await service.rebuildIncidentMetrics(SLUG);
    expect(tx.incidentMetrics.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ postmortemUpdatedAt: second }) }),
    );
  });

  it('is unaffected by unrelated event types (no false positive)', async () => {
    const { service, tx } = setup([
      { seq: 0, type: 'incident.opened', occurredAt: new Date(), payload: {} },
      { seq: 1, type: 'status.changed', occurredAt: new Date(), payload: { status: 'investigating' } },
      { seq: 2, type: 'scribe.something.else', occurredAt: new Date(), payload: {} },
    ]);
    await service.rebuildIncidentMetrics(SLUG);
    expect(tx.incidentMetrics.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ postmortemStatus: null }) }),
    );
  });
});
