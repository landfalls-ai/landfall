// org-memory-summary.controller.ts — Story 7 (Edge Bridge / team-member local
// agent): read-only history scoped to the joined incident, plus an org-wide
// summary. Member-gated, no admin distinction (FR-018) — same guard chain
// every other Edge-Bridge-reachable route already uses. Two controllers in one
// file, same pattern as `declared-intent.controller.ts`'s member/admin split,
// here it's incident-scoped vs. org-scoped instead (contracts/edge-bridge-tool.md).
import { Controller, Get, Inject, Logger, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import { AUTHORIZER, PoliciesGuard, RequirePermission, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { orgByTenantId, resolveTenantIdBySlug, PrismaService } from '@landfall/persistence';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { OrgMemoryReadService } from './org-memory-read.service';
import { MemoryProposalService } from './memory-proposal.service';
import { toIncidentDisplayIds } from './display-ids';

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

/** Same lookup, plus the org name `toIncidentDisplayIds` needs. */
async function requireTenant(prisma: PrismaService, slug: string): Promise<{ id: string; name: string }> {
  const id = await requireTenantId(prisma, slug);
  const org = await orgByTenantId(prisma, id, { name: true });
  return { id, name: org?.name ?? '' };
}

/** History relevant to the CURRENTLY JOINED incident — same data/confidence
 * rules as the hosted MCP gateway's `get_org_history` (Story 4). */
@Controller('o/:slug/incidents/:incidentId/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OrgMemoryIncidentHistoryController {
  private readonly logger = new Logger(OrgMemoryIncidentHistoryController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
    private readonly incidents: IncidentsService,
    private readonly memoryProposals: MemoryProposalService,
  ) {}

  @Get()
  async history(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    const { id: tenantId, name: orgName } = await requireTenant(this.prisma, slug);
    // 404s on an unknown incident, same as every other incident-scoped route.
    const raw = (await this.incidents.getState(slug, incidentId)) as { state?: { title?: string | null; severity?: string | null } };
    // specs/20260921-101054-war-room-chat-context (T052b, research.md R11):
    // the EventBus subscription that would normally apply a
    // `memory.proposal.decided` is deliver-new only — replay any pair this
    // reactor missed (e.g. it was down) before this route's own read, so a
    // member who opens the incident's memory tab always sees the decision.
    // Best-effort: a fold failure must not break the read itself.
    await this.memoryProposals.foldDecisions(tenantId, incidentId).catch((e: unknown) => {
      this.logger.warn(`memory-proposal foldDecisions failed for incident ${incidentId}: ${e instanceof Error ? e.message : String(e)}`);
    });
    const topic = [raw.state?.title, raw.state?.severity].filter(Boolean).join(' ') || incidentId;
    const entries = await this.read.findRelevant(tenantId, topic);
    // PR #464 review finding: never leave a raw incident id in a response this
    // surface (Edge Bridge) hands back to a caller — display ids only.
    const rawIds = [...new Set(entries.flatMap((e) => e.sourceIncidentIds))];
    const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
    const displayIdOf = new Map(rawIds.map((id, i) => [id, displayIds[i] ?? id]));
    return {
      entries: entries.map((e) => ({ ...e, sourceIncidentIds: e.sourceIncidentIds.map((id) => displayIdOf.get(id) ?? id) })),
    };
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
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
  ) {}

  @Get('summary')
  async summary(@Param('slug') slug: string) {
    const tenantId = await requireTenantId(this.prisma, slug);
    return this.read.getSummary(tenantId);
  }

  /** GET /o/:slug/memory/entries — Grandbo epic (Story 1/2, research.md
   * R14): every non-`deleted` entry, member-readable (the class-level guard
   * above already requires `member`, so no admin gate is missing here — this
   * route is the fix for the finding that no member read of the entries list
   * existed before this epic). `canAdminister` is computed explicitly (not
   * via a guard) so the client can decide whether to render Story 3's
   * add-entry action and the edit/delete controls (FR-020) — it is never
   * used to skip the real server-side 403 those mutation routes still
   * enforce independently. Source incidents are returned as
   * `{incidentId, incidentDisplayId}` pairs (research.md R16/S9), the same
   * conversion the Edge-Bridge history route below already applies. */
  @Get('entries')
  async entries(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { id: tenantId, name: orgName } = await requireTenant(this.prisma, slug);
    const rows = await this.read.listVisibleForMember(tenantId);
    const rawIds = [...new Set(rows.flatMap((e) => e.sourceIncidentIds))];
    const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
    const displayIdOf = new Map(rawIds.map((id, i) => [id, displayIds[i] ?? id]));
    // Explicit field list, NOT `...e` — `sourceIncidentIds` (raw) is
    // deliberately replaced by `sourceIncidents` (paired), never sent
    // alongside it (research.md R16/S9's whole point is one consistent,
    // linkable shape, not a redundant raw id sitting next to it).
    const entries = rows.map((e) => ({
      id: e.id,
      subjectType: e.subjectType,
      subjectKey: e.subjectKey,
      tags: e.tags,
      title: e.title,
      summary: e.summary,
      confidence: e.confidence,
      status: e.status,
      revision: e.revision,
      sourceIncidents: e.sourceIncidentIds.map((id) => ({ incidentId: id, incidentDisplayId: displayIdOf.get(id) ?? id })),
      ...(e.createdByName ? { createdByName: e.createdByName } : {}),
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      // T057: an accepted memory-proposal expiry (`org_memory_entries.
      // expires_at`, migration 0068) — `null` for every entry without one
      // (extraction, an admin's own hand-written entry, or a proposal
      // accepted with no expiry).
      expiresAt: e.expiresAt ?? null,
    }));
    const canAdminister = await this.authz.check(userSubject(req.user!.sub), 'admin', orgObject(tenantId));
    return { entries, canAdminister };
  }

  /** GET /o/:slug/memory/:entryId/citations — Grandbo epic (Story 4).
   * Absence (unknown/uncited entryId) is `{ citations: [] }`, never a 404 —
   * matches this module's existing "absence looks like nothing on record"
   * convention (FR-016). */
  @Get(':entryId/citations')
  async citations(@Param('slug') slug: string, @Param('entryId') entryId: string) {
    const { id: tenantId, name: orgName } = await requireTenant(this.prisma, slug);
    const rows = await this.read.getCitations(tenantId, entryId);
    const rawIds = [...new Set(rows.map((r) => r.citingIncidentId))];
    const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
    const displayIdOf = new Map(rawIds.map((id, i) => [id, displayIds[i] ?? id]));
    return {
      citations: rows.map((r) => ({
        citingIncidentId: r.citingIncidentId,
        citingIncidentDisplayId: displayIdOf.get(r.citingIncidentId) ?? r.citingIncidentId,
        citedAt: r.citedAt.toISOString(),
      })),
    };
  }
}
