// memory-vault.controller.spec.ts: specs/20261002-second-brain-vault
// (contracts/vault.md section 3). What the controller owns: the route paths
// and guard chain, the refusal of a traversal-shaped path, the 404 body with
// the nearest pages, the download's headers, and resolving who exported. The
// content of the three answers is covered in memory-vault.service.spec.ts.
import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MemoryVaultController } from './memory-vault.controller';
import { LearningReviewStore } from './learning-review.store';
import { resolveActorUserId } from './org-memory-admin.controller';

const findMany = jest.fn(async (_args: unknown) => [] as unknown[]);
jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) => fn({ incidentLearningReview: { findMany: (args: unknown) => findMany(args) } }),
  orgByTenantId: async () => ({ name: 'Acme', slug: 'acme' }),
}));
jest.mock('@landfall/observability', () => ({ AuditService: class {} }));
jest.mock('../architecture-map/architecture-map.service', () => ({ ArchitectureMapService: class {} }));

const TENANT = 't-acme';
const PAGE = { path: 'lessons/A.md', title: 'A', kind: 'lesson', properties: {}, markdown: '# A', raw: '# A', outgoing: [], backlinks: [] };

function setup(over: Record<string, jest.Mock> = {}) {
  const vault = {
    tree: jest.fn(async () => ({ generatedAt: '2026-10-02T16:00:00.000Z', org: { slug: 'acme', name: 'Acme' }, pages: [], links: [] })),
    page: jest.fn(async () => PAGE),
    archive: jest.fn(async () => ({ bytes: new Uint8Array([80, 75, 5, 6]), filename: 'acme-incident-memory-2026-10-02.zip', fileCount: 27 })),
    ...over,
  };
  const prisma = { userIdentity: { findFirst: jest.fn(async () => ({ userId: 'u-resolved' })) } };
  const controller = new MemoryVaultController(prisma as never, vault as never);
  return { controller, vault, prisma };
}

function response() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 0,
    body: undefined as Buffer | undefined,
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    end: (body: Buffer) => {
      res.body = body;
    },
  };
  return { res, headers };
}

describe('MemoryVaultController', () => {
  it('sits at o/:slug/memory/vault behind the session and policy guards, member level, with the three routes of the contract', () => {
    expect(Reflect.getMetadata('path', MemoryVaultController)).toBe('o/:slug/memory/vault');
    const guards = (Reflect.getMetadata('__guards__', MemoryVaultController) as Array<{ name: string }>).map((g) => g.name);
    expect(guards).toEqual(['SessionAuthGuard', 'PoliciesGuard']);
    const routes = (['tree', 'page', 'archive'] as const).map((name) => {
      const handler = MemoryVaultController.prototype[name];
      return [Reflect.getMetadata('path', handler), Reflect.getMetadata('method', handler)];
    });
    // RequestMethod.GET is 0.
    expect(routes).toEqual([
      ['tree', 0],
      ['page', 0],
      ['archive', 0],
    ]);
    // The same permission the member-level memory reads carry.
    const metadataKeys = Reflect.getMetadataKeys(MemoryVaultController);
    const permission = metadataKeys.map((k) => Reflect.getMetadata(k, MemoryVaultController)).find((v) => v && typeof v === 'object' && 'relation' in (v as object));
    expect(permission).toMatchObject({ relation: 'member' });
  });

  it('tree passes the slug and the tenant the guard resolved', async () => {
    const { controller, vault } = setup();
    await expect(controller.tree('acme', TENANT)).resolves.toMatchObject({ org: { slug: 'acme' } });
    expect(vault.tree).toHaveBeenCalledWith('acme', TENANT);
  });

  it('page returns the page for a path', async () => {
    const { controller, vault } = setup();
    await expect(controller.page('acme', TENANT, ' lessons/A.md ')).resolves.toBe(PAGE);
    expect(vault.page).toHaveBeenCalledWith('acme', TENANT, 'lessons/A.md');
  });

  it.each([undefined, '', '   '])('page refuses a missing path (%j) without asking the service', async (path) => {
    const { controller, vault } = setup();
    await expect(controller.page('acme', TENANT, path)).rejects.toBeInstanceOf(BadRequestException);
    expect(vault.page).not.toHaveBeenCalled();
  });

  it.each(['../secrets.md', 'lessons/../../etc/passwd', '/etc/passwd', '/lessons/A.md', 'lessons/..', '..', 'lessons\\A.md', 'lessons/A\u0000.md', `lessons/${'x'.repeat(500)}.md`])(
    'page refuses the traversal-shaped path %j without asking the service',
    async (path) => {
      const { controller, vault } = setup();
      await expect(controller.page('acme', TENANT, path)).rejects.toBeInstanceOf(BadRequestException);
      expect(vault.page).not.toHaveBeenCalled();
    },
  );

  it('page allows dots that are not a parent segment', async () => {
    const { controller, vault } = setup();
    await controller.page('acme', TENANT, '.obsidian/types.json');
    await controller.page('acme', TENANT, 'lessons/v1..v2 upgrade.md');
    expect(vault.page).toHaveBeenCalledTimes(2);
  });

  it('page answers 404 with a message and the nearest pages for an unknown path', async () => {
    const nearest = [{ path: 'lessons/A.md', title: 'A' }];
    const { controller } = setup({ page: jest.fn(async () => ({ found: false, nearest })) });
    const error = await controller.page('acme', TENANT, 'lessons/Aa.md').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getStatus()).toBe(404);
    expect((error as NotFoundException).getResponse()).toEqual({ message: 'No such page in incident memory.', nearest });
  });

  it('archive sends a zip with the contract\'s headers and names the actor', async () => {
    const { controller, vault } = setup();
    const { res, headers } = response();
    await controller.archive('acme', TENANT, { user: { sub: 'u-dana' } } as never, res as never);
    expect(vault.archive).toHaveBeenCalledWith('acme', TENANT, 'u-dana');
    expect(res.statusCode).toBe(200);
    expect(headers['Content-Type']).toBe('application/zip');
    expect(headers['Content-Disposition']).toBe('attachment; filename="acme-incident-memory-2026-10-02.zip"');
    expect(headers['Content-Length']).toBe('4');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect([...res.body!]).toEqual([80, 75, 5, 6]);
  });

  it('archive records a Keycloak session under the person it resolves to, not under the raw subject', async () => {
    const { controller, vault, prisma } = setup();
    const { res } = response();
    await controller.archive('acme', TENANT, { user: { sub: 'kc-subject', issuer: 'keycloak' } } as never, res as never);
    expect(prisma.userIdentity.findFirst).toHaveBeenCalledWith({ where: { provider: 'keycloak', subject: 'kc-subject' }, select: { userId: true } });
    expect(vault.archive).toHaveBeenCalledWith('acme', TENANT, 'u-resolved');
  });

  it('archive sends nothing when the vault cannot be built', async () => {
    const { controller } = setup({ archive: jest.fn(async () => { throw new Error('database unavailable'); }) });
    const { res, headers } = response();
    await expect(controller.archive('acme', TENANT, { user: { sub: 'u-dana' } } as never, res as never)).rejects.toThrow('database unavailable');
    expect(headers).toEqual({});
    expect(res.body).toBeUndefined();
  });
});

describe('resolveActorUserId', () => {
  it('is the subject itself for a session Landfall minted, with no lookup', async () => {
    const prisma = { userIdentity: { findFirst: jest.fn() } };
    await expect(resolveActorUserId(prisma as never, 'u-dana')).resolves.toBe('u-dana');
    await expect(resolveActorUserId(prisma as never, 'u-dana', 'landfall')).resolves.toBe('u-dana');
    expect(prisma.userIdentity.findFirst).not.toHaveBeenCalled();
  });

  it('falls back to the subject when a Keycloak identity resolves to nobody or the lookup fails', async () => {
    await expect(resolveActorUserId({ userIdentity: { findFirst: jest.fn(async () => null) } } as never, 'kc-1', 'keycloak')).resolves.toBe('kc-1');
    await expect(resolveActorUserId({ userIdentity: { findFirst: jest.fn(async () => { throw new Error('down'); }) } } as never, 'kc-1', 'keycloak')).resolves.toBe('kc-1');
  });
});

describe('LearningReviewStore.listComplete', () => {
  it('reads only complete reviews of the tenant, newest close first within an incident', async () => {
    const created = new Date('2026-09-20T15:10:00.000Z');
    findMany.mockResolvedValueOnce([
      { id: 'r2', incidentId: 'i1', closeSeq: 90, status: 'complete', generatedBy: 'model', draft: {}, review: { narrative: [] }, createdAt: created },
      { id: 'r1', incidentId: 'i1', closeSeq: 40, status: 'complete', generatedBy: 'fallback', draft: {}, review: { narrative: [] }, createdAt: created },
    ]);
    const store = new LearningReviewStore({} as never);
    const reviews = await store.listComplete(TENANT);
    expect(findMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, status: 'complete' }, orderBy: [{ incidentId: 'asc' }, { closeSeq: 'desc' }] });
    expect(reviews.map((r) => [r.id, r.closeSeq, r.status, r.generatedBy])).toEqual([
      ['r2', 90, 'complete', 'model'],
      ['r1', 40, 'complete', 'fallback'],
    ]);
    expect(reviews[0].review).toEqual({ narrative: [] });
  });
});
