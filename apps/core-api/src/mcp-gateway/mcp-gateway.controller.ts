// mcp-gateway.controller.ts — the internet-facing HTTP surface of the remote
// read-only MCP gateway (feature 030). It exposes:
//   • OAuth / MCP-authorization DISCOVERY (unauthenticated, per the MCP auth
//     spec): protected-resource metadata (RFC 9728) + authorization-server
//     metadata (RFC 8414) referencing the existing Keycloak realm;
//   • Dynamic Client Registration (RFC 7591) via a SAFE proxy to Keycloak;
//   • the MCP Streamable-HTTP transport at /o/:slug/mcp — auth-gated (401 +
//     WWW-Authenticate on a missing/invalid token, default-deny) and
//     per-identity rate-limited.
// The controller stays thin: all auth/scope/dispatch/audit logic is in the
// service; the SDK transport writes the MCP response directly to `res`.
import { All, Controller, Get, Param, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpGatewayService } from './mcp-gateway.service';
import { McpThrottlerGuard, MCP_RATE_LIMIT, MCP_RATE_TTL_MS } from './mcp-throttle.guard';

/** Structural shape of the Express req/res we touch (kept framework-agnostic). */
interface ReqLike extends IncomingMessage {
  headers: IncomingMessage['headers'];
  body?: unknown;
}

@Controller()
export class McpGatewayController {
  constructor(private readonly gateway: McpGatewayService) {}

  /** RFC 9728 protected-resource metadata for a specific per-tenant resource. */
  @Get('.well-known/oauth-protected-resource/o/:slug/mcp')
  protectedResourceForSlug(@Param('slug') slug: string) {
    return this.gateway.protectedResourceMetadata(slug);
  }

  /** RFC 8414 authorization-server metadata (references Keycloak + the DCR proxy). */
  @Get('.well-known/oauth-authorization-server')
  authorizationServer() {
    return this.gateway.authorizationServerMetadata();
  }

  /** Dynamic Client Registration proxy (RFC 7591) — safe policy enforced in the service. */
  @Post('mcp/register')
  async register(@Req() req: ReqLike, @Res() res: ServerResponse) {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { status, body: out } = await this.gateway.register(body);
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(out));
  }

  /**
   * The MCP Streamable-HTTP transport (POST for JSON-RPC, GET for the server
   * event stream). Every request MUST carry a valid bearer token; a missing/
   * invalid one is answered 401 + WWW-Authenticate (default-deny discovery).
   */
  @All('o/:slug/mcp')
  @UseGuards(McpThrottlerGuard)
  @Throttle({ default: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
  async mcp(@Param('slug') slug: string, @Req() req: ReqLike, @Res() res: ServerResponse) {
    const token = extractBearer(req);
    try {
      await this.gateway.handleMcpRequest(slug, req, res, token, req.body);
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        if (!res.headersSent) {
          res.statusCode = 401;
          res.setHeader('WWW-Authenticate', this.gateway.wwwAuthenticate(slug));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: 'unauthorized' }));
        }
        return;
      }
      throw err;
    }
  }
}

/** Read the Bearer token from an Authorization header (case-insensitive). */
function extractBearer(req: ReqLike): string | undefined {
  const header = req.headers['authorization'];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return undefined;
  const [scheme, token] = value.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
  return token.trim();
}
