// member-contact.spec.ts — the contact details service and the shape of its
// routes (specs/20261017-oncall-contact-details, T003). The real guards, RLS
// and SCIM erasure run end to end in
// test/integration/member-contact.integration-spec.ts.
import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSION_METADATA_KEY, type PermissionRequirement } from '@landfall/auth';
import type { AuditService } from '@landfall/observability';
import type { PrismaService } from '@landfall/persistence';
import { MemberContactAdminController, MemberContactSelfController } from './member-contact.controller';
import { MemberContactService } from './member-contact.service';

const T1 = '0199a0f0-0000-7000-8000-0000000000a1';
const T2 = '0199a0f0-0000-7000-8000-0000000000a2';
const DANA = '0199a0f0-0000-7000-8000-0000000000d1';
const RAVI = '0199a0f0-0000-7000-8000-0000000000d2';
const GONE = '0199a0f0-0000-7000-8000-0000000000d3';
const ADMIN = '0199a0f0-0000-7000-8000-0000000000e1';
const PHONE = '+442079460958';

interface Membership {
  id: string;
  tenantId: string;
  userId: string;
  status: string;
}
interface Row {
  id: string;
  tenantId: string;
  membershipId: string;
  userId: string;
  phoneE164: string | null;
  timeZone: string | null;
  contactOrder: string[];
  secondEmail: string | null;
  configuredAt: Date | null;
  skippedAt: Date | null;
  updatedAt: Date;
}

/** An in-memory store that honours the filters the service passes. A query
 * outside the transaction's tenant returns nothing, as RLS would. */
function fakeDb() {
  const memberships: Membership[] = [
    { id: 'm-dana-1', tenantId: T1, userId: DANA, status: 'active' },
    { id: 'm-ravi-1', tenantId: T1, userId: RAVI, status: 'active' },
    { id: 'm-gone-1', tenantId: T1, userId: GONE, status: 'deprovisioned' },
    { id: 'm-dana-2', tenantId: T2, userId: DANA, status: 'active' },
  ];
  const rows: Row[] = [];
  let currentTenant = '';
  const pick = <T extends object>(o: T, select?: Record<string, boolean>): Partial<T> =>
    select ? (Object.fromEntries(Object.entries(o).filter(([k]) => select[k])) as Partial<T>) : o;
  const tx = {
    membership: {
      findFirst: jest.fn(async ({ where }: { where: Partial<Membership> }) =>
        memberships.find((m) => m.tenantId === currentTenant && m.tenantId === where.tenantId && m.userId === where.userId && m.status === where.status) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where: Partial<Membership> }) =>
        memberships.filter((m) => m.tenantId === currentTenant && m.tenantId === where.tenantId && m.status === where.status),
      ),
    },
    memberContactDetails: {
      findFirst: jest.fn(async ({ where, select }: { where: { tenantId: string; membershipId: string }; select?: Record<string, boolean> }) => {
        const r = rows.find((x) => x.tenantId === currentTenant && x.tenantId === where.tenantId && x.membershipId === where.membershipId);
        return r ? pick(r, select) : null;
      }),
      findMany: jest.fn(async ({ where }: { where: { tenantId: string; membershipId: { in: string[] } } }) =>
        rows.filter((x) => x.tenantId === currentTenant && x.tenantId === where.tenantId && where.membershipId.in.includes(x.membershipId)),
      ),
      upsert: jest.fn(async ({ where, create, update, select }: { where: { membershipId: string }; create: Partial<Row>; update: Partial<Row>; select?: Record<string, boolean> }) => {
        let r = rows.find((x) => x.membershipId === where.membershipId);
        if (r) Object.assign(r, update, { updatedAt: new Date() });
        else {
          r = { id: `row-${rows.length}`, phoneE164: null, timeZone: null, contactOrder: [], secondEmail: null, configuredAt: null, skippedAt: null, updatedAt: new Date(), ...create } as Row;
          rows.push(r);
        }
        return pick(r, select);
      }),
      deleteMany: jest.fn(async ({ where }: { where: { tenantId: string; userId: string } }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].tenantId === where.tenantId && rows[i].userId === where.userId) rows.splice(i, 1);
        return { count: before - rows.length };
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn({ ...tx, $executeRaw: jest.fn(async () => 0) })),
  };
  // withTenant runs `set_config` through $executeRaw first; capture the tenant there.
  const realTransaction = prisma.$transaction;
  prisma.$transaction = jest.fn(async (fn: (t: unknown) => unknown) =>
    realTransaction(async (t: unknown) => {
      const withSet = {
        ...(t as object),
        $executeRaw: jest.fn(async (_strings: TemplateStringsArray, tenantId: string) => {
          currentTenant = tenantId;
          return 0;
        }),
      };
      return fn(withSet);
    }),
  );
  return { prisma, tx, rows, memberships };
}

function make() {
  const db = fakeDb();
  const audit = { record: jest.fn(async () => undefined) };
  const service = new MemberContactService(db.prisma as unknown as PrismaService, audit as unknown as AuditService);
  return { service, audit, ...db };
}

const SAVE = { phone: PHONE, timeZone: 'Europe/London', order: ['phone', 'email'] as Array<'slack' | 'email' | 'phone'>, secondEmail: 'dana.home@example.org' };

describe('MemberContactService: self', () => {
  it('a member with nothing saved reads an empty, unprompted-yet view', async () => {
    const { service } = make();
    expect(await service.getSelf(T1, DANA)).toEqual({ configured: false, skipped: false, phone: null, timeZone: null, order: [], secondEmail: null, updatedAt: null });
  });

  it('saves, reads back, and audits field names only', async () => {
    const { service, audit } = make();
    const saved = await service.putSelf(T1, DANA, SAVE);
    expect(saved).toMatchObject({ configured: true, skipped: false, phone: PHONE, timeZone: 'Europe/London', order: ['phone', 'email'], secondEmail: 'dana.home@example.org' });
    expect(await service.getSelf(T1, DANA)).toEqual(saved);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: T1, actorId: DANA, action: 'member.contact.updated', targetType: 'user', targetId: DANA, metadata: { changed: ['phone', 'timeZone', 'order', 'secondEmail'] } }),
    );
    // S7: no value in any audit row.
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(PHONE);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('Europe/London');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('dana.home');
  });

  it('a second save names only what changed, and removing the phone is a change', async () => {
    const { service, audit } = make();
    await service.putSelf(T1, DANA, SAVE);
    audit.record.mockClear();
    const after = await service.putSelf(T1, DANA, { ...SAVE, phone: null });
    expect(after.phone).toBeNull();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ metadata: { changed: ['phone'] } }));
  });

  it('skip marks skipped; saving later clears it; skipping after saving changes nothing', async () => {
    const { service } = make();
    expect(await service.skipSelf(T1, DANA)).toMatchObject({ configured: false, skipped: true });
    expect(await service.getSelf(T1, DANA)).toMatchObject({ skipped: true });
    await service.putSelf(T1, DANA, SAVE);
    expect(await service.skipSelf(T1, DANA)).toMatchObject({ configured: true, skipped: false, phone: PHONE });
  });

  it('details are per organization: saving in one leaves the other empty', async () => {
    const { service } = make();
    await service.putSelf(T1, DANA, SAVE);
    expect(await service.getSelf(T2, DANA)).toMatchObject({ configured: false, phone: null });
  });

  it('a caller who is not an active member here is refused (403)', async () => {
    const { service } = make();
    await expect(service.getSelf(T2, RAVI)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.putSelf(T1, GONE, SAVE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.skipSelf(T1, 'not-a-uuid')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('MemberContactService: admin', () => {
  it('contact-status lists every active member with a state and no values', async () => {
    const { service } = make();
    await service.putSelf(T1, DANA, { ...SAVE, phone: null }); // phone first, no phone
    const status = await service.contactStatus(T1);
    expect(status.items).toEqual(
      [
        { userId: DANA, state: 'configured', phoneFirstNoPhone: true },
        { userId: RAVI, state: 'none', phoneFirstNoPhone: false },
      ].sort((a, b) => a.userId.localeCompare(b.userId)),
    );
    expect(JSON.stringify(status)).not.toContain('Europe/London');
    expect(JSON.stringify(status)).not.toContain('@');
  });

  it('skipped members read as skipped; a deprovisioned member is not listed', async () => {
    const { service } = make();
    await service.skipSelf(T1, RAVI);
    const status = await service.contactStatus(T1);
    expect(status.items.find((i) => i.userId === RAVI)?.state).toBe('skipped');
    expect(status.items.some((i) => i.userId === GONE)).toBe(false);
  });

  it('reveal returns the values and audits the read', async () => {
    const { service, audit } = make();
    await service.putSelf(T1, DANA, SAVE);
    audit.record.mockClear();
    expect(await service.getForAdmin(T1, ADMIN, DANA)).toMatchObject({ phone: PHONE });
    expect(audit.record).toHaveBeenCalledWith({ tenantId: T1, actorType: 'human', actorId: ADMIN, action: 'member.contact.viewed', targetType: 'user', targetId: DANA, outcome: 'allowed' });
  });

  it('reveal of someone in another organization, a former member or a non-id is a 404, and nothing is audited', async () => {
    const { service, audit } = make();
    await service.putSelf(T2, DANA, SAVE);
    audit.record.mockClear();
    // RAVI is a member of T1 only: asking T2 for him is another org's member.
    await expect(service.getForAdmin(T2, ADMIN, RAVI)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getForAdmin(T1, ADMIN, GONE)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getForAdmin(T1, ADMIN, 'nope')).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a failed audit write withholds the details (FR-005)', async () => {
    const { service, audit } = make();
    audit.record.mockRejectedValueOnce(new Error('audit store down'));
    await expect(service.getForAdmin(T1, ADMIN, DANA)).rejects.toThrow('audit store down');
  });
});

describe('MemberContactService: erase and paging lookup', () => {
  it('eraseForMembership deletes only this tenant and member, through the given transaction', async () => {
    const { service, tx, rows } = make();
    await service.putSelf(T1, DANA, SAVE);
    await service.putSelf(T2, DANA, SAVE);
    await service.putSelf(T1, RAVI, SAVE);
    expect(await service.eraseForMembership(tx as never, T1, DANA)).toBe(1);
    expect(rows.map((r) => [r.tenantId, r.userId])).toEqual([
      [T2, DANA],
      [T1, RAVI],
    ]);
  });

  it('resolveContactForResponder returns order, hasPhone and the second email, never the phone or zone', async () => {
    const { service } = make();
    await service.putSelf(T1, DANA, SAVE);
    const c = await service.resolveContactForResponder(T1, { responderId: DANA });
    expect(c).toEqual({ order: ['phone', 'email'], hasPhone: true, secondEmail: 'dana.home@example.org' });
    expect(JSON.stringify(c)).not.toContain(PHONE);
  });

  it('undefined (today\'s order) for: no saved details, a skip, a non-member, a former member, a PagerDuty id', async () => {
    const { service, memberships } = make();
    expect(await service.resolveContactForResponder(T1, { responderId: DANA })).toBeUndefined();
    await service.skipSelf(T1, RAVI);
    expect(await service.resolveContactForResponder(T1, { responderId: RAVI })).toBeUndefined();
    await service.putSelf(T2, DANA, SAVE);
    expect(await service.resolveContactForResponder(T1, { responderId: DANA })).toBeUndefined();
    await service.putSelf(T1, DANA, SAVE);
    memberships.find((m) => m.id === 'm-dana-1')!.status = 'deprovisioned';
    expect(await service.resolveContactForResponder(T1, { responderId: DANA })).toBeUndefined();
    expect(await service.resolveContactForResponder(T1, { responderId: 'PD7HQ2X' })).toBeUndefined();
  });

  it('a lookup failure pages in the default order rather than failing the page', async () => {
    const { service, prisma } = make();
    prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
    expect(await service.resolveContactForResponder(T1, { responderId: DANA })).toBeUndefined();
  });
});

describe('member contact routes', () => {
  const perm = (target: object): PermissionRequirement | undefined => Reflect.getMetadata(PERMISSION_METADATA_KEY, target);
  const path = (target: object): string => Reflect.getMetadata(PATH_METADATA, target);

  it('self routes are member-gated and take no user id', () => {
    expect(path(MemberContactSelfController)).toBe('o/:slug/me/contact');
    expect(perm(MemberContactSelfController)).toMatchObject({ relation: 'member', objectType: 'organization', param: 'slug' });
    expect(path(MemberContactSelfController.prototype.skip)).toBe('skip');
    for (const m of ['get', 'put', 'skip'] as const) {
      expect(perm(MemberContactSelfController.prototype[m])).toBeUndefined();
      expect(path(MemberContactSelfController.prototype[m]) ?? '').not.toContain(':userId');
    }
  });

  it('admin routes are admin-gated with no member override', () => {
    expect(path(MemberContactAdminController)).toBe('o/:slug/members');
    expect(perm(MemberContactAdminController)).toMatchObject({ relation: 'admin', objectType: 'organization', param: 'slug' });
    expect(path(MemberContactAdminController.prototype.contactStatus)).toBe('contact-status');
    expect(path(MemberContactAdminController.prototype.reveal)).toBe(':userId/contact');
    expect(perm(MemberContactAdminController.prototype.contactStatus)).toBeUndefined();
    expect(perm(MemberContactAdminController.prototype.reveal)).toBeUndefined();
  });

  it('the self routes act on the RESOLVED user id, never on anything from the request body', async () => {
    const contact = { getSelf: jest.fn(async () => ({})), putSelf: jest.fn(async () => ({})), skipSelf: jest.fn(async () => ({})) };
    const me = { resolveUserId: jest.fn(async () => DANA) };
    const c = new MemberContactSelfController(contact as never, me as never);
    const req = { user: { sub: 'keycloak-sub', issuer: 'keycloak' } } as never;
    await c.get(T1, req);
    await c.put(T1, SAVE, req);
    await c.skip(T1, req);
    expect(contact.getSelf).toHaveBeenCalledWith(T1, DANA);
    expect(contact.putSelf).toHaveBeenCalledWith(T1, DANA, SAVE);
    expect(contact.skipSelf).toHaveBeenCalledWith(T1, DANA);
  });
});
