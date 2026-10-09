// postmortems.service.ts — specs/20260911-153730-org-signin-dashboard
// (research.md R5a, data-model.md §3, contracts/core-api-endpoints.md §3).
//
// Org-wide postmortems list, read from `incident_metrics.postmortem_status`
// (a DERIVED projection folded by `IncidentsService.computeRollup` from each
// incident's own `scribe.postmortem.drafted` event — Principle IV; never a
// second source of truth). This service owns no write path: postmortem
// content itself stays `ScribeService`'s (draft/save/export, untouched).
//
// Pagination reuses `incident-cursor.ts`'s existing `Incident.number`-based
// cursor AS-IS, ordering by the same `number DESC` the incidents list uses —
// a deliberate simplification over the first design draft's "order by
// postmortemUpdatedAt DESC": consistency with the sibling list's pagination
// behavior matters more here than recency ordering, and it means zero new
// cursor code.
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { encodeCursor } from '../incidents/incident-cursor';

export interface PostmortemSummary {
  incidentId: string;
  number: number;
  title: string | null;
  postmortemStatus: string;
  postmortemUpdatedAt: string;
}

@Injectable()
export class PostmortemsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lists incidents with a drafted postmortem, org-wide. Guard stack lives on
   * the controller (`SessionAuthGuard` + `PoliciesGuard` +
   * `@RequirePermission('member', ...)`), matching `IncidentsController`'s —
   * deliberately the stronger, OpenFGA-backed pattern, not the weaker
   * plain-RBAC one `organizations.controller.ts`'s admin/invitation routes
   * use (research.md R5).
   */
  async listPostmortems(
    slug: string,
    opts: { limit: number; cursorNumber?: number },
  ): Promise<{ items: PostmortemSummary[]; nextCursor: string | null }> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);

    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentMetrics.findMany({
        where: {
          tenantId,
          postmortemStatus: { not: null },
          ...(opts.cursorNumber !== undefined ? { incident: { number: { lt: opts.cursorNumber } } } : {}),
        },
        select: {
          postmortemStatus: true,
          postmortemUpdatedAt: true,
          incident: { select: { id: true, number: true, title: true } },
        },
        orderBy: { incident: { number: 'desc' } },
        take: opts.limit + 1,
      }),
    );

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const nextCursor = hasMore ? encodeCursor(page[page.length - 1]!.incident.number) : null;

    return {
      items: page.map((row) => ({
        incidentId: row.incident.id,
        number: row.incident.number,
        title: row.incident.title,
        // Non-null by the `where` filter above; the cast documents that,
        // rather than repeating the "not null" fact through an unnecessary
        // runtime check.
        postmortemStatus: row.postmortemStatus as string,
        postmortemUpdatedAt: (row.postmortemUpdatedAt ?? new Date(0)).toISOString(),
      })),
      nextCursor,
    };
  }
}
