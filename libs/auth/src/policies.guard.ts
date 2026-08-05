import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  PERMISSION_METADATA_KEY,
  type PermissionRequirement,
} from './decorators';
import { OpenFgaService } from './openfga.service';
import type { AuthenticatedRequest } from './types';

/**
 * Fine-grained authorization guard backed by OpenFGA (US4, T049).
 *
 * For routes annotated with {@link RequirePermission} it resolves the target
 * object from the request, then asks {@link OpenFgaService.check} whether the
 * authenticated subject (`request.user.sub`) holds the declared relation on
 * that object. Routes with no permission metadata are left untouched (they are
 * governed by {@link JwtAuthGuard} / {@link RolesGuard} instead).
 *
 * Default-deny throughout: a missing user, an object that cannot be resolved,
 * or a negative/errored check all yield {@link ForbiddenException}.
 */
@Injectable()
export class PoliciesGuard implements CanActivate {
  private readonly logger = new Logger(PoliciesGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly openfga: OpenFgaService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<
      PermissionRequirement | undefined
    >(PERMISSION_METADATA_KEY, [context.getHandler(), context.getClass()]);

    // No permission declared → this guard has nothing to enforce.
    if (!requirement) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    const subjectId = request.user?.sub;
    if (!subjectId) {
      throw new ForbiddenException('Authentication required');
    }

    // feature 024: an incident-scoped edge/guest session is itself a validated
    // participant grant for exactly its incident (SessionAuthGuard already
    // enforced the slug/incident match). Honor it on routes bound to that same
    // incident so guests/edge agents can contribute without an OpenFGA tuple.
    // Org-level admin routes have no incidentId param, so this never widens them.
    const edge = request.user?.edge;
    if (edge) {
      const params = request.params ?? {};
      const slug = params['slug'];
      const incidentId = params['incidentId'] ?? params['id'];
      if (slug === edge.slug && incidentId === edge.incidentId) {
        return true;
      }
    }

    const subject = this.openfga.userSubject(subjectId);

    const object = await this.resolveObject(requirement, request);
    if (!object) {
      if (requirement.notFoundOnUnresolved) {
        // No object exists to check a tuple against, so there is nothing left
        // for this guard to enforce — let the handler's own logic answer
        // (and, for `organization`, produce whatever response it gives an
        // org that exists but the caller isn't entitled to use the feature
        // for, so the two stay indistinguishable). See the option's doc
        // comment for why this is opt-in rather than the default.
        return true;
      }
      throw new ForbiddenException('Authorization target could not be resolved');
    }

    const allowed = await this.openfga.check(
      subject,
      requirement.relation,
      object,
    );
    if (!allowed) {
      throw new ForbiddenException('Insufficient permission');
    }

    return true;
  }

  /**
   * Builds the OpenFGA object id for the requirement, or `undefined` when it
   * cannot be determined (which the caller treats as a denial).
   *
   * - `organization`: prefers the tenant id already resolved onto the
   *   request-scoped {@link TenantContext} (by the tenant middleware). If that
   *   is absent, falls back to the `:slug` route param (name overridable via
   *   `opts.param`, default `slug`) and resolves it to a tenant id through the
   *   {@link PrismaService}.
   * - `incident`: reads the incident id straight from the route params
   *   (`opts.param`, default `id`).
   */
  private async resolveObject(
    requirement: PermissionRequirement,
    request: AuthenticatedRequest,
  ): Promise<string | undefined> {
    if (requirement.objectType === 'incident') {
      const paramName = requirement.param ?? 'id';
      const incidentId = request.params?.[paramName];
      return incidentId
        ? this.openfga.incidentObject(incidentId)
        : undefined;
    }

    // organization
    const tenantId = await this.resolveTenantId(requirement, request);
    return tenantId ? this.openfga.orgObject(tenantId) : undefined;
  }

  /** Resolves the tenant id for an `organization` permission check. */
  private async resolveTenantId(
    requirement: PermissionRequirement,
    request: AuthenticatedRequest,
  ): Promise<string | undefined> {
    const fromContext = request.tenantContext?.tenantId;
    if (fromContext) {
      return fromContext;
    }

    const paramName = requirement.param ?? 'slug';
    const slug = request.params?.[paramName];
    if (!slug) {
      return undefined;
    }

    try {
      // Pre-tenant by construction (we are resolving WHICH tenant this request
      // is for), so this must use the `SECURITY DEFINER` resolver — a direct
      // read is RLS default-denied under `landfall_app`. See
      // `resolveTenantIdBySlug`.
      return await resolveTenantIdBySlug(this.prisma, slug);
    } catch (error) {
      this.logger.warn(
        `Tenant lookup failed for slug "${slug}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }
}
