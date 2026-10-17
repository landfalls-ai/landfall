// scim.service.spec.ts — 594-scim-onboarding (#597), on `ScimService` directly
// with a fake tenant-scoped `tx` (mirrors `governance-settings.service.spec.ts`'s
// `withTenant` mocking pattern). The RLS/cross-tenant/cross-replica half lives
// in `test/integration/scim-group-role-mapping.integration-spec.ts`.
//
// What this pins, in order of importance:
//   1. THE M1 REGRESSION (senior design review, CRITICAL): an admin-set
//      group→role mapping survives a simulated IdP group-sync push
//      (`upsertGroup`, called the way `POST /Groups` and `PATCH /Groups/:id`
//      both call it) completely unchanged. Before the fix, this push silently
//      overwrote the mapping with the naming-convention's result.
//   2. Multi-group precedence (FR-010/FR-011, M2): an explicit mapping for an
//      EARLIER group wins over a LATER group's system-role-name convention
//      match, and vice versa — the exact, order-dependent behavior the old
//      in-memory implementation had, preserved unchanged.
//   3. The fail-closed 503 path (S1): a mapping-lookup DB error aborts BEFORE
//      any membership write, as a SCIM-shaped error, never a raw 500 and
//      never a silent fallback to the default role.
import { HttpException } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import type { AuditService } from '@landfall/observability';
import type { AppConfigService } from '@landfall/config';
import type { Authorizer } from '@landfall/auth';
import { ScimService } from './scim.service';
import type { MemberContactService } from '../member-contact/member-contact.service';
import type { ScimOrg } from './scim-token.guard';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const ORG: ScimOrg = { id: TENANT, slug: SLUG };
const MEMBER = '00000000-0000-7000-8000-0000000000aa';

interface MappingRow {
  id: string;
  tenantId: string;
  groupName: string;
  roleKey: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string | null;
  updatedBy: string | null;
}

/** The one role every fixture needs, keyed like `Role.tenantId_key`. */
const ROLES: Record<string, { id: string; key: string }> = {
  admin: { id: 'role-admin', key: 'admin' },
  billing_admin: { id: 'role-billing_admin', key: 'billing_admin' },
  responder: { id: 'role-responder', key: 'responder' },
};

let mappingRows: MappingRow[] = [];
let mappingSeq = 0;
const membershipUpserts: Array<Record<string, unknown>> = [];
/** The order deprovision's writes happened in, inside the one transaction. */
const deprovisionSteps: string[] = [];

function findMapping(tenantId: string, groupName: string): MappingRow | undefined {
  return mappingRows.find((r) => r.tenantId === tenantId && r.groupName === groupName);
}

const tx = {
  role: {
    findUnique: jest.fn(async ({ where }: { where: { tenantId_key: { key: string } } }) => {
      return ROLES[where.tenantId_key.key] ?? null;
    }),
  },
  membership: {
    upsert: jest.fn(async (args: Record<string, unknown>) => {
      membershipUpserts.push(args);
      return {};
    }),
    findUnique: jest.fn(async ({ where }: { where: { tenantId_userId: { userId: string } } }) =>
      where.tenantId_userId.userId === MEMBER ? { id: 'membership-1' } : null,
    ),
    update: jest.fn(async () => {
      deprovisionSteps.push('membership.update');
      return {};
    }),
  },
  session: {
    updateMany: jest.fn(async () => ({ count: 0 })),
  },
  scimGroupRoleMapping: {
    findMany: jest.fn(
      async ({
        where,
      }: {
        where: { tenantId: string; groupName?: { in: string[] } };
      }) => {
        return mappingRows.filter(
          (r) =>
            r.tenantId === where.tenantId &&
            (!where.groupName || where.groupName.in.includes(r.groupName)),
        );
      },
    ),
    upsert: jest.fn(
      async (args: {
        where: { tenantId_groupName: { tenantId: string; groupName: string } };
        update: Partial<MappingRow>;
        create: Omit<MappingRow, 'id' | 'createdAt' | 'updatedAt'>;
      }) => {
        const { tenantId, groupName } = args.where.tenantId_groupName;
        const existing = findMapping(tenantId, groupName);
        const now = new Date();
        if (existing) {
          Object.assign(existing, args.update, { updatedAt: now });
          return existing;
        }
        const row: MappingRow = {
          id: `mapping-${++mappingSeq}`,
          createdAt: now,
          updatedAt: now,
          ...args.create,
        };
        mappingRows.push(row);
        return row;
      },
    ),
    deleteMany: jest.fn(async ({ where }: { where: { tenantId: string; groupName: string } }) => {
      const before = mappingRows.length;
      mappingRows = mappingRows.filter(
        (r) => !(r.tenantId === where.tenantId && r.groupName === where.groupName),
      );
      return { count: before - mappingRows.length };
    }),
  },
};

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  DEFAULT_SYSTEM_ROLE_KEYS: ['owner', 'admin', 'billing_admin', 'responder', 'viewer'],
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) =>
    slug === SLUG ? TENANT : null,
  ),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) => fn(tx)),
}));

function makeService(overrides?: {
  userFindMany?: jest.Mock;
  scimGroupRoleMappingFindMany?: jest.Mock;
}): {
  service: ScimService;
  audit: { record: jest.Mock };
  authz: { writeTuples: jest.Mock };
  memberContact: { eraseForMembership: jest.Mock };
} {
  const audit = { record: jest.fn(async () => undefined) };
  const authz = { writeTuples: jest.fn(async () => undefined), deleteTuples: jest.fn(async () => undefined) };
  const config = { publicBaseUrl: 'https://app.test' };
  const prisma = {
    userIdentity: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    user: {
      upsert: jest.fn(async () => ({ id: 'user-1', email: 'new.hire@acme.test' })),
      findMany:
        overrides?.userFindMany ??
        jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({ id, displayName: 'Admin Person', email: 'admin@acme.test' })),
        ),
    },
  };
  if (overrides?.scimGroupRoleMappingFindMany) {
    tx.scimGroupRoleMapping.findMany = overrides.scimGroupRoleMappingFindMany;
  }
  const memberContact = {
    eraseForMembership: jest.fn(async (receivedTx: unknown) => {
      deprovisionSteps.push(receivedTx === tx ? 'erase(in tx)' : 'erase(outside tx)');
      return 1;
    }),
  };
  const service = new ScimService(
    prisma as unknown as PrismaService,
    authz as unknown as Authorizer,
    audit as unknown as AuditService,
    config as unknown as AppConfigService,
    memberContact as unknown as MemberContactService,
  );
  return { service, audit, authz, memberContact };
}

beforeEach(() => {
  mappingRows = [];
  mappingSeq = 0;
  membershipUpserts.length = 0;
  deprovisionSteps.length = 0;
  jest.clearAllMocks();
  // Restore the default (non-overridden) findMany implementation between tests.
  tx.scimGroupRoleMapping.findMany = jest.fn(
    async ({ where }: { where: { tenantId: string; groupName?: { in: string[] } } }) =>
      mappingRows.filter(
        (r) =>
          r.tenantId === where.tenantId &&
          (!where.groupName || where.groupName.in.includes(r.groupName)),
      ),
  );
});

describe('ScimService — group→role mapping (594-scim-onboarding, #597)', () => {
  it('THE M1 REGRESSION: an IdP group-sync push cannot alter an admin-set mapping', async () => {
    const { service } = makeService();

    // An admin explicitly maps a group to a role that is NOT what the naming
    // convention would produce (`engineering` is not a system role key).
    await service.setGroupRoleMapping('admin-user-1', SLUG, 'engineering', 'billing_admin');
    const before = await service.listGroupRoleMappings(SLUG);
    expect(before).toEqual([
      expect.objectContaining({ groupName: 'engineering', roleKey: 'billing_admin' }),
    ]);
    tx.scimGroupRoleMapping.upsert.mockClear();

    // Simulate a real IdP's routine group-sync: POST /Groups then PATCH
    // /Groups/:id, both of which call upsertGroup with different casing (a
    // real IdP is not guaranteed to send byte-identical casing every time).
    service.upsertGroup(ORG, { displayName: 'Engineering' });
    service.upsertGroup(ORG, { displayName: 'ENGINEERING' });

    // The stored mapping — and therefore the next resolution — is UNCHANGED.
    const after = await service.listGroupRoleMappings(SLUG);
    expect(after).toEqual(before);

    // Structurally: neither IdP push touched the mapping table at all.
    expect(tx.scimGroupRoleMapping.upsert).not.toHaveBeenCalled();
  });

  it('upsertGroup never creates a row for a group with no admin mapping', async () => {
    const { service } = makeService();
    const result = service.upsertGroup(ORG, { displayName: 'Some New Group' });

    expect(await service.listGroupRoleMappings(SLUG)).toEqual([]);
    // The SCIM protocol echo itself is unchanged in shape.
    expect(result).toMatchObject({ displayName: 'Some New Group' });
    expect(result).toHaveProperty('id');
    expect(result).toHaveProperty('meta.resourceType', 'Group');
  });

  it('setGroupRoleMapping is idempotent and audits a human actor', async () => {
    const { service, audit } = makeService();
    await service.setGroupRoleMapping('admin-user-1', SLUG, 'Platform-Admins', 'admin');
    await service.setGroupRoleMapping('admin-user-1', SLUG, 'platform-admins', 'admin');

    expect(await service.listGroupRoleMappings(SLUG)).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'scim.group_role_mapping.set',
        actorType: 'human',
        actorId: 'admin-user-1',
      }),
    );
  });

  it('removeGroupRoleMapping is idempotent (no error deleting an absent mapping)', async () => {
    const { service, audit } = makeService();
    await expect(
      service.removeGroupRoleMapping('admin-user-1', SLUG, 'never-existed'),
    ).resolves.toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'scim.group_role_mapping.removed' }),
    );
  });
});

describe('ScimService — resolveRoleKey precedence (FR-010/FR-011, M2)', () => {
  it('an unmapped group with no system-role name falls back to the default role', async () => {
    const { service } = makeService();
    const resource = await service.provisionUser(ORG, {
      userName: 'new.hire@acme.test',
      groups: [{ display: 'engineering' }],
    });
    expect(resource.groups).toEqual([{ value: 'responder', display: 'responder' }]);
  });

  it('a group named after a system role resolves to that role with no explicit mapping', async () => {
    const { service } = makeService();
    const resource = await service.provisionUser(ORG, {
      userName: 'new.hire@acme.test',
      groups: [{ display: 'admin' }],
    });
    expect(resource.groups).toEqual([{ value: 'admin', display: 'admin' }]);
  });

  it("an EARLIER group's explicit mapping wins over a LATER group's convention match", async () => {
    const { service } = makeService();
    await service.setGroupRoleMapping('admin-user-1', SLUG, 'engineering', 'billing_admin');

    const resource = await service.provisionUser(ORG, {
      userName: 'new.hire@acme.test',
      groups: [{ display: 'engineering' }, { display: 'admin' }],
    });
    // "engineering" is checked first and has an explicit mapping — it wins,
    // even though "admin" (checked second) would otherwise convention-match.
    expect(resource.groups).toEqual([{ value: 'billing_admin', display: 'billing_admin' }]);
  });

  it("a LATER group's explicit mapping does NOT override an EARLIER group's convention match", async () => {
    const { service } = makeService();
    await service.setGroupRoleMapping('admin-user-1', SLUG, 'engineering', 'billing_admin');

    const resource = await service.provisionUser(ORG, {
      userName: 'new.hire@acme.test',
      // Same two groups, reversed order.
      groups: [{ display: 'admin' }, { display: 'engineering' }],
    });
    // "admin" is checked FIRST: it has no explicit mapping, but its name
    // itself convention-matches a system role, so it wins immediately —
    // "engineering"'s explicit mapping is never reached. This is the exact,
    // order-dependent precedence the old in-memory implementation had,
    // preserved unchanged.
    expect(resource.groups).toEqual([{ value: 'admin', display: 'admin' }]);
  });
});

describe('ScimService — fail-closed on a mapping-lookup error (S1)', () => {
  it('re-throws a SCIM-shaped 503 and never writes a membership', async () => {
    const failingFindMany = jest.fn(async () => {
      throw new Error('connection reset');
    });
    const { service } = makeService({ scimGroupRoleMappingFindMany: failingFindMany });

    await expect(
      service.provisionUser(ORG, {
        userName: 'new.hire@acme.test',
        groups: [{ display: 'engineering' }],
      }),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ detail: expect.stringMatching(/unavailable/i) }),
    });

    expect(membershipUpserts).toHaveLength(0);
  });

  it('the thrown error is a real HttpException, not a generic 500', async () => {
    const failingFindMany = jest.fn(async () => {
      throw new Error('connection reset');
    });
    const { service } = makeService({ scimGroupRoleMappingFindMany: failingFindMany });

    await expect(
      service.provisionUser(ORG, { userName: 'x@acme.test', groups: [{ display: 'engineering' }] }),
    ).rejects.toBeInstanceOf(HttpException);
  });
});

describe('ScimService — deprovision erases contact details (specs/20261017-oncall-contact-details, M1)', () => {
  it('erases inside the deprovision transaction, before the membership status changes', async () => {
    const { service, memberContact } = makeService();
    await service.deprovision(ORG, MEMBER);
    expect(memberContact.eraseForMembership).toHaveBeenCalledWith(tx, TENANT, MEMBER);
    expect(deprovisionSteps).toEqual(['erase(in tx)', 'membership.update']);
  });

  it('DELETE /Users funnels into the same erase (PATCH active:false calls deprovision too)', async () => {
    const { service, memberContact } = makeService();
    await service.deleteUser(ORG, MEMBER);
    expect(memberContact.eraseForMembership).toHaveBeenCalledTimes(1);
  });

  it('an unknown user erases nothing', async () => {
    const { service, memberContact } = makeService();
    await expect(service.deprovision(ORG, '00000000-0000-7000-8000-0000000000bb')).rejects.toMatchObject({ status: 404 });
    expect(memberContact.eraseForMembership).not.toHaveBeenCalled();
  });
});
