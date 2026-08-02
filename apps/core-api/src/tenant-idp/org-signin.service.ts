// org-signin.service.ts — feature 045, FR-001/FR-002/FR-003/FR-008/FR-009.
//
// ── THE POINT OF THIS FILE ────────────────────────────────────────────────
// Feature 043 built `resolveAuthBranch` and called it "THE ONE PLACE the three
// authentication branches are chosen", naming web sign-in as its first
// consumer. That consumer never existed: the function had ZERO non-test callers
// anywhere in `apps/` or `libs/`. This is it. It is the only one, and it must
// stay the only one — 043's SC-010 is verified by there being exactly one
// decision site, and FR-016 forbids touching the resolver itself.
//
// So this service does exactly two things: read the facts the resolver needs,
// and project its answer onto the wire. It decides nothing.
//
// ── THE SECOND THING THIS FILE IS FOR ─────────────────────────────────────
// The lookup is unauthenticated by necessity — the caller has not signed in
// yet, and cannot, until they know how. That makes it an enumeration surface,
// and FR-009 requires that a slug which does not exist be indistinguishable
// from a plain password organization in BOTH the body and the timing.
//
// The body half is easy and is handled by construction: an unknown slug is
// resolved through the SAME `resolveAuthBranch` call, against a synthetic
// record carrying the defaults a plain password organization has. The output is
// therefore the same object the same function produces, not a hand-copied
// literal that could drift out of sync the next time the resolver's step 5
// changes.
//
// The timing half is what `methodsFor` is shaped around: it runs a FIXED
// two-query plan whatever the slug. There is no early return for "no such
// organization", because an early return is exactly the observable difference.
// The second query runs against UNMATCHABLE_TENANT_ID, a well-formed UUID that
// is never assigned, so it does the same index work and finds nothing.

import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  resolveAuthBranch,
  type BranchOrganization,
  type BranchResolution,
} from '@landfall/auth';
import type { OrgAuthMethodsView, OrgAuthMethodView } from '@landfall/contracts';

/**
 * A well-formed UUID that is never assigned to any organization.
 *
 * Used as the `tenantId` of the provider lookup when the organization does not
 * exist, so the query COUNT and SHAPE do not vary with existence. Skipping the
 * query for an unknown slug would be a timing oracle; issuing it against a
 * value that cannot match costs one index probe and removes the signal.
 */
export const UNMATCHABLE_TENANT_ID = '00000000-0000-0000-0000-000000000000';

/** The organization facts, plus whether the row actually existed. */
export interface ResolvedBranch {
  resolution: BranchResolution;
  /** The real organization, or `null` when the slug names nothing. */
  organization: { id: string; slug: string; name: string; sessionGeneration: number } | null;
}

@Injectable()
export class OrgSignInService {
  private readonly logger = new Logger(OrgSignInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /**
   * THE ONLY CALL TO `resolveAuthBranch` IN `apps/`.
   *
   * `userId` is accepted because the resolver's step 4 (the owner break-glass)
   * depends on it — but the pre-auth caller has none, and 045's FR-006 records
   * that decision explicitly: there is NO self-service break-glass, so a
   * pre-auth resolution of an `sso_required` organization offers no password
   * branch at all. The parameter exists for the authenticated callers
   * (`POST /auth/login` after the credential is verified, and the org switch),
   * not to sneak an identity into the anonymous path.
   */
  async resolveBranch(slug: string, userId?: string): Promise<ResolvedBranch> {
    // ── QUERY 1 — always issued.
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        isInternal: true,
        ssoRequired: true,
        ownerUserId: true,
        sessionGeneration: true,
      },
    });

    // ── QUERY 2 — ALSO always issued. For an unknown slug it runs against a
    //    value that cannot match, which is the whole reason it is not skipped.
    const provider = await this.prisma.tenantIdentityProvider.findUnique({
      where: { tenantId: org?.id ?? UNMATCHABLE_TENANT_ID },
      select: { id: true, displayName: true, status: true },
    });

    // The synthetic record for an unknown slug carries the defaults of a plain
    // password organization, so the resolver's own step 5 produces the answer.
    const branchOrg: BranchOrganization = {
      id: org?.id ?? UNMATCHABLE_TENANT_ID,
      slug,
      isInternal: org?.isInternal ?? false,
      ssoRequired: org?.ssoRequired ?? false,
      ownerUserId: org?.ownerUserId ?? null,
      provider: provider ?? null,
    };

    const keycloak = this.config.keycloakOptional;
    const resolution = resolveAuthBranch({
      organization: branchOrg,
      ...(userId ? { userId } : {}),
      tenantIdpEnabled: this.config.tenantIdp.enabled,
      ...(keycloak ? { keycloakIssuer: keycloakIssuerOf(keycloak.url, keycloak.realm) } : {}),
      publicBaseUrl: this.config.publicBaseUrl,
    });

    return {
      resolution,
      organization: org
        ? {
            id: org.id,
            slug: org.slug,
            name: org.name,
            sessionGeneration: org.sessionGeneration,
          }
        : null,
    };
  }

  /**
   * The anonymous wire answer (contracts/org-signin.md §1).
   *
   * ALWAYS `200`, never a 404 — a 404 for an unknown slug would be precisely
   * the oracle this endpoint exists not to be.
   */
  async methodsFor(slug: string): Promise<OrgAuthMethodsView> {
    const { resolution, organization } = await this.resolveBranch(slug);

    if (resolution.branches.length === 0) {
      // FAIL CLOSED (FR-003). An empty list is ALWAYS an operator problem, so
      // it is recorded where operators look — and nowhere the caller can see.
      // A password fallback here would re-create exactly the privilege
      // confusion 043's FR-050 exists to remove.
      await this.recordUnavailable(organization?.id ?? null, slug, resolution.operatorError);
      return { methods: [] };
    }

    return { methods: resolution.branches.map((branch) => this.project(branch, slug)) };
  }

  /**
   * Project one `AuthBranch` onto the wire, dropping everything an anonymous
   * caller may not have: the provider's internal id, its display name, and the
   * Keycloak issuer (FR-008; data-model.md §1 has the field-by-field table).
   */
  private project(branch: BranchResolution['branches'][number], slug: string): OrgAuthMethodView {
    switch (branch.kind) {
      case 'password':
        return { kind: 'password' };
      case 'tenant-oidc':
        // `startUrl` is built by the resolver from the slug the caller already
        // supplied; `providerId` and `displayName` are dropped.
        return { kind: 'sso', startUrl: branch.startUrl };
      case 'keycloak':
        // The ISSUER is not returned. The caller gets a Landfall-side start URL
        // and learns the issuer only by being redirected to it, which is
        // unavoidable and is the residual FR-008 states plainly.
        return { kind: 'keycloak', startUrl: this.keycloakStartUrl(slug) };
    }
  }

  /** `/o/:slug/auth/keycloak/start` — deliberately NOT under `/auth/`, which Caddy proxies. */
  keycloakStartUrl(slug: string): string {
    return `${this.config.publicBaseUrl.replace(/\/$/, '')}/o/${encodeURIComponent(slug)}/auth/keycloak/start`;
  }

  /** The tenant-OIDC start URL, when the resolution offers one. */
  static startUrlOf(resolution: BranchResolution): string | undefined {
    const sso = resolution.branches.find((b) => b.kind === 'tenant-oidc');
    return sso && sso.kind === 'tenant-oidc' ? sso.startUrl : undefined;
  }

  /**
   * FR-003 + FR-007. The lockout is on the record BEFORE anyone calls support,
   * so an operator-assisted restoration has something to be restoring from —
   * and so a silently-broken organization cannot sit undiscovered.
   */
  private async recordUnavailable(
    tenantId: string | null,
    slug: string,
    operatorError: string | undefined,
  ): Promise<void> {
    this.logger.error(
      `sign-in unavailable for organization "${slug}": ${operatorError ?? 'no authentication branch is available'}`,
    );
    if (!tenantId) return;
    await this.audit
      .record({
        tenantId,
        actorType: 'system',
        actorId: 'org-signin',
        action: 'auth.branch_unavailable',
        targetType: 'organization',
        targetId: tenantId,
        outcome: 'denied',
        metadata: { slug, operatorError: operatorError ?? null },
      })
      .catch(() => undefined);
  }
}

/**
 * The Keycloak issuer, built with the SAME expression
 * `libs/auth/src/token-verifier.ts` uses to pin it. Two spellings of one URL is
 * how a relying party ends up redirecting to an issuer its own verifier will
 * reject.
 */
export function keycloakIssuerOf(url: string, realm: string): string {
  return `${url.replace(/\/$/, '')}/realms/${realm}`;
}
