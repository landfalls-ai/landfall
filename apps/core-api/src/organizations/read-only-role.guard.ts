// read-only-role.guard.ts: issue #2408, specs/20261020-viewer-read-only.
//
// A member invited with the `viewer` role reads everything a member reads and
// writes nothing on an incident. The authorization model cannot say that: the
// OpenFGA relations are `admin` and `member`, and every non-admin role is
// written as `member`. So this guard reads the STORED membership role
// (`Membership.roleId` to `Role.key`), the same source `org-admin.ts` reads for
// the admin check, and refuses a write when the role is read-only.
//
// Order in `@UseGuards(...)`: SessionAuthGuard, PoliciesGuard, then this one.
// PoliciesGuard has already decided the caller may use the route at all and
// has recorded the organization it checked (`req.orgTenant`); this guard only
// narrows a member who may enter.
//
// Who it refuses: a session whose subject resolves to a user with a membership
// in the organization whose role key is in `READ_ONLY_ROLE_KEYS`. That covers
// a viewer's browser, an API key a viewer owns, and the edge session a viewer's
// agent runs under (an edge session minted from a share link carries the
// minter's user id as its subject, so the agent acts as that person).
//
// Who it lets through: reads (GET, HEAD, OPTIONS), a handler or class marked
// `@AllowReadOnlyRole()`, every other role, a member whose membership has no
// role, and a guest (a guest session names no user and has no membership).
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { orgTenantIdOf } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import type { SessionRequest } from '../onboarding/session-auth.guard';
import { READ_ONLY_ROLE_KEYS, resolveMemberRoleKey } from './org-admin';

/** Metadata key behind {@link AllowReadOnlyRole}. */
export const ALLOW_READ_ONLY_ROLE_KEY = 'landfall:allow-read-only-role';

/**
 * Marks a write route (or a whole controller) that a read-only role may still
 * call. It is for a POST that only reads, such as a batch data fetch, and for
 * a viewer's own browser presence. It is not a way to let a viewer change an
 * incident, and `read-only-role.structural.spec.ts` names every use.
 */
export const AllowReadOnlyRole = (): MethodDecorator & ClassDecorator => SetMetadata(ALLOW_READ_ONLY_ROLE_KEY, true);

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The request shape this guard reads: the session request plus the HTTP method. */
type GuardedRequest = SessionRequest & { method?: string };

/**
 * One role lookup per request, however many instances of the guard run on it.
 * Keyed by the request object, so it lives exactly as long as the request.
 */
const lookups = new WeakMap<object, Promise<string | null>>();

@Injectable()
export class ReadOnlyRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    if (SAFE_METHODS.has((request.method ?? '').toUpperCase())) return true;

    const exempt = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_READ_ONLY_ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (exempt) return true;

    // SessionAuthGuard runs first and refuses an unauthenticated request. A
    // request that reaches here without a user is a wiring mistake, and a
    // wiring mistake denies.
    if (!request.user) throw new ForbiddenException('Authentication required');

    const roleKey = await this.roleKeyOf(request);
    if (roleKey !== null && READ_ONLY_ROLE_KEYS.has(roleKey)) {
      throw new ForbiddenException(`role '${roleKey}' is read-only on incidents`);
    }
    return true;
  }

  private roleKeyOf(request: SessionRequest): Promise<string | null> {
    let lookup = lookups.get(request);
    if (!lookup) {
      lookup = this.lookupRoleKey(request);
      lookups.set(request, lookup);
    }
    return lookup;
  }

  private async lookupRoleKey(request: SessionRequest): Promise<string | null> {
    const tenantId = await this.tenantIdOf(request);
    if (tenantId === null) return null;
    return resolveMemberRoleKey(this.prisma, tenantId, request.user!);
  }

  /**
   * The organization PoliciesGuard checked for this request, or `null` when it
   * found none. A recorded `null` is only reachable on a route that opted into
   * `notFoundOnUnresolved` (the declared-intent route does, so that an unknown
   * organization and a disabled one answer with the same 404). There is no
   * membership in an organization that does not exist, so there is no role to
   * enforce, and the handler gives its own answer. Answering 404 from here would
   * make that answer differ. A lookup that failed is still a 503.
   *
   * When the route carries no organization permission (so PoliciesGuard
   * recorded nothing), the `:slug` param is resolved here, through the same
   * pre-tenant resolver.
   */
  private async tenantIdOf(request: SessionRequest): Promise<string | null> {
    if (request.orgTenant) {
      if (request.orgTenant.tenantId === null && !request.orgTenant.lookupFailed) return null;
      return orgTenantIdOf(request);
    }
    const slug = request.params?.['slug'];
    if (!slug) throw new ForbiddenException('Authorization target could not be resolved');
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return tenantId;
  }
}
