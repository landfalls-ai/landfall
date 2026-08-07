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
/**
 * The outcome of resolving a permission's target object.
 *
 * Three states, not two, and the distinction is load-bearing: `absent` means
 * the lookup ran and positively established there is no such object, while
 * `indeterminate` means we never found out (the lookup errored, or the route
 * carries no param to resolve from). Only `absent` is safe for
 * `notFoundOnUnresolved` to trust — collapsing the two would let a transient
 * database failure be read as "confirmed nonexistent" and skip the OpenFGA
 * check on a route that opted in, which is an authorization bypass rather than
 * a denial.
 */
type ObjectResolution =
  | { kind: 'resolved'; object: string }
  | { kind: 'absent' }
  | { kind: 'indeterminate' };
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

    const resolution = await this.resolveObject(requirement, request);
    if (resolution.kind !== 'resolved') {
      if (resolution.kind === 'absent' && requirement.notFoundOnUnresolved) {
        // The lookup ran and established there is no such object, so there is
        // no tuple to check and nothing left for this guard to enforce — let
        // the handler's own logic answer (and, for `organization`, produce
        // whatever response it gives an org that exists but the caller isn't
        // entitled to use the feature for, so the two stay indistinguishable).
        // See the option's doc comment for why this is opt-in.
        //
        // `indeterminate` deliberately does NOT take this branch: we never
        // established absence, so skipping the check would be a bypass.
        return true;
      }
      throw new ForbiddenException('Authorization target could not be resolved');
    }

    const allowed = await this.openfga.check(
      subject,
      requirement.relation,
      resolution.object,
    );
    if (!allowed) {
      throw new ForbiddenException('Insufficient permission');
    }

    return true;
  }

  /**
   * Builds the OpenFGA object id for the requirement, or reports why it could
   * not be built (see {@link ObjectResolution} — the caller denies on anything
   * other than `resolved`, and only honors `notFoundOnUnresolved` on `absent`).
   *
   * - `organization`: prefers the tenant id already resolved onto the
   *   request-scoped {@link TenantContext} (by the tenant middleware). If that
   *   is absent, falls back to the `:slug` route param (name overridable via
   *   `opts.param`, default `slug`) and resolves it to a tenant id through the
   *   {@link PrismaService}.
   * - `incident`: reads the incident id straight from the route params
   *   (`opts.param`, default `id`).
   *
   * A missing route param is `indeterminate`, not `absent`: it means this
   * requirement is misdeclared for the route it sits on (we never looked
   * anything up, so we established nothing), and a misdeclaration must deny
   * rather than open a hole on a route that set `notFoundOnUnresolved`.
   */
  private async resolveObject(
    requirement: PermissionRequirement,
    request: AuthenticatedRequest,
  ): Promise<ObjectResolution> {
    if (requirement.objectType === 'incident') {
      const paramName = requirement.param ?? 'id';
      const incidentId = request.params?.[paramName];
      return incidentId
        ? { kind: 'resolved', object: this.openfga.incidentObject(incidentId) }
        : { kind: 'indeterminate' };
    }

    // organization
    const tenantId = await this.resolveTenantId(requirement, request);
    if (tenantId.kind !== 'resolved') {
      return tenantId;
    }
    return { kind: 'resolved', object: this.openfga.orgObject(tenantId.object) };
  }

  /**
   * Resolves the tenant id for an `organization` permission check.
   *
   * A lookup failure is reported as `indeterminate` and never as `absent`. It
   * used to be swallowed into the same "unresolved" signal as a slug that does
   * not exist, which meant a pool blip or statement timeout on a route with
   * `notFoundOnUnresolved` skipped the OpenFGA check outright — and the handler
   * would then resolve the same slug again, successfully, and act on a tenant
   * the caller was never checked against.
   */
  private async resolveTenantId(
    requirement: PermissionRequirement,
    request: AuthenticatedRequest,
  ): Promise<ObjectResolution> {
    const fromContext = request.tenantContext?.tenantId;
    if (fromContext) {
      return { kind: 'resolved', object: fromContext };
    }

    const paramName = requirement.param ?? 'slug';
    const slug = request.params?.[paramName];
    if (!slug) {
      return { kind: 'indeterminate' };
    }

    try {
      // Pre-tenant by construction (we are resolving WHICH tenant this request
      // is for), so this must use the `SECURITY DEFINER` resolver — a direct
      // read is RLS default-denied under `landfall_app`. See
      // `resolveTenantIdBySlug`.
      const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
      return tenantId
        ? { kind: 'resolved', object: tenantId }
        : { kind: 'absent' };
    } catch (error) {
      this.logger.warn(
        `Tenant lookup failed for slug "${slug}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { kind: 'indeterminate' };
    }
  }
}
