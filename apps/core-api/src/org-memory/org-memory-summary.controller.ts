// org-memory-summary.controller.ts — Story 7 (Edge Bridge / team-member local
// agent): read-only history scoped to the joined incident, plus an org-wide
// summary. Member-gated, no admin distinction (FR-018) — same guard chain
// every other Edge-Bridge-reachable route already uses. Two controllers in one
// file, same pattern as `declared-intent.controller.ts`'s member/admin split,
// here it's incident-scoped vs. org-scoped instead (contracts/edge-bridge-tool.md).
import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { resolveTenantIdBySlug, PrismaService } from '@landfall/persistence';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { OrgMemoryReadService } from './org-memory-read.service';

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

/** History relevant to the CURRENTLY JOINED incident — same data/confidence
 * rules as the hosted MCP gateway's `get_org_history` (Story 4). */
@Controller('o/:slug/incidents/:incidentId/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OrgMemoryIncidentHistoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
    private readonly incidents: IncidentsService,
  ) {}

  @Get()
  async history(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    const tenantId = await requireTenantId(this.prisma, slug);
    // 404s on an unknown incident, same as every other incident-scoped route.
    const raw = (await this.incidents.getState(slug, incidentId)) as { state?: { title?: string | null; severity?: string | null } };
    const topic = [raw.state?.title, raw.state?.severity].filter(Boolean).join(' ') || incidentId;
    const entries = await this.read.findRelevant(tenantId, topic);
    return { entries };
  }
}

/** Organization-wide summary (FR-017) — NOT incident-scoped, a new capability
 * class for this surface (R14). */
@Controller('o/:slug/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OrgMemorySummaryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
  ) {}

  @Get('summary')
  async summary(@Param('slug') slug: string) {
    const tenantId = await requireTenantId(this.prisma, slug);
    return this.read.getSummary(tenantId);
  }
}
