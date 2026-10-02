// multi-source.service.ts — feature 011. Extends the feature-002 trigger gateway
// with multi-provider normalization (Datadog/Coralogix/Grafana), similar-incident
// retrieval, and paging drafts — all from the pure @landfall/triggers lib. Read-
// only + tenant-scoped; paging egress reuses feature-009 (approval-gated, dry-run).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  buildPageDraft,
  findSimilarIncidents,
  normalizeTrigger,
  type IncidentSummary,
} from '@landfall/triggers';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';

@Injectable()
export class MultiSourceTriggersService {
  constructor(private readonly prisma: PrismaService, private readonly incidents: IncidentsService) {}

  /** Normalize a provider alert into the canonical trigger; unknown source → 400. */
  normalize(source: string, payload: Record<string, unknown>) {
    try {
      return normalizeTrigger(source, payload ?? {}, new Date().toISOString());
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /**
   * Similar past incidents, ranked (MVP: title keyword overlap); empty when no history.
   *
   * Demo rooms are left out in both directions (specs/20261002-124029-practice-rooms,
   * FR-026): an incident that never happened (`demo.marked { synthetic: true }`, the
   * first-run guided demo or a Demo sandbox run) is never offered as a similar
   * incident to a real one, and a demo room is offered none, so nothing from the
   * organization's real record is pulled into a demo and nothing from a demo into
   * the record. Read inside the tenant's own transaction, so the marker read and
   * the incident reads see the same rows under row-level security.
   */
  async similar(slug: string, incidentId: string) {
    const tenantId = await this.resolveTenantId(slug);
    const { current, others, markers } = await withTenant(this.prisma, tenantId, async (tx) => {
      const current = await tx.incident.findFirst({ where: { id: incidentId, tenantId }, select: { title: true } });
      if (!current) return { current, others: [], markers: [] };
      const markers = await tx.timelineEvent.findMany({
        where: { tenantId, type: 'demo.marked' },
        select: { incidentId: true, type: true, payload: true },
      });
      const others = await tx.incident.findMany({
        where: { tenantId, NOT: { id: incidentId } },
        select: { id: true, title: true },
        take: 200,
      });
      return { current, others, markers };
    });
    if (!current) throw new NotFoundException(`incident ${incidentId} not found`);
    const demoRooms = new Set(markers.filter((m) => isSyntheticTimeline([m])).map((m) => m.incidentId));
    if (demoRooms.has(incidentId)) return { items: [] };
    const candidates: IncidentSummary[] = others
      .filter((o) => !demoRooms.has(o.id))
      .map((o) => ({ incidentId: o.id, title: o.title ?? '', entity: '', signal: '' }));
    const items = findSimilarIncidents({ entity: '', signal: '', title: current.title ?? '' }, candidates).slice(0, 10);
    return { items };
  }

  /** Paging draft (entity + severity + join link). Sending reuses feature-009 (approval-gated, dry-run). */
  async pageDraft(slug: string, incidentId: string, baseUrl?: string) {
    const tenantId = await this.resolveTenantId(slug);
    const inc = await this.prisma.incident.findFirst({ where: { id: incidentId, tenantId }, select: { title: true, severity: true } });
    if (!inc) throw new NotFoundException(`incident ${incidentId} not found`);
    let entity = inc.title ?? 'unknown';
    try {
      const state = await this.incidents.getState(slug, incidentId);
      const inner = (state.state ?? {}) as { entity?: string | null };
      if (inner.entity) entity = inner.entity;
    } catch { /* best-effort entity */ }
    return buildPageDraft({ entity, severity: inc.severity ?? 'SEV-?', title: inc.title ?? 'Incident' }, incidentId, baseUrl);
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }
}
