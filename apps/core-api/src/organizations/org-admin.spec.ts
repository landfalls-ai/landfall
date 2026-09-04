// org-admin.spec.ts — feature 20260904-091743: the shared owner/admin check
// and the admins list, with a fake Prisma transaction.
import { ForbiddenException } from '@nestjs/common';
import { isOrgAdmin, listOrgAdmins, requireOrgAdmin } from './org-admin';

jest.mock('@landfall/persistence', () => ({
  withTenant: jest.fn(async (prisma: { tx: unknown }, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) => fn(prisma.tx)),
}));

function prismaWith(membership: unknown, admins: unknown[] = []) {
  return { tx: { membership: { findUnique: jest.fn(async () => membership), findMany: jest.fn(async () => admins) } } } as never;
}
const audit = () => ({ record: jest.fn(async () => undefined) }) as never;

describe('isOrgAdmin / requireOrgAdmin', () => {
  it.each([
    ['owner', 'active', true],
    ['admin', 'active', true],
    ['billing_admin', 'active', false],
    ['responder', 'active', false],
    ['viewer', 'active', false],
    ['admin', 'invited', false],
  ])('role %s with status %s → %s', async (key, status, expected) => {
    expect(await isOrgAdmin(prismaWith({ status, role: { key } }), 't', 'u')).toBe(expected);
  });

  it('no membership, or a membership without a role, is not an admin', async () => {
    expect(await isOrgAdmin(prismaWith(null), 't', 'u')).toBe(false);
    expect(await isOrgAdmin(prismaWith({ status: 'active', role: null }), 't', 'u')).toBe(false);
  });

  it('requireOrgAdmin records the refusal under the given action and throws 403', async () => {
    const a = audit();
    await expect(requireOrgAdmin(prismaWith({ status: 'active', role: { key: 'viewer' } }), a, 't', 'u', 'audit.exported')).rejects.toBeInstanceOf(ForbiddenException);
    expect((a as { record: jest.Mock }).record).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't', actorId: 'u', action: 'audit.exported', outcome: 'denied' }));
  });

  it('requireOrgAdmin records nothing for an admin', async () => {
    const a = audit();
    await requireOrgAdmin(prismaWith({ status: 'active', role: { key: 'owner' } }), a, 't', 'u', 'audit.read');
    expect((a as { record: jest.Mock }).record).not.toHaveBeenCalled();
  });
});

describe('listOrgAdmins', () => {
  it('returns display names sorted, falling back to the email local part, never an id', async () => {
    const admins = await listOrgAdmins(prismaWith(null, [
      { user: { displayName: null, email: 'zed@acme.com' } },
      { user: { displayName: 'Dana Ops', email: 'dana@acme.com' } },
      { user: { displayName: '  ', email: 'mo@acme.com' } },
    ]), 't');
    expect(admins).toEqual([{ displayName: 'Dana Ops' }, { displayName: 'mo' }, { displayName: 'zed' }]);
  });
});
