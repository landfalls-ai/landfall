// assistants.controller.ts — "connected assistants", from Landfall's side
// (feature 042, FR-012/FR-046).
//
// A manager must be able to see and cut a connection FROM LANDFALL, without the
// assistant application. That matters more here than for an ordinary integration
// for two reasons: the application registered itself, so nobody vetted it; and
// the person most likely to need to revoke is the person who has just realised
// they approved something they did not mean to, at which point telling them to
// go and find a setting inside that same application is useless.
//
// The client's name is shown as SELF-DECLARED, exactly as on the consent screen.
// It is attacker-supplied text in both places and must read that way in both.

import {
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { McpTokenService } from './mcp-token.service';
import { findGrantOfUser, listLiveGrantsOfUser } from './assistant-grants';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';

export interface ConnectedAssistantView {
  /** The grant id — opaque to the user, used only to revoke. */
  id: string;
  /** SELF-DECLARED by the application. Never presented as verified. */
  clientNameAsDeclared: string;
  organization: string;
  /** `Acme 42` for an incident-scoped connection, else null. */
  incident: string | null;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  /** The URL to paste into an assistant, so the manager can find it (FR-046). */
  connectorUrl: string;
}

@Controller('me/assistants')
@UseGuards(SessionAuthGuard)
export class McpAssistantsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: McpTokenService,
    private readonly audit: AuditService,
  ) {}

  /** This user's live connections, newest first. */
  @Get()
  async list(@Req() req: SessionRequest): Promise<{ assistants: ConnectedAssistantView[] }> {
    const userId = req.user?.sub ?? '';
    // Read through `assistant-grants.ts`, never bare: this route has no tenant, and
    // a bare read of `mcp_grants` matches nothing under row level security.
    const grants = await listLiveGrantsOfUser(this.prisma, userId);
    return {
      assistants: grants.map((g) => ({
        id: g.id,
        clientNameAsDeclared: g.clientName,
        organization: g.organizationName,
        incident: g.incidentNumber !== null ? `${g.organizationName} ${g.incidentNumber}` : null,
        scopes: g.scopes,
        createdAt: g.createdAt.toISOString(),
        lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
        connectorUrl: g.resource,
      })),
    };
  }

  /**
   * Revoke one connection. Effective on the connection's NEXT request, because
   * `resolveScope` re-reads the grant every time — seconds in practice, where
   * SC-012 allows five minutes.
   *
   * Scoped to the caller's own grants: `id` alone is not authorization.
   */
  @Delete(':id')
  async revoke(@Req() req: SessionRequest, @Param('id') id: string): Promise<{ revoked: true }> {
    const userId = req.user?.sub ?? '';
    const grant = await findGrantOfUser(this.prisma, userId, id);
    if (!grant) throw new NotFoundException('no such connected assistant');

    await this.tokens.revokeGrant(grant.id);
    await this.audit
      .record({
        tenantId: grant.tenantId,
        actorType: 'human',
        actorId: userId,
        action: 'mcp.grant.revoked',
        targetType: 'organization',
        targetId: grant.tenantId,
        outcome: 'allowed',
        metadata: { grantId: grant.id, clientId: grant.clientId },
      })
      .catch(() => undefined);

    return { revoked: true };
  }
}
