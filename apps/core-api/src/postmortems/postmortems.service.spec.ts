// postmortems.service.spec.ts — specs/20260911-153730-org-signin-dashboard,
// T029. Same fake-Prisma-transaction style as `org-admin.spec.ts`.
import { NotFoundException } from '@nestjs/common';
import { PostmortemsService } from './postmortems.service';

const resolveTenantIdBySlug = jest.fn(async (_prisma: unknown, slug: string) =>
  slug === 'acme' ? 't-acme' : undefined,
);

jest.mock('@landfall/persistence', () => ({
  resolveTenantIdBySlug: (...args: unknown[]) => (resolveTenantIdBySlug as (...a: unknown[]) => unknown)(...args),
  withTenant: jest.fn(async (prisma: { tx: unknown }, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn(prisma.tx),
  ),
}));

function prismaWith(rows: unknown[]) {
  return { tx: { incidentMetrics: { findMany: jest.fn(async () => rows) } } } as never;
}

describe('PostmortemsService.listPostmortems', () => {
  it('lists only incidents with a non-null postmortemStatus, mapped to the summary shape', async () => {
    const service = new PostmortemsService(
      prismaWith([
        {
          postmortemStatus: 'draft',
          postmortemUpdatedAt: new Date('2026-09-10T08:00:00.000Z'),
          incident: { id: 'inc-1', number: 42, title: 'Cache stampede' },
        },
      ]),
    );
    const result = await service.listPostmortems('acme', { limit: 50 });
    expect(result).toEqual({
      items: [
        {
          incidentId: 'inc-1',
          number: 42,
          title: 'Cache stampede',
          postmortemStatus: 'draft',
          postmortemUpdatedAt: '2026-09-10T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    });
  });

  it('paginates: requesting limit+1 rows and returning a cursor when more remain', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({
      postmortemStatus: 'draft',
      postmortemUpdatedAt: new Date(),
      incident: { id: `inc-${i}`, number: 10 - i, title: null },
    }));
    const service = new PostmortemsService(prismaWith(rows));
    const result = await service.listPostmortems('acme', { limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.nextCursor).not.toBeNull();
  });

  it('throws NotFoundException for an unknown org slug', async () => {
    const service = new PostmortemsService(prismaWith([]));
    await expect(service.listPostmortems('nope', { limit: 50 })).rejects.toBeInstanceOf(NotFoundException);
  });
});
