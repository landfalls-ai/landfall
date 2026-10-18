// tenant-auth.service.ts — feature 043, tasks T042, T044, T050, T052.
// Contract: contracts/auth-flows.md §2 and §3.
//
// ⚠️ THE CALLBACK IN THIS FILE IS THE ISOLATION ENFORCEMENT POINT.
//
// The property it holds, stated once:
//
//   For any orgs A != B and any subject s, a credential originating with A's
//   IdP must not yield a principal that can touch a resource whose tenant is B
//   — including when the providers emit the same `sub`, the same `email`, or
//   share an issuer URL, and INCLUDING when the database enforces no RLS.
//
// It holds because the organization is decided at step 4 of `start()` — written
// into server-side state BEFORE the provider is contacted — and is read back
// from that state at the callback. No claim in a customer-controlled token ever
// selects a tenant. Everything else here is defence in depth on top of that one
// structural fact.

import { BadGatewayException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { domainOfEmail, safeCliPort, safeReturnTo, type DiscoveredMetadata } from '@landfall/tenant-idp';
import type { DiscoverIdpView } from '@landfall/contracts';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { CliRefreshService } from './cli-refresh.service';
import type { HandoffClient } from './cli-handoff-client';
import { OidcClientFactory } from './oidc-client.factory';
import { IdentityResolverService, type RefusalReason } from './identity-resolver.service';
import { SignInStateStore, type SignInMode } from './sign-in-state.store';
import { TenantIdpService } from './tenant-idp.service';
import { errorMessage } from '../common/error-message';

// THE UNIFORM REFUSAL (FR-029) is defined ONCE, in `session-auth.guard.ts`,
// and re-exported here for the sign-in flow. Two definitions would be two
// chances for the shapes to drift apart — and the isolation battery's
// byte-identical check (T056) exists precisely because a drift is an
// enumeration oracle: the shape of a refusal tells an attacker which layer
// refused them, and therefore which check they got past.
export { authenticationRefused } from '../onboarding/session-auth.guard';

export interface StartResult {
  redirectUrl: string;
  state: string;
}

export interface CallbackResult {
  userId: string;
  organizationId: string;
  organizationSlug: string;
  accessToken: string;
  /** feature 114: present only for `mode: 'signin'` — the plain web redirect
   * path. Deliberately absent for `mode: 'cli'`/`'test'`: the CLI's own
   * refresh chain is spec 104's `mintCliSession` (a separate, later step),
   * out of scope for this feature to touch, and `'test'` never becomes a
   * real session at all. */
  refreshToken?: string;
  returnTo: string;
  mode: SignInMode;
  cliCallbackPort?: number;
  /** Display name + email of the identity seen. NEVER the subject (024/031). */
  identity: { displayName: string | null; email: string };
}

@Injectable()
export class TenantAuthService {
  private readonly logger = new Logger(TenantAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly state: SignInStateStore,
    private readonly oidc: OidcClientFactory,
    private readonly identities: IdentityResolverService,
    private readonly providers: TenantIdpService,
    private readonly sessions: SessionIssuer,
    private readonly analytics: AnalyticsService,
    private readonly cliRefresh: CliRefreshService,
  ) {}

  /** The callback URL registered with the customer's provider. */
  redirectUriFor(slug: string): string {
    return `${this.config.publicBaseUrl.replace(/\/$/, '')}/o/${slug}/auth/sso/callback`;
  }

  /**
   * §2 — begin a sign-in.
   *
   * Step 4 is the load-bearing one: the state record, carrying
   * `organizationId`, is written BEFORE the provider is contacted, and nothing
   * the provider returns can change it (FR-015).
   */
  async start(params: {
    slug: string;
    returnTo?: string;
    mode?: string;
    cliPort?: unknown;
    actorUserId?: string;
  }): Promise<StartResult> {
    const mode: SignInMode =
      params.mode === 'test' ? 'test' : params.mode === 'cli' ? 'cli' : 'signin';

    // 1. Resolve the organization. Unknown → a GENERIC 404. #1166: through the
    //    SECURITY DEFINER resolver — a bare by-slug read matches zero rows
    //    under the landfall_app FORCE-RLS role.
    const orgId = await resolveTenantIdBySlug(this.prisma, params.slug);
    if (!orgId) throw new NotFoundException({ error: 'not_found' });
    const org = { id: orgId, slug: params.slug };

    // 2. Load its provider. A `draft`, `disabled` or absent provider yields the
    //    SAME generic 404 as an unknown organization — the caller learns
    //    nothing about how this organization is configured.
    const provider = await this.prisma.tenantIdentityProvider.findUnique({
      where: { tenantId: org.id },
    });
    const usable =
      provider &&
      (provider.status === 'active' || (mode === 'test' && provider.status === 'verified'));
    if (!usable || !this.config.tenantIdp.enabled) {
      throw new NotFoundException({ error: 'not_found' });
    }

    // 3. Fresh state, nonce and PKCE — 256 bits each.
    const nonce = SignInStateStore.randomToken();
    const { verifier, challenge } = OidcClientFactory.pkce();

    // 4. THE ISOLATION ANCHOR.
    const handle = await this.state.create({
      organizationId: org.id,
      organizationSlug: org.slug,
      providerId: provider.id,
      pkceVerifier: verifier,
      nonce,
      returnTo: safeReturnTo(params.returnTo),
      mode,
      ...(mode === 'cli' ? { cliCallbackPort: safeCliPort(params.cliPort) } : {}),
      ...(params.actorUserId ? { startedByUserId: params.actorUserId } : {}),
      createdAt: Date.now(),
    });

    // 5. Build the authorization URL from CACHED metadata — no network call.
    const metadata = provider.discoveredMetadata as unknown as DiscoveredMetadata;
    const redirectUrl = this.oidc.buildAuthorizationUrl({
      metadata,
      clientId: provider.clientId,
      redirectUri: this.redirectUriFor(org.slug),
      scopes: provider.scopes,
      state: handle,
      nonce,
      codeChallenge: challenge,
    });

    return { redirectUrl, state: handle };
  }

  /**
   * §3 — complete a sign-in. The eleven steps, in order, every one fail-closed.
   */
  async callback(params: { slug: string; code?: string; state?: string }): Promise<CallbackResult> {
    // Feature 102 (US1). The attempt is counted at the CALLBACK rather than at
    // `start()`, because a redirect that was begun and abandoned at the
    // provider's own screen is not an attempt to sign in to Landfall — counting
    // it would inflate the denominator with people who changed their mind
    // somewhere we cannot see.
    this.analytics.capture(null, 'signin.attempted', { method: 'oidc' });

    // 1 + 2. Load the state and DELETE it atomically. A replay finds nothing.
    const record = params.state ? await this.state.redeem(params.state) : null;
    if (!record || !params.code) {
      await this.auditRefusal(null, 'state_missing_or_replayed');
      throw authenticationRefused();
    }

    // 3. CROSS-CHECK the path slug against the state's organization. The STATE
    //    is authoritative; the path is the thing being checked. An org-A
    //    response replayed at org B's callback fails here even before the
    //    provider is consulted.
    if (record.organizationSlug !== params.slug) {
      await this.auditRefusal(record.organizationId, 'slug_mismatch');
      throw authenticationRefused();
    }

    // 4. Re-assert the provider: still this org's, still usable. A provider
    //    disabled between start and callback must not complete.
    const provider = await this.prisma.tenantIdentityProvider.findUnique({
      where: { id: record.providerId },
    });
    const usable =
      provider &&
      provider.tenantId === record.organizationId &&
      (provider.status === 'active' || (record.mode === 'test' && provider.status === 'verified'));
    if (!usable) {
      await this.auditRefusal(record.organizationId, 'provider_not_usable');
      throw authenticationRefused();
    }

    // 5 + 6. Exchange the code and validate the ID token against THIS
    //        organization's provider — issuer, audience, expiry, nonce, and an
    //        algorithm from the asymmetric set it advertised.
    let claims;
    try {
      const clientSecret = await this.providers.readSecret(provider.clientSecretRef);
      claims = await this.oidc.exchangeAndVerify({
        provider: {
          issuer: provider.issuer,
          clientId: provider.clientId,
          clientSecret,
          metadata: provider.discoveredMetadata as unknown as DiscoveredMetadata,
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
      // FR-039: an unreachable provider is a `502` for THIS organization only.
      // Already-issued sessions are untouched, and no other org is affected.
      if (isTransport(error)) throw new BadGatewayException({ error: 'provider_unavailable' });
      throw authenticationRefused();
    }

    // 7 + 8. Resolve the identity, keyed on (state.organizationId,
    //        'tenant_oidc', claims.sub). A bare-subject lookup does not exist.
    const resolution = await this.identities.resolve({
      organizationId: record.organizationId,
      issuer: provider.issuer,
      subject: claims.sub,
      email: claims.email,
      emailVerified: claims.emailVerified,
      displayName: claims.displayName,
    });

    if (resolution.outcome === 'refused') {
      await this.auditRefusal(record.organizationId, resolution.reason);
      throw authenticationRefused();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: resolution.userId },
      select: { id: true, email: true, displayName: true },
    });
    if (!user) {
      await this.auditRefusal(record.organizationId, 'user_missing');
      throw authenticationRefused();
    }

    // 9. Issue the Landfall session, PINNED to this one organization.
    const org = await orgByTenantId(this.prisma, record.organizationId, { sessionGeneration: true, slug: true });
    const accessToken = await this.sessions.signSession(user.id, user.email, {
      amr: 'tenant_oidc',
      tid: record.organizationId,
      sgen: org?.sessionGeneration ?? 0,
    });
    // feature 114: mint a refresh token for the plain web sign-in path only —
    // NOT for `mode: 'cli'` (that's spec 104's mintCliSession's own, separate
    // concern) and not for `mode: 'test'` (never becomes a real session).
    const refreshToken =
      record.mode === 'signin'
        ? (
            await this.cliRefresh.mint({
              userId: user.id,
              tenantId: record.organizationId,
              amr: 'tenant_oidc',
              sgen: org?.sessionGeneration ?? 0,
            })
          ).refreshToken
        : undefined;

    // Feature 102 (US1). A session now exists, so this one is attributed.
    this.analytics.capture(user.id, 'signin.succeeded', { method: 'oidc' });

    // A test round trip records who proved the provider works — the
    // precondition for activation (FR-005) and for requiring SSO (FR-042).
    if (record.mode === 'test') {
      await this.providers.recordTestSignIn(record.organizationId, user.id);
    }

    // 10. Audit the success. The subject is recorded HERE, in a non-human-facing
    //     surface — never in a response, never in the UI (024/031).
    await this.audit.record({
      tenantId: record.organizationId,
      actorType: 'human',
      actorId: user.id,
      action: 'auth.sso_signin',
      targetType: 'organization',
      targetId: record.organizationId,
      outcome: 'allowed',
      metadata: {
        issuer: provider.issuer,
        subject: claims.sub,
        resolution: resolution.outcome,
        mode: record.mode,
      },
    });

    return {
      userId: user.id,
      organizationId: record.organizationId,
      organizationSlug: record.organizationSlug,
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      returnTo: record.returnTo,
      mode: record.mode,
      ...(record.cliCallbackPort ? { cliCallbackPort: record.cliCallbackPort } : {}),
      identity: { displayName: user.displayName, email: user.email },
    };
  }

  /**
   * `POST /auth/discover` — domain routing from VERIFIED claims only.
   *
   * The response for "no such domain", "domain not verified" and "org has no
   * active provider" is BYTE-IDENTICAL: `{ method: 'password' }`. Anything
   * else would turn this endpoint into a way to enumerate which companies use
   * Landfall.
   */
  async discover(email: string): Promise<DiscoverIdpView> {
    const password: DiscoverIdpView = { method: 'password' };
    if (!this.config.tenantIdp.enabled) return password;

    const domain = domainOfEmail(email);
    if (!domain) return password;

    // The claim TABLE is consulted — never DNS. Discovery of an unverified
    // domain must not be turnable into a DNS amplification vector.
    const claim = await this.prisma.tenantDomainClaim.findUnique({
      where: { domain },
      select: { tenantId: true, status: true },
    });
    if (!claim || claim.status !== 'verified') return password;

    const provider = await this.prisma.tenantIdentityProvider.findUnique({
      where: { tenantId: claim.tenantId },
      select: { status: true, displayName: true, organization: { select: { slug: true } } },
    });
    if (!provider || provider.status !== 'active') return password;

    return {
      method: 'sso',
      redirectUrl: `${this.config.publicBaseUrl.replace(/\/$/, '')}/o/${provider.organization.slug}/auth/sso/start`,
      // The PROVIDER's display name ("Okta"), never the organization's name or
      // slug — that would disclose membership to anyone who can guess an email.
      providerDisplayName: provider.displayName,
    };
  }

  /**
   * Mint a CLI-audience session from an already-authenticated browser session
   * (contracts/auth-flows.md §5, task T059).
   *
   * The minted credential inherits the SAME organization pin and the SAME
   * `amr` as the session that authorized it. It is never wider: a CLI session
   * can therefore never reach an organization the browser session could not.
   */
  async mintCliSession(params: {
    userId: string;
    email: string;
    orgSlug?: string;
    // Feature 105: OPTIONAL. Absent when this is a poll-redeemed session —
    // that path has no loopback listener to build a callback URL for, so
    // there is nothing to validate. Present + validated exactly as before
    // (malformed ⇒ refuse) for the original push flow.
    port?: unknown;
    inheritedTid?: string;
    // Feature 103: widened to the full AuthMethod. A caller authenticated by
    // an API key can reach this endpoint too (SessionAuthGuard accepts both);
    // the minted CLI session honestly carries `amr: 'api_key'` rather than
    // being forced into one of the three original values.
    inheritedAmr?: 'pwd' | 'tenant_oidc' | 'keycloak' | 'api_key';
    // Which app asked, for the audit row's wording only (cli-handoff-client.ts).
    // Absent means the CLI. Never read for an authorization decision.
    client?: HandoffClient;
  }): Promise<{
    accessToken: string;
    // Feature 104: minted alongside the access token, from the very first
    // handoff. Absent from no code path — every CLI session gets a refresh
    // capability, not just some.
    refreshToken: string;
    expiresAt: string;
    orgSlug: string | null;
    port: number | null;
  }> {
    let port: number | null = null;
    if (params.port !== undefined) {
      port = safeCliPort(params.port) ?? null;
      if (!port) throw authenticationRefused();
    }

    let tid = params.inheritedTid;
    let sgen: number | undefined;
    let orgSlug: string | null = null;

    if (tid) {
      const org = await orgByTenantId(this.prisma, tid, { slug: true, sessionGeneration: true });
      orgSlug = org?.slug ?? null;
      sgen = org?.sessionGeneration;
    } else if (params.orgSlug) {
      // An unpinned (native) session asking for a CLI credential for one
      // organization. The CLI credential stays unpinned, exactly as the
      // authorizing session is — narrowing it here would be a behaviour change
      // the caller did not ask for, and widening it is impossible.
      // #1166: existence check via the SECURITY DEFINER resolver.
      const exists = await resolveTenantIdBySlug(this.prisma, params.orgSlug);
      orgSlug = exists ? params.orgSlug : null;
      tid = undefined;
    }

    const accessToken = await this.sessions.signSession(params.userId, params.email, {
      ...(params.inheritedAmr ? { amr: params.inheritedAmr } : {}),
      ...(tid ? { tid } : {}),
      ...(sgen !== undefined ? { sgen } : {}),
    });

    await this.audit
      .record({
        tenantId: tid ?? null,
        actorType: 'human',
        actorId: params.userId,
        action: 'auth.cli_handoff',
        targetType: 'user',
        targetId: params.userId,
        outcome: 'allowed',
        metadata: { orgSlug, ...(params.client ? { client: params.client } : {}) },
      })
      .catch(() => undefined);

    // Feature 104: mint the refresh chain from the SAME pin/amr/generation
    // this access token was just minted with — refresh must never be able to
    // observe a wider (or different) authority than the handoff itself had.
    const { refreshToken } = await this.cliRefresh.mint({
      userId: params.userId,
      tenantId: tid,
      amr: params.inheritedAmr,
      sgen,
    });

    return {
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      orgSlug,
      port,
    };
  }

  /** Every refusal reason is recorded here and nowhere else. */
  private async auditRefusal(
    tenantId: string | null,
    reason: RefusalReason | string,
    detail?: string,
  ): Promise<void> {
    this.logger.debug(`sso sign-in refused: ${reason}${detail ? ` (${detail})` : ''}`);

    // Feature 102 (US1). Recorded HERE, in the one method every refusal in this
    // file already funnels through, rather than at each `throw` — a new refusal
    // branch is then instrumented by construction, which is the same reason the
    // audit record lives here.
    //
    // Anonymous: none of these requests authenticated anybody. The reason is
    // coarsened to the enumerated set (an assertion we could not verify is the
    // credential failing; everything else is a protocol or policy refusal), and
    // never reaches the response — the caller throws a uniform
    // `authenticationRefused()` either way.
    this.analytics.capture(null, 'signin.failed', {
      method: 'oidc',
      reason: reason === 'assertion_invalid' ? 'invalid_credentials' : 'error',
    });

    if (!tenantId) return; // no organization to attribute it to
    await this.audit
      .record({
        tenantId,
        actorType: 'system',
        actorId: 'tenant-idp',
        action: 'auth.sso_refused',
        targetType: 'organization',
        targetId: tenantId,
        outcome: 'denied',
        metadata: { reason, ...(detail ? { detail } : {}) },
      })
      .catch(() => undefined);
  }
}

/** True when the failure was the provider being unreachable, not untrustworthy. */
function isTransport(error: unknown): boolean {
  const reason = (error as { reason?: string } | undefined)?.reason;
  return reason === 'timeout' || reason === 'transport_error' || reason === 'dns_failure';
}
