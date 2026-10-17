// native-oncall.service.spec.ts — NativeOnCallService's rules in isolation
// (specs/20261017-130858-native-oncall, FR-005, FR-007, review #7, #10):
// the override self rule, archive refusals, layer precedence from order, and an
// audit record on every write. Real Postgres and RLS are covered by
// native-oncall.integration-spec.ts.
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuditService } from '@landfall/observability';
import type { IntegrationsService } from '../integrations/integrations.service';
import { NativeOnCallService } from './native-oncall.service';

jest.mock('../organizations/org-admin', () => ({ isOrgAdmin: jest.fn() }));
jest.mock('./native-oncall-data', () => ({
  ...jest.requireActual('./native-oncall-data'),
  activeMembers: jest.fn(),
  nativeOrgSettings: jest.fn(),
}));
const orgAdmin = jest.requireMock('../organizations/org-admin');
const data = jest.requireMock('./native-oncall-data');

const TENANT = '11111111-1111-4111-8111-111111111111';
const ME = '0199a0f0-0000-7000-8000-0000000000c1';
const OTHER = '0199a0f0-0000-7000-8000-0000000000c2';
const SCHED = '0199a0f0-0000-7000-8000-0000000000a1';
const POL = '0199a0f0-0000-7000-8000-0000000000b1';

function make() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    onCallSchedule: {
      findFirst: jest.fn().mockResolvedValue({ id: SCHED, tenantId: TENANT, name: 'Primary', timeZone: 'UTC', archivedAt: null, layers: [], overrides: [] }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    },
    onCallLayer: {
      findMany: jest.fn().mockResolvedValue([{ id: 'L-keep' }, { id: 'L-drop' }]),
      deleteMany: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
    },
    onCallOverride: {
      create: jest.fn(async ({ data: d }: { data: Record<string, unknown> }) => ({ id: 'O1', ...d })),
      findFirst: jest.fn().mockResolvedValue({ id: 'O1', userId: OTHER, createdBy: OTHER }),
      delete: jest.fn().mockResolvedValue({}),
    },
    onCallEscalationPolicy: {
      findFirst: jest.fn().mockResolvedValue({ id: POL, name: 'Platform', archivedAt: null }),
      findMany: jest.fn().mockResolvedValue([{ id: POL, steps: [{ targets: [{ kind: 'schedule', id: SCHED }], waitMinutes: 5 }] }]),
      update: jest.fn().mockResolvedValue({}),
    },
    organization: { update: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const integrations = { derivedOnCallProviderId: jest.fn().mockResolvedValue('pagerduty') } as unknown as IntegrationsService;
  data.activeMembers.mockResolvedValue(
    new Map([
      [ME, { userId: ME, displayName: 'Me', email: 'me@x.example' }],
      [OTHER, { userId: OTHER, displayName: 'Other', email: 'o@x.example' }],
    ]),
  );
  data.nativeOrgSettings.mockResolvedValue({ source: 'derived', defaultPolicyId: null });
  orgAdmin.isOrgAdmin.mockResolvedValue(false);
  return { svc: new NativeOnCallService(prisma as never, audit, integrations), tx, audit };
}

const window = { startsAt: '2026-03-05T18:00:00.000Z', endsAt: '2026-03-06T09:00:00.000Z' };

describe('overrides: members for themselves, admins for anyone (FR-005)', () => {
  it('a member may add an override naming themselves, and it is audited', async () => {
    const { svc, audit } = make();
    const view = await svc.createOverride(TENANT, SCHED, ME, { userId: ME, ...window });
    expect(view).toMatchObject({ userId: ME, displayName: 'Me', mine: true });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'oncall.override.created', actorId: ME, tenantId: TENANT }));
  });

  it('a member may not name someone else', async () => {
    const { svc, tx } = make();
    await expect(svc.createOverride(TENANT, SCHED, ME, { userId: OTHER, ...window })).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.onCallOverride.create).not.toHaveBeenCalled();
  });

  it('an admin may name any member, but not a non-member', async () => {
    const { svc } = make();
    orgAdmin.isOrgAdmin.mockResolvedValue(true);
    await expect(svc.createOverride(TENANT, SCHED, ME, { userId: OTHER, ...window })).resolves.toMatchObject({ userId: OTHER, mine: true });
    await expect(
      svc.createOverride(TENANT, SCHED, ME, { userId: '0199a0f0-0000-7000-8000-0000000000ff', ...window }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('only its creator or an admin may remove an override', async () => {
    const { svc, tx } = make();
    await expect(svc.deleteOverride(TENANT, SCHED, 'O1', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.deleteOverride(TENANT, SCHED, 'O1', OTHER)).resolves.toBeUndefined();
    orgAdmin.isOrgAdmin.mockResolvedValue(true);
    await expect(svc.deleteOverride(TENANT, SCHED, 'O1', ME)).resolves.toBeUndefined();
    expect(tx.onCallOverride.delete).toHaveBeenCalledTimes(2);
    tx.onCallOverride.findFirst.mockResolvedValue(null);
    await expect(svc.deleteOverride(TENANT, SCHED, 'nope', ME)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('archive refusals', () => {
  it('a schedule a live policy targets cannot be archived', async () => {
    const { svc, tx } = make();
    await expect(svc.archiveSchedule(TENANT, SCHED, ME)).rejects.toMatchObject({ response: { reason: 'in-use', policyIds: [POL] } });
    expect(tx.onCallSchedule.update).not.toHaveBeenCalled();
  });

  it('the default policy cannot be archived', async () => {
    const { svc } = make();
    data.nativeOrgSettings.mockResolvedValue({ source: 'landfall', defaultPolicyId: POL });
    const err = await svc.archivePolicy(TENANT, POL, ME).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toEqual({ reason: 'is-default' });
  });
});

describe('PUT layers (review #7)', () => {
  const layer = (over: Record<string, unknown>) => ({
    name: 'L',
    startsAtLocal: '2026-03-02T09:00',
    shift: { kind: 'weekly' as const },
    handoffTime: '09:00',
    memberUserIds: [ME],
    restrictions: [],
    ...over,
  });

  it('keeps ids, creates new rows, deletes missing ones, and sets precedence from order (first highest)', async () => {
    const { svc, tx, audit } = make();
    await svc.putLayers(TENANT, SCHED, ME, [layer({ name: 'new' }), layer({ id: 'L-keep', name: 'kept' })] as never);
    expect(tx.onCallLayer.deleteMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, scheduleId: SCHED, id: { notIn: ['L-keep'] } } });
    expect(tx.onCallLayer.create.mock.calls[0][0].data).toMatchObject({ name: 'new', precedence: 2, tenantId: TENANT, scheduleId: SCHED });
    const finalUpdate = tx.onCallLayer.update.mock.calls.find((c) => c[0].data.name === 'kept');
    expect(finalUpdate[0]).toMatchObject({ where: { id: 'L-keep' }, data: { precedence: 1 } });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'oncall.layers.replaced' }));
  });

  it('refuses a layer id from another schedule and a member who is not in the organization', async () => {
    const { svc } = make();
    await expect(svc.putLayers(TENANT, SCHED, ME, [layer({ id: 'L-foreign' })] as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.putLayers(TENANT, SCHED, ME, [layer({ memberUserIds: ['0199a0f0-0000-7000-8000-0000000000ff'] })] as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('source', () => {
  it('reports incomplete when Landfall is the source without a default, and carries the viewer id', async () => {
    const { svc } = make();
    data.nativeOrgSettings.mockResolvedValue({ source: 'landfall', defaultPolicyId: null });
    await expect(svc.getSource('acme', TENANT, ME)).resolves.toEqual({
      source: 'landfall',
      defaultPolicyId: null,
      complete: false,
      derivedProvider: 'pagerduty',
      viewerUserId: ME,
    });
  });

  it('switching the source is audited', async () => {
    const { svc, audit, tx } = make();
    await svc.putSource('acme', TENANT, ME, { source: 'landfall', defaultPolicyId: POL });
    expect(tx.organization.update).toHaveBeenCalledWith({ where: { id: TENANT }, data: { oncallSource: 'landfall', oncallDefaultPolicyId: POL } });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'oncall.source.changed', metadata: { from: 'derived', to: 'landfall', defaultPolicyId: POL } }));
  });
});

describe('timeline', () => {
  const row = (over: Record<string, unknown>) => ({
    precedence: 1,
    endsAtLocal: null,
    shiftKind: 'weekly',
    shiftHours: null,
    handoffTime: '00:00',
    restrictions: [],
    ...over,
  });
  const scheduleRow = {
    id: SCHED,
    name: 'Primary',
    timeZone: 'UTC',
    archivedAt: null,
    layers: [
      row({ id: 'L-week', name: 'Weekly', precedence: 1, startsAtLocal: '2026-03-02T00:00', memberUserIds: [ME] }),
      row({ id: 'L-day', name: 'Daily', precedence: 2, shiftKind: 'daily', startsAtLocal: '2026-03-02T00:00', memberUserIds: [OTHER, ME] }),
    ],
    overrides: [{ id: 'O9', userId: ME, startsAt: new Date('2026-03-03T10:00:00Z'), endsAt: new Date('2026-03-03T12:00:00Z'), createdAt: new Date('2026-03-01T00:00:00Z') }],
  };
  const NOW = new Date('2026-03-04T15:00:00Z'); // a Wednesday

  it('defaults to the current week in the schedule zone and returns final, each layer, and overrides', async () => {
    const { svc, tx } = make();
    tx.onCallSchedule.findMany.mockResolvedValue([scheduleRow]);
    const view = await svc.timeline(TENANT, SCHED, undefined, undefined, NOW);
    expect(view.timeZone).toBe('UTC');
    expect(view.from).toBe('2026-03-02T00:00:00.000Z');
    expect(view.to).toBe('2026-03-09T00:00:00.000Z');
    // layers come highest precedence first, and each runs alone (no override in them)
    expect(view.layers.map((l) => l.name)).toEqual(['Daily', 'Weekly']);
    expect(view.layers[0].segments).toHaveLength(7);
    expect(view.layers[0].segments[0]).toMatchObject({ displayName: 'Other', source: 'layer' });
    expect(view.layers[0].segments[1]).toMatchObject({ displayName: 'Me' });
    expect(view.layers[1].segments).toEqual([expect.objectContaining({ displayName: 'Me', start: view.from, end: view.to })]);
    // the override is a row, and wins in the final answer
    expect(view.overrides).toEqual([{ start: '2026-03-03T10:00:00.000Z', end: '2026-03-03T12:00:00.000Z', userId: ME, displayName: 'Me', source: 'override' }]);
    expect(view.final.some((s) => s.source === 'override' && s.start === '2026-03-03T10:00:00.000Z')).toBe(true);
    expect(view.final.every((s) => s.source !== 'gap')).toBe(true);
  });

  it('shows a gap in final but omits gaps from a layer', async () => {
    const { svc, tx } = make();
    tx.onCallSchedule.findMany.mockResolvedValue([{ ...scheduleRow, layers: [row({ id: 'L-x', name: 'Empty', startsAtLocal: '2026-03-02T00:00', memberUserIds: [] })], overrides: [] }]);
    const view = await svc.timeline(TENANT, SCHED, undefined, undefined, NOW);
    expect(view.final).toEqual([expect.objectContaining({ source: 'gap', userId: null, displayName: null })]);
    expect(view.layers[0].segments).toEqual([]);
  });

  it('refuses a window over 31 days or backwards, and another organization schedule is a 404', async () => {
    const { svc, tx } = make();
    tx.onCallSchedule.findMany.mockResolvedValue([scheduleRow]);
    await expect(svc.timeline(TENANT, SCHED, '2026-03-01T00:00:00Z', '2026-04-05T00:00:00Z', NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.timeline(TENANT, SCHED, '2026-03-05T00:00:00Z', '2026-03-01T00:00:00Z', NOW)).rejects.toBeInstanceOf(BadRequestException);
    tx.onCallSchedule.findMany.mockResolvedValue([]);
    await expect(svc.timeline(TENANT, SCHED, undefined, undefined, NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.onCallSchedule.findMany.mock.calls.at(-1)?.[0].where).toMatchObject({ tenantId: TENANT });
  });
});
