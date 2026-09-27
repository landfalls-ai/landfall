// policies-guard.spec.ts — the `notFoundOnUnresolved` opt-out, exhaustively.
//
// THE ASSERTION THIS FILE EXISTS FOR: an errored tenant lookup must DENY, and
// must never be mistaken for "the organization does not exist".
//
// Before this, `resolveTenantId` caught every error from
// `resolveTenantIdBySlug` and returned the same `undefined` an unknown slug
// returns. On a route that opts into `notFoundOnUnresolved` (declared-intent,
// story #192/#231) that made a transient database failure — pool blip,
// statement timeout, brief unavailability — skip the OpenFGA `member` check
// entirely and let the request reach the handler. The handler then resolves the
// same slug a second time, with no try/catch of its own; if the blip has
// cleared by then it gets the real tenant id and acts on it, for a caller who
// was never checked against that organization at all.
//
// The guard is exercised over a fake Prisma rather than a mocked
// `resolveTenantIdBySlug`, so the real absent-vs-errored contract of that
// resolver (`undefined` for an unknown slug, throw for a genuine failure) is
// part of what is under test.
import { ForbiddenException, InternalServerErrorException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import { PoliciesGuard } from '../src/policies.guard';
import { orgTenantIdOf, PERMISSION_METADATA_KEY, type PermissionRequirement } from '../src/decorators';
import type { Authorizer } from '../src/authorizer';
import type { AuthenticatedRequest } from '../src/types';

const TENANT = 'org-b-tenant-id';

/** A Prisma stand-in whose slug lookup resolves, misses, or fails. */
type LookupBehaviour =
  | { kind: 'resolves'; tenantId: string }
  | { kind: 'misses' }
  | { kind: 'fails' };

function fakePrisma(behaviour: LookupBehaviour): PrismaService {
  return {
    $queryRaw: async (): Promise<Array<{ id: string | null }>> => {
      if (behaviour.kind === 'fails') {
        // Not a Prisma `42883 undefined_function`, so `resolveTenantIdBySlug`
        // propagates it rather than taking its pre-migration fallback — which
        // is exactly the case the guard used to swallow.
        throw new Error('Timed out fetching a new connection from the pool');
      }
      return [{ id: behaviour.kind === 'resolves' ? behaviour.tenantId : null }];
    },
  } as unknown as PrismaService;
}

/** An Authorizer stand-in that records whether it was consulted at all. */
function fakeOpenFga(allowed: boolean): Authorizer & { checks: string[] } {
  const checks: string[] = [];
  return {
    name: 'fake',
    checks,
    capabilities: () => ({ listObjects: false, consistency: 'strong' as const }),
    check: async (subject: string, relation: string, object: string) => {
      checks.push(`${subject}#${relation}@${object}`);
      return allowed;
    },
    writeTuples: async () => undefined,
    deleteTuples: async () => undefined,
  };
}

function context(
  requirement: PermissionRequirement | undefined,
  request: Partial<AuthenticatedRequest>,
): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request as AuthenticatedRequest }),
  } as unknown as ExecutionContext;
}

function guardFor(
  requirement: PermissionRequirement | undefined,
  behaviour: LookupBehaviour,
  allowed = true,
) {
  const openfga = fakeOpenFga(allowed);
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === PERMISSION_METADATA_KEY ? requirement : undefined,
  };
  const guard = new PoliciesGuard(
    reflector as never,
    openfga,
    fakePrisma(behaviour),
  );
  return { guard, openfga };
}

const MEMBER_OPT_OUT: PermissionRequirement = {
  relation: 'member',
  objectType: 'organization',
  param: 'slug',
  notFoundOnUnresolved: true,
};

const MEMBER_STRICT: PermissionRequirement = {
  relation: 'member',
  objectType: 'organization',
  param: 'slug',
};

const request = (params: Record<string, string> = { slug: 'org-b' }) =>
  ({ user: { sub: 'user-1' }, params }) as unknown as AuthenticatedRequest;

describe('PoliciesGuard — notFoundOnUnresolved', () => {
  // THE REGRESSION. Was: `true` (bypass). Now: denied, and OpenFGA never
  // consulted because there was nothing valid to consult it about.
  it('DENIES when the tenant lookup errors, even with the opt-out set', async () => {
    const { guard, openfga } = guardFor(MEMBER_OPT_OUT, { kind: 'fails' });
    await expect(guard.canActivate(context(MEMBER_OPT_OUT, request()))).rejects.toThrow(
      ForbiddenException,
    );
    expect(openfga.checks).toEqual([]);
  });

  it('still lets a CONFIRMED-absent organization through, so the handler answers', async () => {
    const { guard, openfga } = guardFor(MEMBER_OPT_OUT, { kind: 'misses' });
    await expect(
      guard.canActivate(context(MEMBER_OPT_OUT, request({ slug: 'no-such-org' }))),
    ).resolves.toBe(true);
    // No object exists, so there was no tuple to check — not a skipped check.
    expect(openfga.checks).toEqual([]);
  });

  it('denies an errored lookup on a route without the opt-out too', async () => {
    const { guard } = guardFor(MEMBER_STRICT, { kind: 'fails' });
    await expect(guard.canActivate(context(MEMBER_STRICT, request()))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('denies a confirmed-absent organization without the opt-out', async () => {
    const { guard } = guardFor(MEMBER_STRICT, { kind: 'misses' });
    await expect(guard.canActivate(context(MEMBER_STRICT, request()))).rejects.toThrow(
      ForbiddenException,
    );
  });

  // A misdeclared requirement establishes nothing, so it must not be read as
  // absence either — otherwise the opt-out silently unguards the whole route.
  it('DENIES when the route carries no slug param, even with the opt-out set', async () => {
    const { guard, openfga } = guardFor(MEMBER_OPT_OUT, { kind: 'resolves', tenantId: TENANT });
    await expect(
      guard.canActivate(context(MEMBER_OPT_OUT, request({}))),
    ).rejects.toThrow(ForbiddenException);
    expect(openfga.checks).toEqual([]);
  });

  it('checks the resolved organization and allows a member', async () => {
    const { guard, openfga } = guardFor(MEMBER_OPT_OUT, {
      kind: 'resolves',
      tenantId: TENANT,
    });
    await expect(guard.canActivate(context(MEMBER_OPT_OUT, request()))).resolves.toBe(
      true,
    );
    expect(openfga.checks).toEqual([`user:user-1#member@organization:${TENANT}`]);
  });

  it('denies a non-member of a resolved organization', async () => {
    const { guard, openfga } = guardFor(
      MEMBER_OPT_OUT,
      { kind: 'resolves', tenantId: TENANT },
      false,
    );
    await expect(guard.canActivate(context(MEMBER_OPT_OUT, request()))).rejects.toThrow(
      ForbiddenException,
    );
    // The opt-out must not soften a genuine negative check.
    expect(openfga.checks).toEqual([`user:user-1#member@organization:${TENANT}`]);
  });

  it('prefers an already-resolved TenantContext over the slug lookup', async () => {
    // The fake would THROW if consulted, so a pass here proves it wasn't.
    const { guard, openfga } = guardFor(MEMBER_OPT_OUT, { kind: 'fails' });
    const req = {
      user: { sub: 'user-1' },
      params: { slug: 'org-b' },
      tenantContext: { tenantId: TENANT },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(context(MEMBER_OPT_OUT, req))).resolves.toBe(true);
    expect(openfga.checks).toEqual([`user:user-1#member@organization:${TENANT}`]);
  });
});

describe('PoliciesGuard — unaffected paths', () => {
  it('is inert on a route with no permission metadata', async () => {
    const { guard, openfga } = guardFor(undefined, { kind: 'fails' });
    await expect(guard.canActivate(context(undefined, {}))).resolves.toBe(true);
    expect(openfga.checks).toEqual([]);
  });

  it('denies an unauthenticated caller before resolving anything', async () => {
    const { guard } = guardFor(MEMBER_OPT_OUT, { kind: 'fails' });
    await expect(
      guard.canActivate(context(MEMBER_OPT_OUT, { params: { slug: 'org-b' } })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('denies an incident requirement with no incident param', async () => {
    const requirement: PermissionRequirement = {
      relation: 'approver',
      objectType: 'incident',
      notFoundOnUnresolved: true,
    };
    const { guard, openfga } = guardFor(requirement, { kind: 'misses' });
    await expect(guard.canActivate(context(requirement, request({})))).rejects.toThrow(
      ForbiddenException,
    );
    expect(openfga.checks).toEqual([]);
  });

  it('honors a feature-024 edge session bound to the same incident', async () => {
    const requirement: PermissionRequirement = {
      relation: 'member',
      objectType: 'incident',
    };
    const { guard, openfga } = guardFor(requirement, { kind: 'fails' });
    const req = {
      user: { sub: 'guest-1', edge: { slug: 'org-b', incidentId: 'inc-1' } },
      params: { slug: 'org-b', incidentId: 'inc-1' },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(context(requirement, req))).resolves.toBe(true);
    expect(openfga.checks).toEqual([]);
  });
});

// THE AUTHORIZATION-BYPASS REGRESSION.
//
// The edge short-circuit above returned `true` for ANY declared relation, on the
// comment's stated assumption that "org-level admin routes have no incidentId
// param, so this never widens them". Three shipped routes disprove it:
// `ChatBridgeController`'s bind/approve/revoke and
// `VoiceRetentionController.expireNow` are all
// `@RequirePermission('admin', …)` on an `o/:slug/incidents/:incidentId/…` path.
// A redeemed war-room share ticket — a guest, with no membership of the
// organization at all — therefore cleared an `admin` gate outright: bind a Slack
// bridge to a customer workspace, grant its own standing approval, and every
// room entry starts posting itself with no human approval anywhere (Principle
// V). The short-circuit is now allow-listed to `member`.
describe('PoliciesGuard — an edge ticket is not an organization role', () => {
  const ADMIN_ON_ORG: PermissionRequirement = {
    relation: 'admin',
    objectType: 'organization',
    param: 'slug',
  };

  /** A redeemed share ticket, on a route bound to exactly its own incident —
   * the shape the short-circuit is built to recognize. */
  const edgeRequest = (sub: string) =>
    ({
      user: { sub, edge: { slug: 'org-b', incidentId: 'inc-1' } },
      params: { slug: 'org-b', incidentId: 'inc-1' },
    }) as unknown as AuthenticatedRequest;

  it('DENIES a guest edge session on an admin route bound to its own incident', async () => {
    // `allowed: false` stands in for OpenFGA's real answer about a
    // `guest:<uuid>` subject: there is no tuple, so there is no adminship.
    const { guard, openfga } = guardFor(
      ADMIN_ON_ORG,
      { kind: 'resolves', tenantId: TENANT },
      false,
    );
    await expect(
      guard.canActivate(context(ADMIN_ON_ORG, edgeRequest('guest:9f1c'))),
    ).rejects.toThrow(ForbiddenException);
    // And the check was actually PERFORMED rather than skipped — that is the
    // whole difference from the old behaviour, which returned `true` having
    // consulted nothing.
    expect(openfga.checks).toEqual([`user:guest:9f1c#admin@organization:${TENANT}`]);
  });

  it('still answers from the caller’s real role, so a genuine admin is unaffected', async () => {
    const { guard, openfga } = guardFor(
      ADMIN_ON_ORG,
      { kind: 'resolves', tenantId: TENANT },
      true,
    );
    await expect(
      guard.canActivate(context(ADMIN_ON_ORG, edgeRequest('user-owner'))),
    ).resolves.toBe(true);
    expect(openfga.checks).toEqual([`user:user-owner#admin@organization:${TENANT}`]);
  });

  it('keeps short-circuiting the member relation the war-room surface depends on', async () => {
    // The fake Prisma THROWS if consulted and the fake OpenFGA would deny, so a
    // pass here proves the short-circuit still fires for `member` — narrowing it
    // must not have taken chat/timeline/presence away from guests.
    const { guard, openfga } = guardFor(MEMBER_STRICT, { kind: 'fails' }, false);
    await expect(
      guard.canActivate(context(MEMBER_STRICT, edgeRequest('guest:9f1c'))),
    ).resolves.toBe(true);
    expect(openfga.checks).toEqual([]);
  });

  it('denies an edge session on an admin route for a DIFFERENT incident', async () => {
    const { guard } = guardFor(ADMIN_ON_ORG, { kind: 'resolves', tenantId: TENANT }, false);
    const req = {
      user: { sub: 'guest:9f1c', edge: { slug: 'org-b', incidentId: 'inc-1' } },
      params: { slug: 'org-b', incidentId: 'inc-2' },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(context(ADMIN_ON_ORG, req))).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('PoliciesGuard — records the organization it checked (@OrgTenantId)', () => {
  it('records the resolved tenant for the handler', async () => {
    const { guard } = guardFor(MEMBER_STRICT, { kind: 'resolves', tenantId: TENANT });
    const req = request();
    await guard.canActivate(context(MEMBER_STRICT, req));
    expect(req.orgTenant).toEqual({ slug: 'org-b', tenantId: TENANT });
    expect(orgTenantIdOf(req)).toBe(TENANT);
  });

  it('records a confirmed-absent organization, which the decorator turns into a 404', async () => {
    const { guard } = guardFor(MEMBER_OPT_OUT, { kind: 'misses' });
    const req = request();
    await expect(guard.canActivate(context(MEMBER_OPT_OUT, req))).resolves.toBe(true);
    expect(req.orgTenant).toEqual({ slug: 'org-b', tenantId: null });
    expect(() => orgTenantIdOf(req)).toThrow(NotFoundException);
  });

  it('records a tenant taken from TenantContext', async () => {
    const { guard } = guardFor(MEMBER_STRICT, { kind: 'fails' });
    const req = {
      user: { sub: 'user-1' },
      params: { slug: 'org-b' },
      tenantContext: { tenantId: TENANT },
    } as unknown as AuthenticatedRequest;
    await guard.canActivate(context(MEMBER_STRICT, req));
    expect(orgTenantIdOf(req)).toBe(TENANT);
  });

  it('records the tenant on the edge short-circuit too, without an authz check', async () => {
    const { guard, openfga } = guardFor(MEMBER_STRICT, { kind: 'resolves', tenantId: TENANT }, false);
    const req = {
      user: { sub: 'guest:1', edge: { slug: 'org-b', incidentId: 'inc-1' } },
      params: { slug: 'org-b', incidentId: 'inc-1' },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(context(MEMBER_STRICT, req))).resolves.toBe(true);
    expect(openfga.checks).toEqual([]);
    expect(orgTenantIdOf(req)).toBe(TENANT);
  });

  it('answers 503, not a wiring error, when the edge-path lookup errored', async () => {
    const { guard } = guardFor(MEMBER_STRICT, { kind: 'fails' });
    const req = {
      user: { sub: 'guest:1', edge: { slug: 'org-b', incidentId: 'inc-1' } },
      params: { slug: 'org-b', incidentId: 'inc-1' },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(context(MEMBER_STRICT, req))).resolves.toBe(true);
    expect(() => orgTenantIdOf(req)).toThrow(ServiceUnavailableException);
  });

  it('fails loudly when the guard resolved no organization for the route', () => {
    expect(() => orgTenantIdOf(request())).toThrow(InternalServerErrorException);
  });
});
