// mcp-gateway.controller.ts — the internet-facing HTTP surface of the hosted
// manager connector (feature 042, contracts/oauth.md §1).
//
// Landfall is its OWN OAuth authorization server here. Everything
// protocol-shaped is the MCP SDK's — PKCE validation, the RFC 7591 registration
// handler, the two token grants, RFC 7009 revocation, and each endpoint's own
// rate limiter. What this file owns is the ROUTE TABLE and the two Landfall
// routes the SDK has no opinion about: the consent decision, and the transport.
//
// ── A deliberate deviation from contracts/oauth.md §1, recorded here ─────────
//
// The contract puts the OAuth endpoints at `/mcp/authorize`, `/mcp/token`,
// `/mcp/register`, `/mcp/revoke`. `mcpAuthRouter` cannot produce those paths:
// it builds them with `new URL('/authorize', baseUrl)`, and a leading slash
// resolves against the ORIGIN, so the path component of `baseUrl` is discarded
// and the endpoints always land at the root. Rather than mount the router at the
// root and let the metadata document disagree with the contract, this file
// composes the SDK's individual handlers at the contract's paths and builds the
// metadata to match. The critical property — that the advertised endpoints and
// the mounted handlers are the same URLs — is preserved, and it is the single
// most common way to break discovery.
//
// When `MCP_GATEWAY_ENABLED` is not `true`, NONE of this is mounted: the module
// registers no controller at all, so every path 404s. That is the kill switch
// (FR-039), and US5 verifies it by observation rather than assuming it.

import {
  All,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { SAFE_DCR_POLICY } from '@landfall/mcp-gateway';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { McpGatewayService } from './mcp-gateway.service';
import { McpOAuthProvider, buildResourceUrl } from './oauth-provider';
import { McpThrottlerGuard, MCP_RATE_LIMIT, MCP_RATE_TTL_MS } from './mcp-throttle.guard';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';

interface ReqLike extends IncomingMessage {
  headers: IncomingMessage['headers'];
  body?: unknown;
}

/**
 * Adapt an Express-style SDK handler to a Nest `@Req`/`@Res` pair.
 *
 * ⚠️ `req.url` MUST BE REWRITTEN TO `/` FIRST, and this is not cosmetic.
 *
 * Each SDK handler is itself an `express.Router` that registers its logic on
 * `'/'`. Express normally strips a router's mount path before dispatching into
 * it, so the inner route sees `/`. Invoking the handler directly skips that,
 * the inner router sees `/mcp/authorize`, MATCHES NOTHING, and calls `next()` —
 * at which point this promise resolves with no response ever written and the
 * request HANGS UNTIL THE CLIENT GIVES UP.
 *
 * That failure is silent in every check short of a real client: the route
 * exists, it returns 200 to nothing, and no test that does not actually
 * complete a handshake would notice. It is exactly the class of defect that let
 * feature 030 ship, and it was found here by driving the real MCP SDK client
 * against a real socket (`mcp-connector.integration-spec.ts`).
 */
function runHandler(handler: McpRequestHandler, req: ReqLike, res: unknown): Promise<void> {
  const original = req.url ?? '';
  const query = original.includes('?') ? original.slice(original.indexOf('?')) : '';
  return new Promise((resolve, reject) => {
    (req as { url: string }).url = `/${query}`;
    handler(req, res, (err?: unknown) => {
      (req as { url: string }).url = original;
      if (err) reject(err);
      else resolve();
    });
  });
}

@Controller()
export class McpGatewayController {
  private readonly authorize: McpRequestHandler;
  private readonly token: McpRequestHandler;
  private readonly register: McpRequestHandler;
  private readonly revoke: McpRequestHandler;

  constructor(
    private readonly gateway: McpGatewayService,
    private readonly provider: McpOAuthProvider,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {
    // The SDK owns the protocol. Its per-endpoint rate limiters are left ON —
    // this is the third of the three rate-limiting layers (Caddy, the
    // per-identity throttle on the transport, and these).
    this.authorize = authorizationHandler({ provider });
    this.token = tokenHandler({ provider });
    this.register = clientRegistrationHandler({ clientsStore: provider.clientsStore });
    this.revoke = revocationHandler({ provider });
  }

  private get base(): string {
    return this.config.publicBaseUrl.replace(/\/$/, '');
  }

  // -------------------------------------------------------------------------
  // Discovery (unauthenticated, per the MCP authorization spec)
  // -------------------------------------------------------------------------

  /**
   * RFC 8414 authorization-server metadata.
   *
   * ⚠️ THE SINGLE MOST IMPORTANT LINE IN THIS FEATURE is that `issuer` is
   * LANDFALL. Feature 030 put a Keycloak realm URL here, which is why it could
   * not run on `dev` (no Keycloak) and must not run for a customer at all
   * (feature 043). Which identity provider actually authenticates the human is
   * an internal detail behind the consent screen.
   */
  @Get('.well-known/oauth-authorization-server')
  authorizationServerMetadata() {
    return {
      issuer: this.base,
      authorization_endpoint: `${this.base}/mcp/authorize`,
      token_endpoint: `${this.base}/mcp/token`,
      registration_endpoint: `${this.base}/mcp/register`,
      revocation_endpoint: `${this.base}/mcp/revoke`,
      response_types_supported: [...SAFE_DCR_POLICY.allowedResponseTypes],
      grant_types_supported: [...SAFE_DCR_POLICY.allowedGrantTypes],
      code_challenge_methods_supported: [SAFE_DCR_POLICY.codeChallengeMethod],
      token_endpoint_auth_methods_supported: [SAFE_DCR_POLICY.tokenEndpointAuthMethod],
      revocation_endpoint_auth_methods_supported: [SAFE_DCR_POLICY.tokenEndpointAuthMethod],
      scopes_supported: [...SAFE_DCR_POLICY.scopes],
    };
  }

  /** RFC 9728 protected-resource metadata for the GLOBAL, organization-agnostic
   * resource (feature 086) — the address a connector-directory listing points
   * at, since a listing stores exactly one URL for every installer. */
  @Get('.well-known/oauth-protected-resource/mcp')
  protectedResourceGlobal() {
    return this.resourceMetadata(buildResourceUrl(this.base));
  }

  /** RFC 9728 protected-resource metadata for the organization-wide resource. */
  @Get('.well-known/oauth-protected-resource/o/:slug/mcp')
  protectedResource(@Param('slug') slug: string) {
    return this.resourceMetadata(buildResourceUrl(this.base, slug));
  }

  /** …and for an incident-scoped resource (FR-033). */
  @Get('.well-known/oauth-protected-resource/o/:slug/i/:number/mcp')
  protectedResourceForIncident(@Param('slug') slug: string, @Param('number') number: string) {
    return this.resourceMetadata(buildResourceUrl(this.base, slug, Number(number)));
  }

  private resourceMetadata(resource: string) {
    return {
      resource,
      authorization_servers: [this.base],
      bearer_methods_supported: ['header'],
      scopes_supported: [...SAFE_DCR_POLICY.scopes],
      resource_name: 'Landfall incident connector',
    };
  }

  // -------------------------------------------------------------------------
  // The SDK's authorization-server endpoints, at the contract's paths
  // -------------------------------------------------------------------------

  @All('mcp/register')
  async registerClient(@Req() req: ReqLike, @Res() res: ServerResponse) {
    await runHandler(this.register, req, res);
  }

  @All('mcp/authorize')
  async authorizeRequest(@Req() req: ReqLike, @Res() res: ServerResponse) {
    await runHandler(this.authorize, req, res);
  }

  @All('mcp/token')
  async tokenRequest(@Req() req: ReqLike, @Res() res: ServerResponse) {
    await runHandler(this.token, req, res);
  }

  @All('mcp/revoke')
  async revokeRequest(@Req() req: ReqLike, @Res() res: ServerResponse) {
    await runHandler(this.revoke, req, res);
  }

  // -------------------------------------------------------------------------
  // The consent decision — a LANDFALL route, behind a LANDFALL session
  // -------------------------------------------------------------------------

  /**
   * The consent screen posts here after the manager has signed in with whatever
   * method their organization uses. `SessionAuthGuard` is the whole delegation:
   * the connector never sees a password, never sees an assertion, and never
   * learns which branch authenticated them.
   *
   * Membership is re-verified HERE too, not only at request time — a consent
   * screen for an organization the signed-in person does not belong to must not
   * mint a code, whatever the envelope says.
   *
   * ── Feature 086: WHICH organization, resolved in a strict trust order ──────
   *
   * `envelope.slug` (the existing per-org/incident case) is AUTHORITATIVE and
   * `body.slug` is IGNORED outright when it is present (FR-008) — otherwise a
   * replayed/stolen consent envelope for organization A could be redirected to
   * organization B by supplying a different body field, which would undo the
   * entire point of pinning the envelope at `authorize()` time. Only for the
   * GLOBAL resource (no `envelope.slug` at all) does this method look further:
   * first the signed-in session's OWN organization pin (`user.tid` — already
   * established by a verified sign-in to that specific organization, feature
   * 043 — no client input trusted at all in this branch), and only then
   * `body.slug`, which is a HINT the org picker on the consent screen supplied
   * and which is re-verified as an active membership exactly like every other
   * source here, before anything is minted.
   */
  @Post('mcp/authorize/decision')
  @UseGuards(SessionAuthGuard)
  async consentDecision(
    @Req() req: SessionRequest,
    @Body() body: { req?: string; approve?: boolean; scopes?: string[]; slug?: string },
  ): Promise<{ redirectTo: string }> {
    const user = req.user;
    if (!user) throw new UnauthorizedException({ error: 'authentication_failed' });

    const envelope = await this.provider.openEnvelope(String(body?.req ?? ''));

    const redirect = new URL(envelope.redirectUri);
    if (envelope.state) redirect.searchParams.set('state', envelope.state);

    // Decline needs no organization resolved at all — a person who has not
    // (or cannot) pick one must still be able to decline. Checked BEFORE any
    // tenant/membership lookup, for every resource family alike.
    if (body?.approve !== true) {
      redirect.searchParams.set('error', 'access_denied');
      return { redirectTo: redirect.href };
    }

    // WHICH organization this decision resolves against — envelope wins
    // outright when it names one (see header); otherwise the session's own
    // pin (already a verified tenant id, needing no by-slug lookup); otherwise
    // the client-picked slug. `undefined` falls through to the refusal below
    // rather than ever resolving to "no organization".
    let tenantId: string | undefined;
    if (envelope.slug !== undefined) {
      // #1166: through the SECURITY DEFINER helper — a bare by-slug read
      // matches zero rows under the `landfall_app` FORCE-RLS role.
      tenantId = (await resolveTenantIdBySlug(this.prisma, envelope.slug)) ?? undefined;
    } else if (user.tid) {
      tenantId = user.tid;
    } else if (body?.slug) {
      tenantId = (await resolveTenantIdBySlug(this.prisma, body.slug)) ?? undefined;
    }
    if (!tenantId) throw new UnauthorizedException({ error: 'authentication_failed' });

    const member = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findFirst({
        where: { tenantId, userId: user.sub },
        select: { status: true },
      }),
    );
    if (!member || member.status !== 'active') {
      throw new UnauthorizedException({ error: 'authentication_failed' });
    }

    // Only what the HUMAN ticked, intersected with what the envelope requested.
    // `mcp:ack` is default-unchecked on the screen, so a client asking for it
    // does not get it unless the manager deliberately grants it.
    const approved = (body?.scopes ?? ['mcp:read']).filter((s) => envelope.scopes.includes(s));
    if (approved.length === 0) approved.push('mcp:read');

    let incidentId: string | null = null;
    if (envelope.incidentNumber !== undefined) {
      const incident = await withTenant(this.prisma, tenantId, (tx) =>
        tx.incident.findFirst({
          where: { tenantId, number: envelope.incidentNumber },
          select: { id: true },
        }),
      );
      if (!incident) throw new UnauthorizedException({ error: 'authentication_failed' });
      incidentId = incident.id;
    }

    const code = await this.provider.mintAuthorizationCode({
      envelope,
      tenantId,
      userId: user.sub,
      approvedScopes: approved,
      incidentId,
    });
    redirect.searchParams.set('code', code);
    return { redirectTo: redirect.href };
  }

  // -------------------------------------------------------------------------
  // The MCP transport
  // -------------------------------------------------------------------------

  /**
   * GLOBAL, organization-agnostic (feature 086). Same guard, same rate limit,
   * same 401 shape as the per-org route — the only difference is that there
   * is no `:slug` to resolve from the path at all, ever; the organization was
   * already fixed when the grant was minted (research D1).
   */
  @All('mcp')
  @UseGuards(McpThrottlerGuard)
  // Hardening pass (issue #166/#170, FR-003a): the global ThrottlerGuard was
  // independently re-enforcing this same route's `default`-throttler decorator
  // metadata (the frozen MCP_RATE_LIMIT constant, keyed by IP), capping the
  // effective limit below whatever McpThrottlerGuard's live, config-driven
  // limit allowed. Skipping `default` here and using the dedicated `mcp` named
  // throttler instead means McpThrottlerGuard is the ONLY guard enforcing a
  // limit on these routes (research.md's Senior Design Review Corrections §2).
  @SkipThrottle({ default: true })
  @Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
  async mcpGlobal(@Req() req: ReqLike, @Res() res: ServerResponse) {
    await this.transport(undefined, undefined, req, res);
  }

  /** Organization-wide. Default-deny: 401 + `WWW-Authenticate` discovery hint. */
  @All('o/:slug/mcp')
  @UseGuards(McpThrottlerGuard)
  // Hardening pass (issue #166/#170, FR-003a): the global ThrottlerGuard was
  // independently re-enforcing this same route's `default`-throttler decorator
  // metadata (the frozen MCP_RATE_LIMIT constant, keyed by IP), capping the
  // effective limit below whatever McpThrottlerGuard's live, config-driven
  // limit allowed. Skipping `default` here and using the dedicated `mcp` named
  // throttler instead means McpThrottlerGuard is the ONLY guard enforcing a
  // limit on these routes (research.md's Senior Design Review Corrections §2).
  @SkipThrottle({ default: true })
  @Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
  async mcp(@Param('slug') slug: string, @Req() req: ReqLike, @Res() res: ServerResponse) {
    await this.transport(slug, undefined, req, res);
  }

  /** Incident-scoped (FR-033). Same code path, a narrower resource. */
  @All('o/:slug/i/:number/mcp')
  @UseGuards(McpThrottlerGuard)
  // Hardening pass (issue #166/#170, FR-003a): the global ThrottlerGuard was
  // independently re-enforcing this same route's `default`-throttler decorator
  // metadata (the frozen MCP_RATE_LIMIT constant, keyed by IP), capping the
  // effective limit below whatever McpThrottlerGuard's live, config-driven
  // limit allowed. Skipping `default` here and using the dedicated `mcp` named
  // throttler instead means McpThrottlerGuard is the ONLY guard enforcing a
  // limit on these routes (research.md's Senior Design Review Corrections §2).
  @SkipThrottle({ default: true })
  @Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
  async mcpForIncident(
    @Param('slug') slug: string,
    @Param('number') number: string,
    @Req() req: ReqLike,
    @Res() res: ServerResponse,
  ) {
    await this.transport(slug, Number(number), req, res);
  }

  private async transport(
    slug: string | undefined,
    incidentNumber: number | undefined,
    req: ReqLike,
    res: ServerResponse,
  ): Promise<void> {
    const token = extractBearer(req);
    try {
      await this.gateway.handleMcpRequest(slug, req, res, token, req.body, incidentNumber);
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        if (!res.headersSent) {
          res.statusCode = 401;
          res.setHeader('WWW-Authenticate', this.gateway.wwwAuthenticate(slug, incidentNumber));
          res.setHeader('content-type', 'application/json');
          // THE UNIFORM BODY. Identical for an unknown organization, a
          // non-member, a revoked grant, an expired credential and a session
          // token presented here (FR-011, SC-011).
          res.end(JSON.stringify({ error: 'unauthorized' }));
        }
        return;
      }
      throw err;
    }
  }
}

/** Read the Bearer credential from an Authorization header (case-insensitive). */
function extractBearer(req: ReqLike): string | undefined {
  const header = req.headers['authorization'];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return undefined;
  const [scheme, token] = value.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
  return token.trim();
}
