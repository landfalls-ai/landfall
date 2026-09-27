import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { AUTHORIZER, incidentObject, orgObject, userSubject, type Authorizer } from './authorizer';
import {
  PERMISSION_METADATA_KEY,
  type PermissionRequirement,
} from './decorators';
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

/**
 * The ONLY relations an incident-scoped edge/guest ticket can satisfy on its
 * own, without an OpenFGA tuple.
 *
 * ⚠️ AN ALLOW-LIST, NOT A DENY-LIST, AND THAT DIRECTION IS THE POINT. The edge
 * short-circuit below used to return `true` for ANY declared relation, on the
 * stated assumption that "org-level admin routes have no incidentId param, so
 * this never widens them". The assumption was false, and the fix is to enforce
 * it here rather than to keep asserting it in a comment: shipped
 * `@RequirePermission('admin', …)` routes DO carry one —
 * `ChatBridgeController`'s bind/approve/revoke on
 * `o/:slug/incidents/:incidentId/oncall/chat-bridge`, and
 * `VoiceRetentionController.expireNow` on
 * `o/:slug/incidents/:incidentId/voice/recordings/:recordingId/expire` — so a
 * redeemed share ticket cleared an admin gate with no membership at all.
 *
 * A ticket is evidence of PARTICIPATION in one incident. It is not evidence of
 * an organization role. Anything above `member` therefore falls through to the
 * real OpenFGA check below, which answers with the caller's ACTUAL role: a
 * guest's `guest:<uuid>` subject has no tuple and is refused, and a member's
 * subject gets whatever they genuinely hold.
 *
 * Default-deny by construction: a relation introduced later is not
 * edge-satisfiable until someone adds it here on purpose.
 */
const EDGE_SATISFIABLE_RELATIONS: ReadonlySet<string> = new Set(['member']);

@Injectable()
export class PoliciesGuard implements CanActivate {
  private readonly logger = new Logger(PoliciesGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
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
    // incident so guests/edge agents can contribute without an OpenFGA tuple —
    // but ONLY for the relations a participant genuinely is. See
    // {@link EDGE_SATISFIABLE_RELATIONS} for why the allow-list replaced the
    // old "this never widens admin routes" assumption, which was untrue.
    //
    // ⚠️ THIS IS STILL NOT A SUBSTITUTE FOR A ROUTE'S OWN CHECK. Even inside the
    // allow-list, `member` here means "holds a redeemed ticket for this
    // incident" and NOT "is a member of this organization" — a war-room guest
    // has no membership at all. A `member`-declared route that a guest must not
    // reach has to say so itself; `SignalsController.invoke` and
    // `GuardrailDecisionsController` do exactly that, by verifying a live
    // `SignalsProxyGrant` (never minted for a guest) on every request.
    const edge = request.user?.edge;
    if (edge && EDGE_SATISFIABLE_RELATIONS.has(requirement.relation)) {
      const params = request.params ?? {};
      const slug = params['slug'];
      const incidentId = params['incidentId'] ?? params['id'];
      if (slug === edge.slug && incidentId === edge.incidentId) {
        if (requirement.objectType === 'organization') {
          // No permission check on this path, but the handler still needs
          // the tenant (`@OrgTenantId()`); resolving it here records it.
          await this.resolveTenantId(requirement, request);
        }
        return true;
      }
    }

    const subject = userSubject(subjectId);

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

    const allowed = await this.authz.check(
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
        ? { kind: 'resolved', object: incidentObject(incidentId) }
        : { kind: 'indeterminate' };
    }

    // organization
    const tenantId = await this.resolveTenantId(requirement, request);
    if (tenantId.kind !== 'resolved') {
      return tenantId;
    }
    return { kind: 'resolved', object: orgObject(tenantId.object) };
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
    const paramName = requirement.param ?? 'slug';
    const slug = request.params?.[paramName];

    const fromContext = request.tenantContext?.tenantId;
    if (fromContext) {
      request.orgTenant = { slug: slug ?? request.tenantContext?.slug ?? '', tenantId: fromContext };
      return { kind: 'resolved', object: fromContext };
    }

    if (!slug) {
      return { kind: 'indeterminate' };
    }

    try {
      // Pre-tenant by construction (we are resolving WHICH tenant this request
      // is for), so this must use the `SECURITY DEFINER` resolver — a direct
      // read is RLS default-denied under `landfall_app`. See
      // `resolveTenantIdBySlug`.
      const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
      // Recorded for the handler, so it acts on exactly the tenant checked
      // here rather than resolving the slug a second time.
      request.orgTenant = { slug, tenantId: tenantId ?? null };
      return tenantId
        ? { kind: 'resolved', object: tenantId }
        : { kind: 'absent' };
    } catch (error) {
      request.orgTenant = { slug, tenantId: null, lookupFailed: true };
      this.logger.warn(
        `Tenant lookup failed for slug "${slug}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { kind: 'indeterminate' };
    }
  }
}
