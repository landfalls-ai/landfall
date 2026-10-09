// improvements.spec.ts: specs/20261002-second-brain-learning-cycle
// (contracts/rest.md section 4, FR-022/FR-023). The Improvements service and
// controller over a small in-memory fake of the one table they write, so the
// shapes asserted are the ones the routes return.
import { NotFoundException } from '@nestjs/common';
import { ImprovementSchema, PatchImprovementSchema } from '@landfall/contracts';
import { ImprovementsController } from './improvements.controller';
import { ImprovementsService, improvementDedupeKey, type RecommendationInput } from './improvements.service';

type Row = Record<string, unknown>;
const improvements: Row[] = [];
const INCIDENTS = new Map<string, { id: string; number: number }>();
const ENTRIES = new Map<string, { id: string; title: string }>();
let clock = Date.parse('2026-10-02T10:00:00.000Z');
const tick = (): Date => new Date((clock += 1000));

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  Prisma: {},
  orgByTenantId: async () => ({ name: 'Acme Co' }),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      improvement: {
        upsert: async ({ where, create }: { where: { tenantId_sourceIncidentId_dedupeKey: Row }; create: Row }) => {
          const k = where.tenantId_sourceIncidentId_dedupeKey;
          const existing = improvements.find((r) => r['tenantId'] === k['tenantId'] && r['sourceIncidentId'] === k['sourceIncidentId'] && r['dedupeKey'] === k['dedupeKey']);
          if (existing) return existing;
          const row = { id: `00000000-0000-4000-8000-${String(improvements.length + 1).padStart(12, '0')}`, status: 'open', ownerName: null, linkUrl: null, statusChangedAt: null, statusChangedBy: null, ...create, createdAt: tick(), updatedAt: tick() };
          improvements.push(row);
          return row;
        },
        findMany: async ({ where }: { where: Row }) =>
          improvements
            .filter((r) => r['tenantId'] === where['tenantId'] && (where['status'] === undefined || r['status'] === where['status']))
            .sort((a, b) => String(a['priority']).localeCompare(String(b['priority'])) || (b['createdAt'] as Date).getTime() - (a['createdAt'] as Date).getTime()),
        findFirst: async ({ where }: { where: Row }) => improvements.find((r) => r['id'] === where['id'] && r['tenantId'] === where['tenantId']) ?? null,
        update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(improvements.find((r) => r['id'] === where['id'])!, data, { updatedAt: tick() }),
      },
      incident: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (INCIDENTS.has(id) ? [INCIDENTS.get(id)] : [])) },
      orgMemoryEntry: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (ENTRIES.has(id) ? [ENTRIES.get(id)] : [])) },
    }),
}));

const TENANT = 't-acme';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const ENTRY = '22222222-2222-4333-8444-555555555555';
const REQ = { user: { sub: 'u-dana' } } as never;
const prisma = { user: { findUnique: jest.fn(async () => ({ displayName: 'Dana Ops', email: 'dana@acme.com' })) }, userIdentity: { findFirst: jest.fn(async () => null) } } as never;

const rec = (title: string, over: Partial<RecommendationInput> = {}): RecommendationInput => ({ kind: 'prevent', title, endState: 'a deploy cannot go below the floor', priority: 'p2', sourceEntryId: null, ...over });

beforeEach(() => {
  improvements.length = 0;
  INCIDENTS.clear();
  ENTRIES.clear();
  INCIDENTS.set(INCIDENT, { id: INCIDENT, number: 12 });
  ENTRIES.set(ENTRY, { id: ENTRY, title: 'checkout-api exhausts its pool' });
});

describe('ImprovementsService.upsertFromReview (FR-022: once per incident and recommendation)', () => {
  it('writes each recommendation once, open, with its kind, end state, priority and the lesson it follows from', async () => {
    const service = new ImprovementsService(prisma);
    const ids = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size', { priority: 'p1', sourceEntryId: ENTRY }), rec('Alert on pool saturation', { kind: 'detect' })]);

    expect(ids).toEqual([improvements[0]['id'], improvements[1]['id']]);
    const list = await service.list(TENANT, 'open');
    expect(list.map((i) => i.title)).toEqual(['Set a floor on the pool size', 'Alert on pool saturation']); // p1 before p2
    expect(ImprovementSchema.parse(list[0])).toEqual(list[0]);
    expect(list[0]).toEqual({
      id: ids[0],
      title: 'Set a floor on the pool size',
      kind: 'prevent',
      endState: 'a deploy cannot go below the floor',
      priority: 'p1',
      status: 'open',
      ownerName: null,
      linkUrl: null,
      sourceIncidentId: INCIDENT,
      sourceIncidentDisplayId: 'Acme Co 12',
      sourceEntryId: ENTRY,
      sourceEntryTitle: 'checkout-api exhausts its pool',
      createdAt: expect.any(String),
      statusChangedAt: null,
      statusChangedBy: null,
    });
    expect(list[1]).toMatchObject({ sourceEntryId: null, sourceEntryTitle: null });
  });

  it('a second pass for the same incident never resets what a person set, even when the title is punctuated differently', async () => {
    const service = new ImprovementsService(prisma);
    const [id] = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size')]);
    await service.patch(TENANT, id!, { status: 'done', ownerName: 'Platform team' }, 'Dana Ops');

    const again = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor, on the pool size.', { priority: 'p1', kind: 'repair' })]);

    expect(again).toEqual([id]);
    expect(improvements).toHaveLength(1);
    expect((await service.list(TENANT, 'all'))[0]).toMatchObject({ status: 'done', ownerName: 'Platform team', priority: 'p2', kind: 'prevent', statusChangedBy: 'Dana Ops' });
  });

  it('the same recommendation from another incident is its own improvement; a title with nothing in it is skipped', async () => {
    const service = new ImprovementsService(prisma);
    const other = '99999999-2222-4333-8444-555555555555';
    await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size')]);
    const ids = await service.upsertFromReview(TENANT, other, [rec('Set a floor on the pool size'), rec('  ... ')]);
    expect(improvements).toHaveLength(2);
    expect(ids[1]).toBeNull();
    // An incident that no longer resolves has no display id, and the row still lists.
    expect((await service.list(TENANT, 'all')).find((i) => i.sourceIncidentId === other)).toMatchObject({ sourceIncidentDisplayId: null });
  });

  it('improvementDedupeKey folds case, spacing and punctuation', () => {
    expect(improvementDedupeKey('Set a floor, on the POOL  size.')).toBe('set a floor on the pool size');
    expect(improvementDedupeKey(' ... ')).toBe('');
  });
});

describe('ImprovementsController (contracts/rest.md section 4)', () => {
  function setup() {
    const service = new ImprovementsService(prisma);
    return { service, controller: new ImprovementsController(prisma, service) };
  }

  it('GET lists open improvements by default, one status on request, everything for "all"', async () => {
    const { service, controller } = setup();
    const [a, b, c] = await service.upsertFromReview(TENANT, INCIDENT, [rec('one'), rec('two'), rec('three')]);
    await service.patch(TENANT, b!, { status: 'done' }, 'Dana Ops');
    await service.patch(TENANT, c!, { status: 'dismissed' }, 'Dana Ops');

    expect((await controller.list(TENANT)).improvements.map((i) => i.id)).toEqual([a]);
    expect((await controller.list(TENANT, 'open')).improvements.map((i) => i.id)).toEqual([a]);
    expect((await controller.list(TENANT, 'done')).improvements.map((i) => i.id)).toEqual([b]);
    expect((await controller.list(TENANT, 'dismissed')).improvements.map((i) => i.id)).toEqual([c]);
    expect((await controller.list(TENANT, 'all')).improvements).toHaveLength(3);
    // An unknown filter narrows to the default; it is not an error.
    expect((await controller.list(TENANT, 'everything')).improvements.map((i) => i.id)).toEqual([a]);
    // Another tenant sees none of it.
    expect((await controller.list('t-other', 'all')).improvements).toEqual([]);
  });

  it('PATCH changes status, owner, priority and link, and records who changed the status and when', async () => {
    const { service, controller } = setup();
    const [id] = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size')]);

    const { improvement } = await controller.patch(TENANT, id!, { status: 'done', ownerName: 'Platform team', priority: 'p1', linkUrl: 'https://tracker.example/ISSUE-1' }, REQ);

    expect(ImprovementSchema.parse(improvement)).toEqual(improvement);
    expect(improvement).toMatchObject({ id, status: 'done', ownerName: 'Platform team', priority: 'p1', linkUrl: 'https://tracker.example/ISSUE-1', statusChangedBy: 'Dana Ops', statusChangedAt: expect.any(String) });
  });

  it('PATCH with no status change leaves who changed the status alone; null clears the owner and the link', async () => {
    const { service, controller } = setup();
    const [id] = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size')]);
    await controller.patch(TENANT, id!, { ownerName: 'Platform team', linkUrl: 'https://tracker.example/ISSUE-1' }, REQ);
    expect((await controller.list(TENANT)).improvements[0]).toMatchObject({ statusChangedBy: null, statusChangedAt: null, ownerName: 'Platform team' });

    const { improvement } = await controller.patch(TENANT, id!, { ownerName: null, linkUrl: null, status: 'open' }, REQ);
    expect(improvement).toMatchObject({ ownerName: null, linkUrl: null, status: 'open', statusChangedBy: null });
  });

  it('PATCH 404s for an improvement that is not in the tenant', async () => {
    const { service, controller } = setup();
    const [id] = await service.upsertFromReview(TENANT, INCIDENT, [rec('Set a floor on the pool size')]);
    await expect(controller.patch('t-other', id!, { status: 'done' }, REQ)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.patch(TENANT, '00000000-0000-4000-8000-999999999999', { status: 'done' }, REQ)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.patch(TENANT, 'not-a-uuid', { status: 'done' }, REQ)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the PATCH body takes only status, owner, priority and an http(s) link: there is no field that carries an improvement out', () => {
    expect(Object.keys(PatchImprovementSchema.shape).sort()).toEqual(['linkUrl', 'ownerName', 'priority', 'status']);
    expect(PatchImprovementSchema.safeParse({ linkUrl: 'ftp://tracker.example/x' }).success).toBe(false);
    expect(PatchImprovementSchema.safeParse({ apply: true }).success).toBe(false);
  });
});
