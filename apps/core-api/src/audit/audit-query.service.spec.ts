// audit-query.service.spec.ts — the paged audit read with a fake Prisma
// transaction. Regression for the dev outage of 2026-09-04: a human entry
// recorded with actorId "anonymous" reached the users table's uuid column
// through the display-name lookup and took the whole page down (500).
import { AuditQueryService } from './audit-query.service';

jest.mock('@landfall/persistence', () => ({
  withTenant: jest.fn(async (prisma: { tx: unknown }, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) => fn(prisma.tx)),
  resolveTenantIdBySlug: jest.fn(async () => 'tenant-1'),
}));
jest.mock('../organizations/org-admin', () => ({ requireOrgAdmin: jest.fn(async () => undefined) }));

const OWNER = '019fb74a-99e5-7c32-8ef5-3151b77c87c4';
const at = (s: string) => new Date(s);

function row(id: string, actorId: string, occurredAt: string) {
  return { id, tenantId: 'tenant-1', actorType: 'human', actorId, action: 'POST', targetType: null, targetId: '/o/x', outcome: 'allowed', occurredAt: at(occurredAt), metadata: {} };
}

describe('AuditQueryService.queryPage', () => {
  it('looks up display names only for UUID-shaped human actor ids, and still answers the page', async () => {
    const findMany = jest.fn(async () => [row('e3', OWNER, '2026-09-04T06:37:53.000Z'), row('e2', 'anonymous', '2026-09-04T06:37:52.266Z'), row('e1', OWNER, '2026-09-04T06:37:52.000Z')]);
    const userFindMany = jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
      for (const id of where.id.in) if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`uuid comparison with ${id}`);
      return [{ id: OWNER, displayName: 'jhonny', email: 'jhonny@example.com' }];
    });
    const prisma = { tx: { auditLogEntry: { findMany }, user: { findMany: userFindMany } } } as never;
    const service = new AuditQueryService(prisma, { record: jest.fn() } as never);

    const page = await service.queryPage(OWNER, 'landfall', {}, { limit: 100 });

    expect(userFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [OWNER] } } }));
    expect(page.items.map((i) => [i.actorId, i.actorDisplayName])).toEqual([[OWNER, 'jhonny'], ['anonymous', undefined], [OWNER, 'jhonny']]);
    expect(page.nextCursor).toBeNull();
  });
});
