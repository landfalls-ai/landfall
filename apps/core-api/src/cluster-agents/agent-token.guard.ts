// agent-token.guard.ts: authenticates every `/agents/v1/*` call
// (contracts/agent-protocol.md "Authentication", task S4).
//
// `Authorization: Bearer <lfa_ token>` plus `X-Landfall-Connection: <connectionId>`. The
// token is hashed and resolved through the SECURITY DEFINER `landfall_resolve_agent_token`
// before any tenant scope (the token decides the tenant). Every refusal (no header, a
// malformed token, an unknown or revoked one, a rotation overlap that ended, a token whose
// connection differs from the header) is the SAME `401 {"error":"unauthorized"}`, so a
// caller learns nothing about which part was wrong.
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService, resolveAgentTokenByHash } from '@landfall/persistence';
import { hashAgentToken, isAgentTokenShape } from './agent-token';
import { isAgentIntegrationId, type AgentIntegrationId } from './agent-integrations';

/** What the guard attaches to the request. */
export interface AgentPrincipal {
  tenantId: string;
  /** Which agent product: `kubernetes` (a cluster agent) or `mysql`. */
  integrationId: AgentIntegrationId;
  connectionId: string;
  tokenId: string;
}

export interface AgentRequest {
  headers: Record<string, string | string[] | undefined>;
  agent?: AgentPrincipal;
  /** Read by the global audit interceptor, so the record lands on the tenant's own chain. */
  tenantId?: string;
  user?: { sub: string; tenantId: string };
}

export const UNAUTHORIZED_BODY = { error: 'unauthorized' } as const;

function header(req: AgentRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

@Injectable()
export class AgentTokenGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AgentRequest>();
    const token = /^Bearer (.+)$/.exec(header(req, 'authorization') ?? '')?.[1]?.trim() ?? '';
    const connectionId = (header(req, 'x-landfall-connection') ?? '').trim();
    if (!isAgentTokenShape(token) || !connectionId) throw new UnauthorizedException(UNAUTHORIZED_BODY);
    const resolved = await resolveAgentTokenByHash(this.prisma, hashAgentToken(token));
    if (!resolved || !isAgentIntegrationId(resolved.integrationId) || resolved.connectionId !== connectionId) {
      throw new UnauthorizedException(UNAUTHORIZED_BODY);
    }
    req.agent = { tenantId: resolved.tenantId, integrationId: resolved.integrationId, connectionId: resolved.connectionId, tokenId: resolved.tokenId };
    req.tenantId = resolved.tenantId;
    req.user = {
      sub: resolved.integrationId === 'kubernetes' ? `cluster-agent:${resolved.connectionId}` : `${resolved.integrationId}-agent:${resolved.connectionId}`,
      tenantId: resolved.tenantId,
    };
    return true;
  }
}
