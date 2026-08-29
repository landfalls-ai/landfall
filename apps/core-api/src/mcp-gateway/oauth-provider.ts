// oauth-provider.ts — WHAT A CREDENTIAL MEANS, and WHO THE USER IS
// (feature 042, FR-003/FR-004/FR-005/FR-013; research D2).
//
// The second of the two adapter interfaces Landfall implements against the MCP
// SDK's authorization server.
//
// ── `authorize()` AUTHENTICATES NOBODY, and that is the whole trick ──────────
//
// It 302s the manager into the existing Landfall web application carrying a
// signed, short-lived envelope, and the web application signs them in with
// whatever method their organization already uses. The connector therefore
// inherits native email+password on `dev` today (feature 037), a tenant's own
// OIDC provider where one is configured (feature 043), and anything added later
// — without a line of connector code changing.
//
// That indirection is the specific correction for feature 030, whose discovery
// document named a Keycloak realm as the authorization server. `dev` has no
// Keycloak (035) and customer organizations must never be brokered through it
// (043), so 030's sign-in could not complete in any environment that exists.
//
// The three branches are resolved by `resolveAuthBranch` in `libs/auth` — the
// ONE place that decision is made (feature 043, FR-056/SC-010). This module
// does not re-implement any part of it, does not read `TenantIdentityProvider`,
// does not fetch a JWKS, and does not verify a tenant IdP's assertion.

import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { verifyMcpAccessToken } from '@landfall/auth';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type {
  AuthorizationParams,
  OAuthResponse,
  OAuthServerProvider,
} from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  AccessDeniedError,
  InvalidGrantError,
  InvalidRequestError,
  ServerError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { McpOAuthClientsStore } from './oauth-clients.store';
import { McpTokenService, hashToken } from './mcp-token.service';

/** The authorization code's lifetime. Deliberately tiny (data-model §2). */
export const AUTHORIZATION_CODE_TTL_MS = 60_000;
/** The consent envelope's lifetime — long enough to sign in, short enough to matter. */
export const CONSENT_ENVELOPE_TTL_SECONDS = 900;
/** The envelope's issuer/audience, so it can never be mistaken for a session. */
const ENVELOPE_ISSUER = 'landfall-mcp-consent';

/** What the consent screen is asked to approve. Signed, never trusted raw. */
export interface ConsentEnvelope {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  scopes: string[];
  resource: string;
  /**
   * The organization slug parsed out of the resource URL. Feature 086:
   * ABSENT for the global, organization-agnostic resource — the consent
   * screen resolves an organization AFTER sign-in in that case (research D1),
   * and the envelope simply carries nothing to resolve yet. When present, it
   * is AUTHORITATIVE and un-overridable by anything the client later posts
   * (FR-008) — this is what keeps the existing per-org/incident flow exactly
   * as trustworthy as before this feature existed.
   */
  slug?: string;
  /** The incident number, for an incident-scoped connection. */
  incidentNumber?: number;
}

@Injectable()
export class McpOAuthProvider implements OAuthServerProvider {
  private readonly logger = new Logger(McpOAuthProvider.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clients: McpOAuthClientsStore,
    private readonly tokens: McpTokenService,
  ) {}

  get clientsStore(): OAuthRegisteredClientsStore {
    return this.clients;
  }

  private get envelopeSecret(): Uint8Array {
    // Signed with the connector's own key: an envelope is a connector artefact
    // and must not be forgeable by anything holding the session key.
    return new TextEncoder().encode(this.config.mcpGateway.tokenSecret);
  }

  // -------------------------------------------------------------------------
  // authorize — delegate, do not authenticate
  // -------------------------------------------------------------------------

  /**
   * Begin the flow. Validates the resource, then 302s to the SPA's consent
   * route with a signed envelope. NO USER IS AUTHENTICATED HERE — the web
   * application does that, with whatever method the organization uses.
   */
  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: OAuthResponse,
  ): Promise<void> {
    const resource = params.resource?.href ?? '';
    const parsed = parseResourceUrl(resource, this.config.publicBaseUrl);
    if (!parsed) {
      // Without a RECOGNIZED resource we cannot pin the credential to
      // anything at all — not even to "no organization yet" (feature 086's
      // global form still parses successfully, to `{ slug: undefined }`).
      // This refusal is for a resource this deployment does not serve.
      throw new InvalidRequestError(
        'a `resource` parameter naming a Landfall connector endpoint is required',
      );
    }

    // Narrow the requested scopes to what this client may ever hold. Narrowing,
    // never widening: a client cannot obtain `mcp:ack` it did not register for.
    const clientScopes = (client.scope ?? 'mcp:read').split(/\s+/);
    const requested = params.scopes?.length ? params.scopes : ['mcp:read'];
    const scopes = requested.filter((s) => clientScopes.includes(s));
    if (scopes.length === 0) {
      throw new InvalidRequestError('no requested scope is available to this client');
    }

    const envelope: ConsentEnvelope = {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      ...(params.state ? { state: params.state } : {}),
      scopes,
      resource,
      // Feature 086: absent for the global resource — deliberately NOT
      // defaulted to anything, so the consent-decision trust order (research
      // D1) can tell "this envelope names an org" from "it does not" by
      // presence alone.
      ...(parsed.slug !== undefined ? { slug: parsed.slug } : {}),
      ...(parsed.incidentNumber !== undefined ? { incidentNumber: parsed.incidentNumber } : {}),
    };

    const now = Math.floor(Date.now() / 1000);
    const signed = await new SignJWT({ env: envelope })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ENVELOPE_ISSUER)
      .setAudience(ENVELOPE_ISSUER)
      .setIssuedAt(now)
      .setExpirationTime(now + CONSENT_ENVELOPE_TTL_SECONDS)
      .sign(this.envelopeSecret);

    const web = this.config.webBaseUrl.replace(/\/$/, '');
    const target = new URL(web);
    target.searchParams.set('connectAssistant', '1');
    // Feature 086: omitted entirely for the global resource — the consent
    // screen resolves an organization itself once the person is signed in
    // (research D1/D2), rather than being told one that does not exist yet.
    if (parsed.slug !== undefined) target.searchParams.set('slug', parsed.slug);
    target.searchParams.set('req', signed);
    res.redirect(302, target.href);
  }

  /** Verify a consent envelope posted back by the SPA. */
  async openEnvelope(signed: string): Promise<ConsentEnvelope> {
    const { payload } = await jwtVerify(signed, this.envelopeSecret, {
      issuer: ENVELOPE_ISSUER,
      audience: ENVELOPE_ISSUER,
      algorithms: ['HS256'],
    });
    const env = payload['env'] as ConsentEnvelope | undefined;
    if (!env || typeof env.clientId !== 'string' || typeof env.resource !== 'string') {
      throw new InvalidRequestError('malformed consent request');
    }
    return env;
  }

  /**
   * Mint the one-time authorization code, after the SPA has proven a session
   * and this service has re-verified active membership.
   *
   * Returns the raw code, which is 302'd to the client. Only its digest is
   * stored, so a database read cannot complete somebody else's authorization.
   */
  async mintAuthorizationCode(input: {
    envelope: ConsentEnvelope;
    tenantId: string;
    userId: string;
    /** Exactly what the human ticked — never what the client asked for. */
    approvedScopes: string[];
    incidentId?: string | null;
  }): Promise<string> {
    const code = randomBytes(32).toString('base64url');
    await this.prisma.mcpAuthorizationCode.create({
      data: {
        codeHash: hashToken(code),
        clientId: input.envelope.clientId,
        tenantId: input.tenantId,
        userId: input.userId,
        redirectUri: input.envelope.redirectUri,
        codeChallenge: input.envelope.codeChallenge,
        resource: input.envelope.resource,
        incidentId: input.incidentId ?? null,
        scopes: input.approvedScopes,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
      },
    });
    return code;
  }

  // -------------------------------------------------------------------------
  // The token endpoint's provider hooks
  // -------------------------------------------------------------------------

  /** The PKCE challenge the SDK validates `code_verifier` against. */
  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
  ): Promise<string> {
    const row = await this.prisma.mcpAuthorizationCode.findUnique({
      where: { codeHash: hashToken(authorizationCode) },
    });
    if (!row || row.clientId !== client.client_id) {
      throw new InvalidGrantError('authorization code is not valid');
    }
    if (row.consumedAt !== null || row.expiresAt.getTime() <= Date.now()) {
      throw new InvalidGrantError('authorization code is not valid');
    }
    return row.codeChallenge;
  }

  /**
   * Exchange the code for the credential pair.
   *
   * SINGLE USE is enforced by a CONDITIONAL UPDATE on `consumedAt IS NULL`
   * rather than a read-then-write, so two concurrent exchanges cannot both
   * succeed. That matters here because the code travels through a browser
   * redirect and a client retry is a normal event.
   */
  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const codeHash = hashToken(authorizationCode);

    const consumed = await this.prisma.mcpAuthorizationCode.updateMany({
      where: {
        codeHash,
        clientId: client.client_id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      // Already spent, expired, or for another client. All three are the same
      // refusal to the caller; the distinction lives only in the debug log.
      this.logger.debug(`authorization code exchange refused for client ${client.client_id}`);
      throw new InvalidGrantError('authorization code is not valid');
    }

    const row = await this.prisma.mcpAuthorizationCode.findUnique({ where: { codeHash } });
    if (!row) throw new ServerError('authorization code disappeared mid-exchange');

    // The redirect URI must match exactly what the code was bound to.
    if (redirectUri !== undefined && !constantTimeEquals(redirectUri, row.redirectUri)) {
      throw new InvalidGrantError('redirect_uri does not match the authorization request');
    }
    // RFC 8707: the resource must match too, or a credential minted for one
    // organization could be requested for another.
    if (resource !== undefined && normalizeResource(resource.href) !== normalizeResource(row.resource)) {
      throw new InvalidGrantError('resource does not match the authorization request');
    }

    // `mcp_grants` is FORCE ROW LEVEL SECURITY (migration 0021) — this INSERT
    // must run inside `withTenant` so `app.tenant_id` is set for the policy's
    // `WITH CHECK`. Found live 2026-08-29: the migration's own comment assumed
    // dev's DB connection was a Postgres superuser (RLS inert), which stopped
    // being true once dev moved to the least-privilege `landfall_app` role —
    // this call site was never revisited, so every real token exchange behind
    // it 500'd silently (the MCP SDK swallows the RLS rejection into a bare
    // `server_error`, with zero trace in our own logs).
    const grant = await withTenant(this.prisma, row.tenantId, (tx) =>
      tx.mcpGrant.create({
        data: {
          clientId: row.clientId,
          tenantId: row.tenantId,
          userId: row.userId,
          incidentId: row.incidentId,
          resource: row.resource,
          scopes: row.scopes,
          expiresAt: new Date(
            Date.now() + this.config.mcpGateway.refreshTokenTtlSeconds * 1000,
          ),
        },
      }),
    );
    await this.clients.markUsed(row.clientId);

    return this.tokens.issueForGrant({
      id: grant.id,
      tenantId: grant.tenantId,
      userId: grant.userId,
      scopes: grant.scopes,
      resource: grant.resource,
      refreshTokenHash: null,
    }) as Promise<OAuthTokens>;
  }

  /**
   * Rotate. A replay of an already-rotated token revokes the whole grant
   * (FR-013) — see `McpTokenService.resolveRefreshToken`.
   */
  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL,
  ): Promise<OAuthTokens> {
    const resolved = await this.tokens.resolveRefreshToken(refreshToken);
    if (!resolved) throw new InvalidGrantError('refresh token is not valid');
    if ('reused' in resolved) {
      throw new InvalidGrantError('refresh token is not valid');
    }
    const grant = resolved.grant;
    if (grant.clientId !== client.client_id) {
      throw new InvalidGrantError('refresh token is not valid');
    }
    if (resource !== undefined && normalizeResource(resource.href) !== normalizeResource(grant.resource)) {
      throw new InvalidGrantError('resource does not match the grant');
    }

    // A refresh may NARROW the scope set; it may never widen it.
    const next = scopes?.length ? scopes.filter((s) => grant.scopes.includes(s)) : grant.scopes;
    if (next.length === 0) throw new InvalidRequestError('no requested scope is held by this grant');

    return this.tokens.issueForGrant({
      id: grant.id,
      tenantId: grant.tenantId,
      userId: grant.userId,
      scopes: next,
      resource: grant.resource,
      refreshTokenHash: grant.refreshTokenHash,
    }) as Promise<OAuthTokens>;
  }

  /**
   * Verify an access token for the SDK's `requireBearerAuth`.
   *
   * This is only the CREDENTIAL half. The organization cross-check, the live
   * grant lookup and the membership re-read happen per request in
   * `McpGatewayService.resolveScope` — a token that verifies here has still
   * proven nothing about who the caller is today.
   */
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const secret = new TextEncoder().encode(this.config.mcpGateway.tokenSecret);
    // `requireBearerAuth` is given no knowledge of which resource the request
    // targeted, so the BINDING check cannot be made here. It is made per request
    // in `resolveScope`, with the request path in hand — the only place it is
    // meaningful. Here the token's own (signed) resource claim is echoed back as
    // the expectation, so this hook validates signature, issuer, audience,
    // expiry and claim completeness, and nothing else.
    const declaredResource = decodeUnverifiedResource(token);
    const principal = await verifyMcpAccessToken(token, {
      secret,
      expectedResource: declaredResource,
    });

    // Same `mcp_grants` FORCE RLS gap as `exchangeAuthorizationCode` above —
    // `principal.tenantId` is safe to scope on here because it comes from the
    // token's own verified `tid` claim (signed server-side, checked above by
    // `verifyMcpAccessToken`), not from anything the caller merely asserts.
    const grant = await withTenant(this.prisma, principal.tenantId, (tx) =>
      tx.mcpGrant.findUnique({ where: { id: principal.grantId } }),
    );
    if (!grant || grant.revokedAt !== null || grant.expiresAt.getTime() <= Date.now()) {
      throw new AccessDeniedError('this connection has been revoked');
    }

    return {
      token,
      clientId: grant.clientId,
      scopes: principal.scopes,
      expiresAt: principal.expiresAt,
      resource: new URL(principal.resource),
      extra: { tenantId: principal.tenantId, grantId: principal.grantId, sub: principal.sub },
    };
  }

  /** RFC 7009. Silent on an unknown token, per the RFC. */
  async revokeToken(
    _client: OAuthClientInformationFull,
    request: OAuthTokenRevocationRequest,
  ): Promise<void> {
    await this.tokens.revokeByRefreshToken(request.token);
  }
}

/**
 * Parse a connector resource URL into the organization slug and, for an
 * incident-scoped connection, the incident number.
 *
 *   `{base}/o/{slug}/mcp`             → org-wide
 *   `{base}/o/{slug}/i/{number}/mcp`  → one incident
 *   `{base}/mcp`                      → GLOBAL (feature 086) — `slug` absent
 *
 * A resource that does not share the deployment's own public base URL is
 * REFUSED, so a crafted `resource` cannot point a credential at somebody else's
 * host and have us mint it anyway. Anything else unrecognized is `null`.
 */
export function parseResourceUrl(
  resource: string,
  publicBaseUrl: string,
): { slug?: string; incidentNumber?: number } | null {
  let url: URL;
  let base: URL;
  try {
    url = new URL(resource);
    base = new URL(publicBaseUrl);
  } catch {
    return null;
  }
  if (url.origin.toLowerCase() !== base.origin.toLowerCase()) return null;

  const parts = url.pathname.replace(/^\/|\/$/g, '').split('/');
  if (parts.length === 1 && parts[0] === 'mcp') {
    return {};
  }
  if (parts.length === 3 && parts[0] === 'o' && parts[2] === 'mcp') {
    return { slug: parts[1] };
  }
  if (parts.length === 5 && parts[0] === 'o' && parts[2] === 'i' && parts[4] === 'mcp') {
    const number = Number(parts[3]);
    if (!Number.isInteger(number) || number <= 0) return null;
    return { slug: parts[1], incidentNumber: number };
  }
  return null;
}

/**
 * Build the resource URL for an organization-wide, incident-scoped, or (with
 * no `slug` at all) GLOBAL endpoint (feature 086).
 */
export function buildResourceUrl(
  publicBaseUrl: string,
  slug?: string,
  incidentNumber?: number,
): string {
  const base = publicBaseUrl.replace(/\/$/, '');
  if (slug === undefined) return `${base}/mcp`;
  return incidentNumber === undefined
    ? `${base}/o/${slug}/mcp`
    : `${base}/o/${slug}/i/${incidentNumber}/mcp`;
}

/** Trailing-slash-insensitive comparison of two resource URLs. */
export function normalizeResource(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/$/, '')}`;
  } catch {
    return url.replace(/\/$/, '');
  }
}

/**
 * Read the `resource` claim WITHOUT verifying. Safe only because the caller
 * immediately verifies the signature over the same payload: if the claim were
 * tampered with, the verification that follows fails. Never use the result for
 * an authorization decision.
 */
function decodeUnverifiedResource(token: string): string {
  try {
    const payload = token.split('.')[1] ?? '';
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      resource?: unknown;
    };
    return typeof claims.resource === 'string' ? claims.resource : '';
  } catch {
    return '';
  }
}

/** Length-safe constant-time string comparison. */
function constantTimeEquals(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
