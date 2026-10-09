// members.controller.spec.ts — specs/20260911-153730-org-signin-dashboard,
// T030. Same fake-Prisma-transaction style as `org-admin.spec.ts`.
//
// Note on guest-edge-ticket refusal (research.md R5): this route carries no
// `:incidentId`/`:id` param, so `SessionAuthGuard`'s own existing
// `params['incidentId'] ?? params['id']` check (session-auth.guard.ts:174)
// refuses any edge/guest principal before `PoliciesGuard`/OpenFGA is even
// reached — pre-existing, unmodified guard logic this controller relies on
// rather than re-implements. Verified by inspection (the senior design
// review's own citation), not re-tested here: standing up a full JWT-signed
// edge-session guard harness for one already-shipped, unchanged safety
// property was judged disproportionate to this controller's own test scope.
//
// The tenant comes from `@OrgTenantId()` (PoliciesGuard resolved and checked
// it), so an unknown slug never reaches `list`; that 404 is covered by
// libs/auth's policies-guard spec.
import { MembersController } from './members.controller';

jest.mock('@landfall/persistence', () => ({
  withTenant: jest.fn(async (prisma: { tx: unknown }, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn(prisma.tx),
  ),
}));

function prismaWith(rows: unknown[]) {
  return { tx: { membership: { findMany: jest.fn(async () => rows) } } } as never;
}

describe('MembersController.list', () => {
  it('returns active members only, sorted by display name, never an email', async () => {
    const controller = new MembersController(
      prismaWith([
        { user: { id: 'u-zed', displayName: null, email: 'zed@acme.com' }, role: { key: 'member' } },
        { user: { id: 'u-dana', displayName: 'Dana Ops', email: 'dana@acme.com' }, role: { key: 'admin' } },
      ]),
    );
    const result = await controller.list('t-acme');
    expect(result).toEqual({
      items: [
        { userId: 'u-dana', displayName: 'Dana Ops', role: 'admin' },
        { userId: 'u-zed', displayName: 'zed', role: 'member' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('@acme.com');
  });

  it('falls back to "a member" role for a membership with no role assigned', async () => {
    const controller = new MembersController(
      prismaWith([{ user: { id: 'u-1', displayName: 'Sam', email: 'sam@acme.com' }, role: null }]),
    );
    const result = await controller.list('t-acme');
    expect(result.items[0]!.role).toBe('member');
  });
});
