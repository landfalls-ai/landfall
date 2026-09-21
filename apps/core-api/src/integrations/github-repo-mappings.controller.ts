// github-repo-mappings.controller.ts — `POST /o/:slug/integrations/github/
// repo-mappings/confirm` (specs/20260921-101054-war-room-chat-context, T055,
// FR-030, research.md R13): a room member confirms a pending service↔repo
// mapping from the room's change card. Patches the ConfigStore's
// `repoMappings` entry status to `confirmed` (through
// `IntegrationsService.patchConfig`, the SAME merge/validate path every other
// config write goes through — never a bare `store.save`), records
// `confirmedBy`, audits `github.repo-mapping.confirmed`, and appends
// `repo.mapping.confirmed { service, owner, repo }` to every OPEN incident of
// this tenant whose entity service matches (so every open room's change card
// reflects the confirmation without a client refresh race).
//
// Member-gated like `room-context.controller.ts` — the
// `governance-settings.controller.ts` guard STACK (`SessionAuthGuard` +
// `PoliciesGuard`), but `member` rather than `admin`: any responder may
// confirm a mapping, the same way any responder may attach room context
// (FR-022's "any room member... no approval step").
import { Body, Controller, HttpCode, Inject, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { AuditService } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import type { ConfigStore } from '@landfall/integrations';
import { RepoMappingConfirmedPayloadSchema } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { CONFIG_STORE } from './config-store.token';
import { IntegrationsService } from './integrations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { incidentService } from '../incidents/room-context.service';
import type { FrameEvent } from '@landfall/context-frame';

/** The confirm body: `RepoMappingConfirmedPayloadSchema` minus the
 * server-stamped `displayName`. */
const ConfirmMappingBodySchema = RepoMappingConfirmedPayloadSchema.omit({ displayName: true });
export type ConfirmMappingBody = z.infer<typeof ConfirmMappingBodySchema>;

interface RepoMappingEntry {
  service?: unknown;
  owner?: unknown;
  repo?: unknown;
  status?: unknown;
  provenance?: unknown;
  path?: unknown;
  confidence?: unknown;
  confirmedBy?: unknown;
}

/** How many open incidents to scan for `repo.mapping.confirmed` fan-out —
 * best-effort, same bound `github-repo-mapping.service.ts`'s own
 * `knownServices()` enumeration uses for the same reason (a bounded page,
 * not a full-tenant scan, on a route that must still respond quickly). */
const OPEN_INCIDENT_SCAN_LIMIT = 200;

@Controller('o/:slug/integrations/github/repo-mappings')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class GithubRepoMappingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly incidents: IncidentsService,
    private readonly audit: AuditService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  ) {}

  @Post('confirm')
  @HttpCode(200)
  async confirm(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ConfirmMappingBodySchema)) body: ConfirmMappingBody,
    @Req() req: SessionRequest,
  ): Promise<{ confirmed: true }> {
    const actor = req.user!.sub;
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);

    const entry = await this.store.get(tenantId, 'github', 'default');
    const mappings = ((entry?.nonSecrets as { repoMappings?: RepoMappingEntry[] } | undefined)?.repoMappings ?? []) as RepoMappingEntry[];
    const idx = mappings.findIndex(
      (m) =>
        typeof m.service === 'string' &&
        typeof m.owner === 'string' &&
        typeof m.repo === 'string' &&
        m.service === body.service &&
        m.owner.toLowerCase() === body.owner.toLowerCase() &&
        m.repo.toLowerCase() === body.repo.toLowerCase(),
    );
    if (idx < 0) throw new NotFoundException(`no mapping on record for ${body.service} -> ${body.owner}/${body.repo}`);

    const next = [...mappings];
    next[idx] = { ...next[idx], status: 'confirmed', confirmedBy: actor };
    await this.integrations.patchConfig(slug, 'github', 'default', { repoMappings: next });

    await this.audit
      .record({
        tenantId,
        actorType: 'human',
        actorId: actor,
        action: 'github.repo-mapping.confirmed',
        targetType: 'integration',
        targetId: `github/default/${body.service}`,
        outcome: 'allowed',
        metadata: { service: body.service, owner: body.owner, repo: body.repo },
      })
      .catch(() => undefined); // best-effort, like every semantic audit write in this codebase; the interceptor row exists regardless

    await this.fanOutToOpenIncidents(slug, tenantId, body, actor);
    return { confirmed: true };
  }

  /** FR-030: every OPEN incident of this tenant whose entity service matches
   * gets `repo.mapping.confirmed` so its change card can offer the confirmed
   * mapping without a refresh. Best-effort per incident — one stale-seq race
   * or a since-closed incident must not abort the rest. */
  private async fanOutToOpenIncidents(slug: string, tenantId: string, body: ConfirmMappingBody, actor: string): Promise<void> {
    const { items } = await this.incidents.listIncidents(slug, { limit: OPEN_INCIDENT_SCAN_LIMIT }).catch(() => ({ items: [], nextCursor: null }));
    const open = items.filter((i) => i.status === 'open');
    for (const item of open) {
      try {
        const timeline = await this.incidents.getTimelineByTenant(tenantId, item.id);
        if (incidentService(timeline as unknown as FrameEvent[]) !== body.service) continue;
        const expectedSeq = timeline.reduce((max, e) => (typeof e.seq === 'number' && e.seq >= max ? e.seq + 1 : max), 0);
        await this.incidents.appendEvent(
          slug,
          item.id,
          { type: 'repo.mapping.confirmed', expectedSeq, payload: { service: body.service, owner: body.owner, repo: body.repo } },
          actor,
        );
      } catch {
        // best-effort — a race on expectedSeq or a since-closed incident must not abort the rest of the fan-out
      }
    }
  }
}
