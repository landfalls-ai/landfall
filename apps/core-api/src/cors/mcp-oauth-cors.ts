// mcp-oauth-cors.ts — hardening pass (issue #171), senior-design-review
// correction. `McpGatewayController` exposes a public OAuth surface for
// arbitrary third-party MCP client software — `.well-known/*` discovery,
// dynamic client registration, token exchange — which the general allow-list
// (cors-allow-list.ts) would otherwise silently break, since it is reachable
// cross-origin today only because of the app-wide `origin: true` this feature
// removes. This traffic never uses cookies (MCP clients authenticate with
// bearer tokens obtained THROUGH this very flow), so it needs "any origin"
// but explicitly NOT "any origin with credentials" — see
// contracts/cors-allow-list.md's "MCP OAuth surface carve-out".
//
// Typed against plain Node `IncomingMessage`/`ServerResponse` (the same
// `ReqLike`-style minimal typing `mcp-gateway.controller.ts` already uses),
// not `express`'s own types — this codebase has no `@types/express`
// dependency, by convention (see `triggers/pagerduty-body-limit.ts`).
import type { IncomingMessage, ServerResponse } from 'node:http';

interface ExpressReqLike extends IncomingMessage {
  path: string;
  method: string;
}

/** Path prefixes/exact paths this exemption applies to. Deliberately narrow —
 *  not a general "some routes skip CORS" mechanism. */
const MCP_OAUTH_PATHS = [
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource',
  '/mcp/register',
  '/mcp/token',
  '/mcp/revoke',
];

function matchesMcpOAuthPath(path: string): boolean {
  return MCP_OAUTH_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Express middleware, mounted BEFORE the general `app.enableCors(...)` call
 * so it is not shadowed by the narrower allow-list. Allows any origin,
 * WITHOUT credentials, only for the MCP OAuth discovery/registration/token
 * paths above; passes through unchanged for every other path.
 */
export function mcpOAuthCors() {
  return (req: ExpressReqLike, res: ServerResponse, next: () => void) => {
    if (matchesMcpOAuthPath(req.path)) {
      const origin = req.headers.origin;
      res.setHeader('Access-Control-Allow-Origin', typeof origin === 'string' ? origin : '*');
      res.setHeader('Vary', 'Origin');
      // Deliberately NO Access-Control-Allow-Credentials — this surface is
      // uncredentialed by design, unlike the general allow-list's promise.
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        const requestedHeaders = req.headers['access-control-request-headers'];
        res.setHeader(
          'Access-Control-Allow-Headers',
          typeof requestedHeaders === 'string' ? requestedHeaders : 'content-type, authorization',
        );
        res.statusCode = 204;
        res.end();
        return;
      }
    }
    next();
  };
}
