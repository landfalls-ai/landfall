// keycloak-auth.service.ts — feature 045, US1 / FR-015 / FR-022.
//
// ── The gap this closes ───────────────────────────────────────────────────
// `keycloak-org-gate.ts` correctly ACCEPTS Keycloak-issued tokens for an
// internal organization. Nothing in the browser could ever obtain one: there
// was no redirect to Keycloak anywhere in `apps/web`. The `landfall`
// organization was therefore nominally on Keycloak while actually
// authenticating by password — the exact privilege confusion 043's FR-050
// exists to eliminate. This file is the missing half.
//
// ── What it deliberately reuses ───────────────────────────────────────────
// Everything. `SignInStateStore` is the isolation anchor (the organization is
// written server-side BEFORE Keycloak is contacted and read back at the
// callback, so no token claim ever selects a tenant). `OidcClientFactory` is
// the one file that touches `openid-client` and therefore the one place the
// protocol checks happen. `SessionIssuer` mints the same session shape every
// other credential path mints. Not one of those is re-implemented here.
//
// ── The one thing it does differently, and why ────────────────────────────
// Keycloak's endpoints are CONSTRUCTED from the configured issuer, not
// discovered over the network (research D2). Three reasons: beginning a sign-in
// must not depend on a provider being reachable at that instant (043 made this
// an explicit property); there is nowhere to cache a discovery document,
// because Keycloak is not a tenant provider and has no row, and adding one is a
// schema change this feature is forbidden from making; and Keycloak's OIDC
// paths are fixed by Keycloak itself, not guessed. The TOKEN EXCHANGE AND
// ID-TOKEN VALIDATION ARE STILL `openid-client`'s — only the addresses are
// built here.
//
// ── And the one thing it deliberately does NOT do ─────────────────────────
// There is no JIT provisioning on this branch. An unknown Keycloak subject is
// refused, full stop. Auto-creating Landfall STAFF from an IdP assertion is not
// a capability this feature should hand anyone; a personnel identity is linked
// deliberately, out of band.

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { safeReturnTo, type DiscoveredMetadata } from '@landfall/tenant-idp';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { OidcClientFactory } from './oidc-client.factory';
import { SignInStateStore } from './sign-in-state.store';
import { OrgSignInService, keycloakIssuerOf } from './org-signin.service';
import { CliRefreshService } from './cli-refresh.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { errorMessage } from '../common/error-message';

/**
 * The `providerId` written into the sign-in state for this branch. There is no
 * `tenant_identity_providers` row for Keycloak, and the callback below never
 * looks one up — the literal exists so the shared state record stays
 * well-formed and so a tenant-OIDC callback can never redeem a Keycloak state
 * by accident (it would fail its own provider lookup on this value).
 */
export const KEYCLOAK_PROVIDER_MARKER = 'keycloak';

/** Scopes requested from Keycloak. `openid` is mandatory; the rest name the identity. */
const KEYCLOAK_SCOPES = ['openid', 'email', 'profile'];

export interface KeycloakCallbackResult {
  accessToken: string;
  /** feature 114: silent-refresh companion, same as every other native session-issuing path. */
  refreshToken: string;
  organizationSlug: string;
  returnTo: string;
}

@Injectable()
export class KeycloakAuthService {
  private readonly logger = new Logger(KeycloakAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly state: SignInStateStore,
    private readonly oidc: OidcClientFactory,
    private readonly sessions: SessionIssuer,
    private readonly branches: OrgSignInService,
    private readonly cliRefresh: CliRefreshService,
    private readonly analytics: AnalyticsService,
  ) {}

  /** The callback URL registered with Keycloak for this organization. */
  redirectUriFor(slug: string): string {
    return `${this.config.publicBaseUrl.replace(/\/$/, '')}/o/${encodeURIComponent(slug)}/auth/keycloak/callback`;
  }

  /**
   * Keycloak's OIDC endpoints, at their fixed paths under the realm.
   *
   * `undefined` when this environment has no Keycloak — `dev` was deployed
   * without one, and that must yield "there is no personnel branch" rather than
   * a boot failure or a silent fallback, exactly as `keycloakOptional` states.
   */
  metadata(): DiscoveredMetadata | undefined {
    const kc = this.config.keycloakOptional;
    if (!kc) return undefined;
    const issuer = keycloakIssuerOf(kc.url, kc.realm);
    return {
      issuer,
      authorizationEndpoint: `${issuer}/protocol/openid-connect/auth`,
      tokenEndpoint: `${issuer}/protocol/openid-connect/token`,
      jwksUri: `${issuer}/protocol/openid-connect/certs`,
      userinfoEndpoint: `${issuer}/protocol/openid-connect/userinfo`,
      endSessionEndpoint: `${issuer}/protocol/openid-connect/logout`,
      idTokenSigningAlgValues: ['RS256'],
      scopesSupported: KEYCLOAK_SCOPES,
      resolvedAt: new Date(0).toISOString(),
    };
  }

  /**
   * Begin the round trip (contracts/org-signin.md §2).
   *
   * Step 2 is load-bearing: the branch is RE-RESOLVED here, server-side, at the
   * moment of use (FR-005). A stored or previously-fetched branch decides
   * nothing — an organization that stopped being internal between the lookup
   * and the click must not still be sent to Keycloak.
   */
  async start(params: { slug: string; returnTo?: string }): Promise<{ redirectUrl: string }> {
    const { resolution, organization } = await this.branches.resolveBranch(params.slug);
    const keycloak = resolution.branches.find((b) => b.kind === 'keycloak');
    const metadata = this.metadata();
    const kc = this.config.keycloakOptional;

    // A GENERIC 404 for every refusal here — an unknown organization, one that
    // is not internal, and an environment with no Keycloak are indistinguishable
    // to the caller. This mirrors 043's `/sso/start` exactly.
    if (!organization || !keycloak || !metadata || !kc) {
      throw new NotFoundException({ error: 'not_found' });
    }

    const nonce = SignInStateStore.randomToken();
    const { verifier, challenge } = OidcClientFactory.pkce();

    // THE ISOLATION ANCHOR — written BEFORE Keycloak is contacted, and the
    // answer to FR-019: two tabs signing into two organizations hold two
    // independent, single-use, server-side handles.
    const handle = await this.state.create({
      organizationId: organization.id,
      organizationSlug: organization.slug,
      providerId: KEYCLOAK_PROVIDER_MARKER,
      pkceVerifier: verifier,
      nonce,
      returnTo: safeReturnTo(params.returnTo),
      mode: 'signin',
      createdAt: Date.now(),
    });

    const redirectUrl = this.oidc.buildAuthorizationUrl({
      metadata,
      clientId: kc.clientId,
      redirectUri: this.redirectUriFor(organization.slug),
      scopes: KEYCLOAK_SCOPES,
      state: handle,
      nonce,
      codeChallenge: challenge,
    });

    return { redirectUrl };
  }

  /**
   * Complete it (contracts/org-signin.md §3). Fail-closed at every step, and
   * EVERY refusal is 043's single uniform `401 { error: 'authentication_failed' }`
   * — the reason lives in the audit record and the debug log, never in the
   * response, because a refusal that varies is an enumeration oracle.
   */
  async callback(params: {
    slug: string;
    code?: string;
    state?: string;
  }): Promise<KeycloakCallbackResult> {
    // 2026-08-17 analytics fix, mirroring TenantAuthService.callback exactly:
    // the attempt is counted at the CALLBACK rather than at start(), because a
    // redirect begun and abandoned at Keycloak's own screen is not an attempt
    // to sign in to Landfall. Anonymous: nobody has authenticated yet.
    this.analytics.capture(null, 'signin.attempted', { method: 'keycloak' });

    // 1. Redeem the state atomically. A replay finds nothing.
    const record = params.state ? await this.state.redeem(params.state) : null;
    if (!record || !params.code) {
      await this.auditRefusal(null, 'state_missing_or_replayed');
      throw authenticationRefused();
    }

    // 2. Cross-check the path against the STATE, which is authoritative. A
    //    response for org A replayed at org B's callback dies here.
    if (record.organizationSlug !== params.slug) {
      await this.auditRefusal(record.organizationId, 'slug_mismatch');
      throw authenticationRefused();
    }
    if (record.providerId !== KEYCLOAK_PROVIDER_MARKER) {
      await this.auditRefusal(record.organizationId, 'wrong_branch');
      throw authenticationRefused();
    }

    // 3. Re-assert the branch. An organization that stopped being internal, or
    //    an environment that lost its Keycloak, must not complete a sign-in
    //    that was legitimate when it started.
    const { resolution } = await this.branches.resolveBranch(record.organizationSlug);
    const metadata = this.metadata();
    const kc = this.config.keycloakOptional;
    if (!resolution.branches.some((b) => b.kind === 'keycloak') || !metadata || !kc) {
      await this.auditRefusal(record.organizationId, 'branch_no_longer_keycloak');
      throw authenticationRefused();
    }

    // 4. Exchange + verify. Every protocol check is `openid-client`'s.
    let claims;
    try {
      claims = await this.oidc.exchangeAndVerify({
        provider: {
          issuer: metadata.issuer,
          clientId: kc.clientId,
          clientSecret: kc.clientSecret,
          metadata,
        },
        redirectUri: this.redirectUriFor(record.organizationSlug),
        code: params.code,
        codeVerifier: record.pkceVerifier,
        nonce: record.nonce,
      });
    } catch (error) {
      await this.auditRefusal(
        record.organizationId,
        'assertion_invalid',
        errorMessage(error),
      );
      throw authenticationRefused();
    }

    // 5. Resolve the subject through the COMPOSITE KEY only. There is no
    //    bare-subject lookup and no comparison against `users.id` — 043's two
    //    forbidden lookups, asserted absent by `identity-lookup-shape.spec.ts`.
    //    NO JIT: an unknown personnel subject is refused, not provisioned.
    const identity = await this.prisma.userIdentity.findUnique({
      where: {
        provider_issuer_subject: {
          provider: 'keycloak',
          issuer: metadata.issuer,
          subject: claims.sub,
        },
      },
      select: { userId: true },
    });
    if (!identity) {
      await this.auditRefusal(record.organizationId, 'unknown_subject');
      throw authenticationRefused();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: identity.userId },
      select: { id: true, email: true },
    });
    if (!user) {
      await this.auditRefusal(record.organizationId, 'user_missing');
      throw authenticationRefused();
    }

    // 6. Membership in THE ORGANIZATION FROM THE STATE. Being Landfall
    //    personnel is not by itself permission to enter a given organization.
    const membership = await this.prisma.membership.findUnique({
      where: { tenantId_userId: { tenantId: record.organizationId, userId: user.id } },
      select: { status: true },
    });
    if (membership?.status !== 'active') {
      await this.auditRefusal(record.organizationId, 'no_membership');
      throw authenticationRefused();
    }

    // 7. Mint the session, PINNED to that one organization.
    const org = await orgByTenantId(this.prisma, record.organizationId, { sessionGeneration: true });
    const accessToken = await this.sessions.signSession(user.id, user.email, {
      amr: 'keycloak',
      tid: record.organizationId,
      sgen: org?.sessionGeneration ?? 0,
    });
    // feature 114: mint a refresh token alongside it, same shape as every
    // other pinned session-issuing path.
    const { refreshToken } = await this.cliRefresh.mint({
      userId: user.id,
      tenantId: record.organizationId,
      amr: 'keycloak',
      sgen: org?.sessionGeneration ?? 0,
    });

    // A session now exists, so this one is attributed (2026-08-17, mirroring
    // the tenant-OIDC path).
    this.analytics.capture(user.id, 'signin.succeeded', { method: 'keycloak' });

    await this.prisma.userIdentity
      .update({
        where: {
          provider_issuer_subject: {
            provider: 'keycloak',
            issuer: metadata.issuer,
            subject: claims.sub,
          },
        },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);

    // 8. Audit. The SUBJECT is recorded here — a non-human-facing surface —
    //    and never in a response or the UI (024/031).
    await this.audit
      .record({
        tenantId: record.organizationId,
        actorType: 'human',
        actorId: user.id,
        action: 'auth.keycloak_signin',
        targetType: 'organization',
        targetId: record.organizationId,
        outcome: 'allowed',
        metadata: { issuer: metadata.issuer, subject: claims.sub },
      })
      .catch(() => undefined);

    return {
      accessToken,
      refreshToken,
      organizationSlug: record.organizationSlug,
      returnTo: record.returnTo,
    };
  }

  private async auditRefusal(
    tenantId: string | null,
    reason: string,
    detail?: string,
  ): Promise<void> {
    this.logger.debug(`keycloak sign-in refused: ${reason}${detail ? ` (${detail})` : ''}`);

    // 2026-08-17: recorded here, in the one method every refusal in this file
    // funnels through, exactly as TenantAuthService.auditRefusal does, a new
    // refusal branch is then instrumented by construction. Anonymous: none of
    // these requests authenticated anybody. The reason is coarsened to the
    // enumerated set and never reaches the response (the caller throws the
    // uniform authenticationRefused() either way).
    this.analytics.capture(null, 'signin.failed', {
      method: 'keycloak',
      reason:
        reason === 'assertion_invalid'
          ? 'invalid_credentials'
          : reason === 'no_membership'
            ? 'not_a_member'
            : 'error',
    });

    if (!tenantId) return;
    await this.audit
      .record({
        tenantId,
        actorType: 'system',
        actorId: 'keycloak-auth',
        action: 'auth.keycloak_refused',
        targetType: 'organization',
        targetId: tenantId,
        outcome: 'denied',
        metadata: { reason, ...(detail ? { detail } : {}) },
      })
      .catch(() => undefined);
  }
}
