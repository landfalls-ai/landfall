// org-memory-summary.controller.ts — Story 7 (Edge Bridge / team-member local
// agent): read-only history scoped to the joined incident, plus an org-wide
// summary. Member-gated, no admin distinction (FR-018) — same guard chain
// every other Edge-Bridge-reachable route already uses. Two controllers in one
// file, same pattern as `declared-intent.controller.ts`'s member/admin split,
// here it's incident-scoped vs. org-scoped instead (contracts/edge-bridge-tool.md).
import { Controller, Get, Inject, Logger, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import { AUTHORIZER, OrgTenantId, PoliciesGuard, RequirePermission, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { OrgMemoryReadService } from './org-memory-read.service';
import { MemoryProposalService } from './memory-proposal.service';
import { toIncidentDisplayIds } from './display-ids';
import { errorMessage } from '../common/error-message';
import { isUuid } from '../common/is-uuid';
import { MemoryEntryPresenter, type MemoryEntryDetail, type MemoryEntryListItem } from './memory-entry-presenter';

/** The org name `toIncidentDisplayIds` needs, for the tenant PoliciesGuard resolved. */
async function orgNameOf(prisma: PrismaService, tenantId: string): Promise<string> {
  const org = await orgByTenantId(prisma, tenantId, { name: true });
  return org?.name ?? '';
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
  async history(
    @Param('slug') slug: string,
    @OrgTenantId() tenantId: string,
    @Param('incidentId') incidentId: string,
  ) {
    const orgName = await orgNameOf(this.prisma, tenantId);
    // 404s on an unknown incident, same as every other incident-scoped route.
    const raw = (await this.incidents.getState(slug, incidentId)) as { state?: { title?: string | null; severity?: string | null } };
    // specs/20260921-101054-war-room-chat-context (T052b, research.md R11):
    // the EventBus subscription that would normally apply a
    // `memory.proposal.decided` is deliver-new only — replay any pair this
    // reactor missed (e.g. it was down) before this route's own read, so a
    // member who opens the incident's memory tab always sees the decision.
    // Best-effort: a fold failure must not break the read itself.
    await this.memoryProposals.foldDecisions(tenantId, incidentId).catch((e: unknown) => {
      this.logger.warn(`memory-proposal foldDecisions failed for incident ${incidentId}: ${errorMessage(e)}`);
    });
    const topic = [raw.state?.title, raw.state?.severity].filter(Boolean).join(' ') || incidentId;
    const entries = await this.read.findRelevant(tenantId, topic);
    // PR #464 review finding: never leave a raw incident id in a response this
    // surface (Edge Bridge) hands back to a caller — display ids only.
    const rawIds = [...new Set(entries.flatMap((e) => e.sourceIncidentIds))];
    const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
    const displayIdOf = new Map(rawIds.map((id, i) => [id, displayIds[i] ?? id]));
    return {
      // `evidence` (migration 0070) carries raw incident ids, so it is taken
      // out before the spread: this surface hands back display ids only.
      entries: entries.map(({ evidence: _evidence, ...e }) => ({ ...e, sourceIncidentIds: e.sourceIncidentIds.map((id) => displayIdOf.get(id) ?? id) })),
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
    private readonly presenter: MemoryEntryPresenter,
  ) {}

  @Get('summary')
  async summary(@OrgTenantId() tenantId: string) {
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
  async entries(@OrgTenantId() tenantId: string, @Req() req: SessionRequest): Promise<{ entries: MemoryEntryListItem[]; canAdminister: boolean }> {
    const rows = await this.read.listVisibleForMember(tenantId);
    // specs/20261002-second-brain-learning-cycle (contracts/rest.md section
    // 1): each entry also says what kind of belief it is and how mature it is
    // (derived here, never stored). The presenter builds the item for this
    // list, for the detail below and for the retire route, from one place.
    const entries = await this.presenter.toListItems(tenantId, rows);
    const canAdminister = await this.authz.check(userSubject(req.user!.sub), 'admin', orgObject(tenantId));
    return { entries, canAdminister };
  }

  /** GET /o/:slug/memory/entries/:entryId: why the brain holds one belief
   * (specs/20261002-second-brain-learning-cycle, FR-019): its reasoning, the
   * findings it rests on (quoted, each with its incident, withdrawn ones
   * marked), its history, its links and where it was used later. Member
   * readable, like the list. 404 when the entry does not exist in the tenant. */
  @Get('entries/:entryId')
  async entry(@OrgTenantId() tenantId: string, @Param('entryId') entryId: string): Promise<MemoryEntryDetail> {
    const detail = isUuid(entryId) ? await this.presenter.detail(tenantId, entryId) : null;
    if (!detail) throw new NotFoundException();
    return detail;
  }

  /** GET /o/:slug/memory/:entryId/citations — Grandbo epic (Story 4).
   * Absence (unknown/uncited entryId) is `{ citations: [] }`, never a 404 —
   * matches this module's existing "absence looks like nothing on record"
   * convention (FR-016). */
  @Get(':entryId/citations')
  async citations(@OrgTenantId() tenantId: string, @Param('entryId') entryId: string) {
    const orgName = await orgNameOf(this.prisma, tenantId);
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
