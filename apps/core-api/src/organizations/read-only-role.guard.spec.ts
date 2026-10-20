// read-only-role.guard.spec.ts: issue #2408, specs/20261020-viewer-read-only.
// The guard against a fake Prisma transaction: which role refuses which
// request, what is exempt, how a Keycloak subject is resolved first, and that
// the role is read once per request.
import { ExecutionContext, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowReadOnlyRole, ReadOnlyRoleGuard } from './read-only-role.guard';

const resolveTenantIdBySlug = jest.fn();
jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(async (prisma: { tx: unknown }, _tenantId: string, fn: (tx: unknown) => Promise<unknown>) => fn(prisma.tx)),
  resolveTenantIdBySlug: (...args: unknown[]) => resolveTenantIdBySlug(...args),
}));

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const KEYCLOAK_USER_ID = '33333333-3333-4333-8333-333333333333';

function fakePrisma(opts: { membership?: unknown; identity?: unknown; membershipError?: Error } = {}) {
  const findUnique = jest.fn(async () => {
    if (opts.membershipError) throw opts.membershipError;
    return opts.membership ?? null;
  });
  const findFirst = jest.fn(async () => opts.identity ?? null);
  return { prisma: { tx: { membership: { findUnique } }, userIdentity: { findFirst } } as never, findUnique, findFirst };
}

class Plain {
  write(): void {}
}
class Exempt {
  @AllowReadOnlyRole()
  read(): void {}
  write(): void {}
}
@AllowReadOnlyRole()
class ExemptClass {
  write(): void {}
}

interface Req {
  method: string;
  user?: Record<string, unknown>;
  orgTenant?: { slug: string; tenantId: string | null; lookupFailed?: true };
  params?: Record<string, string>;
}

function request(overrides: Partial<Req> = {}): Req {
  return {
    method: 'POST',
    user: { sub: USER_ID, email: 'v@example.com', issuer: 'native' },
    orgTenant: { slug: 'acme', tenantId: TENANT },
    params: { slug: 'acme', incidentId: 'inc-1' },
    ...overrides,
  };
}

function context(req: Req, cls: new () => object = Plain, handler = 'write'): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => (cls.prototype as Record<string, () => void>)[handler],
    getClass: () => cls,
  } as unknown as ExecutionContext;
}

function guardFor(prisma: never): ReadOnlyRoleGuard {
  return new ReadOnlyRoleGuard(new Reflector(), prisma);
}

beforeEach(() => {
  resolveTenantIdBySlug.mockReset();
});

describe('ReadOnlyRoleGuard', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('lets %s through without reading the role', async (method) => {
    const { prisma, findUnique, findFirst } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    await expect(guardFor(prisma).canActivate(context(request({ method })))).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses a viewer on %s with a message that names the role', async (method) => {
    const { prisma } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    const attempt = guardFor(prisma).canActivate(context(request({ method })));
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    await expect(attempt).rejects.toThrow("role 'viewer' is read-only on incidents");
  });

  it.each(['responder', 'admin', 'owner', 'billing_admin'])('lets the %s role write', async (key) => {
    const { prisma } = fakePrisma({ membership: { role: { key } } });
    await expect(guardFor(prisma).canActivate(context(request()))).resolves.toBe(true);
  });

  it('lets a member whose membership carries no role write', async () => {
    const { prisma } = fakePrisma({ membership: { role: null } });
    await expect(guardFor(prisma).canActivate(context(request()))).resolves.toBe(true);
  });

  it('lets a caller with no membership write (the other guards decide whether they may enter)', async () => {
    const { prisma } = fakePrisma({ membership: null });
    await expect(guardFor(prisma).canActivate(context(request()))).resolves.toBe(true);
  });

  it('lets a guest write without a query: a guest subject names no user', async () => {
    const { prisma, findUnique, findFirst } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    const guest = request({
      user: { sub: 'guest:5f6e1d1c-3f1b-4b1e-9d57-0d3d6a1c1c11', email: '', kind: 'guest', issuer: 'native', edge: { slug: 'acme', incidentId: 'inc-1' } },
    });
    await expect(guardFor(prisma).canActivate(context(guest))).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('refuses a viewer\'s agent: an edge session carries the minter\'s user id', async () => {
    const { prisma } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    const agent = request({ user: { sub: USER_ID, email: 'v@example.com', issuer: 'native', edge: { slug: 'acme', incidentId: 'inc-1' } } });
    await expect(guardFor(prisma).canActivate(context(agent))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a viewer\'s API key: its subject is the owning user id', async () => {
    const { prisma } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    const key = request({ user: { sub: USER_ID, email: '', issuer: 'api-key', apiKeyId: 'k1' } });
    await expect(guardFor(prisma).canActivate(context(key))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a viewer through a handler marked @AllowReadOnlyRole(), without reading the role', async () => {
    const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    await expect(guardFor(prisma).canActivate(context(request(), Exempt, 'read'))).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('keeps refusing a viewer on an unmarked handler of the same class', async () => {
    const { prisma } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    await expect(guardFor(prisma).canActivate(context(request(), Exempt, 'write'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('honours @AllowReadOnlyRole() on the class', async () => {
    const { prisma } = fakePrisma({ membership: { role: { key: 'viewer' } } });
    await expect(guardFor(prisma).canActivate(context(request(), ExemptClass, 'write'))).resolves.toBe(true);
  });

  it('queries the membership of the caller in the organization PoliciesGuard checked', async () => {
    const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'responder' } } });
    await guardFor(prisma).canActivate(context(request()));
    expect(findUnique).toHaveBeenCalledWith({
      where: { tenantId_userId: { tenantId: TENANT, userId: USER_ID } },
      include: { role: { select: { key: true } } },
    });
  });

  describe('a Keycloak subject', () => {
    const keycloak = () => request({ user: { sub: 'kc-subject-9', email: 'k@example.com', issuer: 'keycloak' } });

    it('is resolved through its identity row (provider and subject) before the membership is read', async () => {
      const { prisma, findUnique, findFirst } = fakePrisma({
        identity: { userId: KEYCLOAK_USER_ID },
        membership: { role: { key: 'viewer' } },
      });
      await expect(guardFor(prisma).canActivate(context(keycloak()))).rejects.toBeInstanceOf(ForbiddenException);
      expect(findFirst).toHaveBeenCalledWith({ where: { provider: 'keycloak', subject: 'kc-subject-9' }, select: { userId: true } });
      expect(findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenantId_userId: { tenantId: TENANT, userId: KEYCLOAK_USER_ID } } }),
      );
      expect(findFirst.mock.invocationCallOrder[0]).toBeLessThan(findUnique.mock.invocationCallOrder[0]);
    });

    it('is never used as a user id: the raw subject does not reach the membership query', async () => {
      const { prisma, findUnique } = fakePrisma({ identity: { userId: KEYCLOAK_USER_ID }, membership: { role: { key: 'responder' } } });
      await guardFor(prisma).canActivate(context(keycloak()));
      const where = (findUnique.mock.calls[0] as unknown as [{ where: { tenantId_userId: { userId: string } } }])[0].where;
      expect(where.tenantId_userId.userId).toBe(KEYCLOAK_USER_ID);
    });

    it('lets a subject with no identity row through, and reads no membership for it', async () => {
      const { prisma, findUnique } = fakePrisma({ identity: null, membership: { role: { key: 'viewer' } } });
      await expect(guardFor(prisma).canActivate(context(keycloak()))).resolves.toBe(true);
      expect(findUnique).not.toHaveBeenCalled();
    });
  });

  describe('one lookup per request', () => {
    it('reads the role once however many times the guard runs on the same request', async () => {
      const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'responder' } } });
      const req = request();
      const guard = guardFor(prisma);
      await guard.canActivate(context(req));
      await guard.canActivate(context(req));
      await guardFor(prisma).canActivate(context(req));
      expect(findUnique).toHaveBeenCalledTimes(1);
    });

    it('reads again for a different request', async () => {
      const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'responder' } } });
      const guard = guardFor(prisma);
      await guard.canActivate(context(request()));
      await guard.canActivate(context(request()));
      expect(findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe('the organization', () => {
    it('is resolved from the :slug param when PoliciesGuard recorded none', async () => {
      resolveTenantIdBySlug.mockResolvedValue(TENANT);
      const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'viewer' } } });
      await expect(guardFor(prisma).canActivate(context(request({ orgTenant: undefined })))).rejects.toBeInstanceOf(ForbiddenException);
      expect(resolveTenantIdBySlug).toHaveBeenCalledWith(prisma, 'acme');
      expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId_userId: { tenantId: TENANT, userId: USER_ID } } }));
    });

    it('lets the request through, with no lookup, when PoliciesGuard found no such organization (the route answers that case itself)', async () => {
      const { prisma, findUnique } = fakePrisma({ membership: { role: { key: 'viewer' } } });
      const unknown = request({ orgTenant: { slug: 'no-such-org', tenantId: null } });
      await expect(guardFor(prisma).canActivate(context(unknown))).resolves.toBe(true);
      expect(findUnique).not.toHaveBeenCalled();
      expect(resolveTenantIdBySlug).not.toHaveBeenCalled();
    });

    it('is a 503 when PoliciesGuard\'s organization lookup failed', async () => {
      const { prisma } = fakePrisma({ membership: { role: { key: 'responder' } } });
      const failed = request({ orgTenant: { slug: 'acme', tenantId: null, lookupFailed: true } });
      await expect(guardFor(prisma).canActivate(context(failed))).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('is a 404 when the slug names no organization', async () => {
      resolveTenantIdBySlug.mockResolvedValue(null);
      const { prisma } = fakePrisma();
      await expect(guardFor(prisma).canActivate(context(request({ orgTenant: undefined })))).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is refused when the route has neither a recorded organization nor a slug', async () => {
      const { prisma } = fakePrisma();
      await expect(guardFor(prisma).canActivate(context(request({ orgTenant: undefined, params: {} })))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('refuses a write that reaches it with no session user', async () => {
    const { prisma } = fakePrisma();
    await expect(guardFor(prisma).canActivate(context(request({ user: undefined })))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not read a failed lookup as "no role": the error propagates and the write is not allowed', async () => {
    const { prisma } = fakePrisma({ membershipError: new Error('connection reset') });
    await expect(guardFor(prisma).canActivate(context(request()))).rejects.toThrow('connection reset');
  });
});
