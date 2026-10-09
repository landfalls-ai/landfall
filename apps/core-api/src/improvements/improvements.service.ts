// improvements.service.ts: tracked recommendations from learning reviews
// (specs/20261002-second-brain-learning-cycle, FR-022/FR-023, `improvements`,
// migration 0070).
//
// Landfall TRACKS an improvement: what to do, how to tell it is done, who owns
// it, where it lives in the team's own tracker. It never carries one out
// (Constitution V, suggest only). There is no "apply" here and there must
// never be one.
import { Injectable } from '@nestjs/common';
import { orgByTenantId, Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { Improvement, ImprovementKind, ImprovementStatus, ImprovementStatusFilter, PatchImprovement, Priority } from '@landfall/contracts';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';

export interface RecommendationInput {
  kind: ImprovementKind;
  title: string;
  endState: string;
  priority: Priority;
  /** The lesson it follows from, when there is one. */
  sourceEntryId: string | null;
}

/** One row per incident and recommendation. The key is the title with case,
 * spacing and punctuation folded away, so a second pass that words the title
 * with a different comma still lands on the first pass's row. */
export function improvementDedupeKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 200);
}

type Row = {
  id: string;
  title: string;
  kind: string;
  endState: string;
  priority: string;
  status: string;
  ownerName: string | null;
  linkUrl: string | null;
  sourceIncidentId: string;
  sourceEntryId: string | null;
  createdAt: Date;
  statusChangedAt: Date | null;
  statusChangedBy: string | null;
};

@Injectable()
export class ImprovementsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Write each recommendation of one incident's review once. An existing row
   * is returned UNTOUCHED: a later pass (a reopen and a second close) must
   * never reopen what a person marked done, or take away its owner.
   * Returns one id per input, in order (null for an input with no usable title).
   */
  async upsertFromReview(tenantId: string, sourceIncidentId: string, items: readonly RecommendationInput[]): Promise<Array<string | null>> {
    const ids: Array<string | null> = [];
    for (const item of items) {
      const dedupeKey = improvementDedupeKey(item.title);
      if (!dedupeKey) {
        ids.push(null);
        continue;
      }
      const row = await withTenant(this.prisma, tenantId, (tx) =>
        tx.improvement.upsert({
          where: { tenantId_sourceIncidentId_dedupeKey: { tenantId, sourceIncidentId, dedupeKey } },
          create: {
            tenantId,
            sourceIncidentId,
            dedupeKey,
            sourceEntryId: item.sourceEntryId,
            title: item.title,
            kind: item.kind,
            endState: item.endState,
            priority: item.priority,
          },
          update: {},
          select: { id: true },
        }),
      );
      ids.push(row.id);
    }
    return ids;
  }

  async list(tenantId: string, status: ImprovementStatusFilter): Promise<Improvement[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.improvement.findMany({
        where: { tenantId, ...(status === 'all' ? {} : { status }) },
        // What matters most first, then the newest.
        orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
      }),
    );
    return this.present(tenantId, rows);
  }

  /** Null when the improvement does not exist in this tenant. `actorName` is
   * the member's display name, already resolved by the caller. */
  async patch(tenantId: string, id: string, patch: PatchImprovement, actorName: string): Promise<Improvement | null> {
    const current = await withTenant(this.prisma, tenantId, (tx) => tx.improvement.findFirst({ where: { id, tenantId } }));
    if (!current) return null;
    const data: Prisma.ImprovementUpdateInput = {};
    if (patch.status !== undefined && patch.status !== current.status) {
      data.status = patch.status;
      data.statusChangedAt = new Date();
      data.statusChangedBy = actorName;
    }
    if (patch.ownerName !== undefined) data.ownerName = patch.ownerName;
    if (patch.priority !== undefined) data.priority = patch.priority;
    if (patch.linkUrl !== undefined) data.linkUrl = patch.linkUrl;
    const row = Object.keys(data).length
      ? await withTenant(this.prisma, tenantId, (tx) => tx.improvement.update({ where: { id }, data }))
      : current;
    return (await this.present(tenantId, [row]))[0];
  }

  /** Rows to the wire shape: the source incident's display id and the source
   * lesson's title beside the ids, so the list can link both without a
   * second request per row. */
  private async present(tenantId: string, rows: readonly Row[]): Promise<Improvement[]> {
    if (rows.length === 0) return [];
    const incidentIds = [...new Set(rows.map((r) => r.sourceIncidentId))];
    const entryIds = [...new Set(rows.map((r) => r.sourceEntryId).filter((id): id is string => !!id))];
    const [org, incidents, entries] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { name: true }),
      withTenant(this.prisma, tenantId, (tx) => tx.incident.findMany({ where: { tenantId, id: { in: incidentIds } }, select: { id: true, number: true } })),
      entryIds.length
        ? withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.findMany({ where: { tenantId, id: { in: entryIds } }, select: { id: true, title: true } }))
        : Promise.resolve([] as Array<{ id: string; title: string }>),
    ]);
    const orgName = org?.name ?? '';
    const numberOf = new Map(incidents.map((i) => [i.id, i.number]));
    const titleOf = new Map(entries.map((e) => [e.id, e.title]));
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      kind: r.kind as ImprovementKind,
      endState: r.endState,
      priority: r.priority as Priority,
      status: r.status as ImprovementStatus,
      ownerName: r.ownerName,
      linkUrl: r.linkUrl,
      sourceIncidentId: r.sourceIncidentId,
      sourceIncidentDisplayId: numberOf.has(r.sourceIncidentId) ? formatIncidentDisplayId(orgName, numberOf.get(r.sourceIncidentId)!) : null,
      sourceEntryId: r.sourceEntryId,
      sourceEntryTitle: r.sourceEntryId ? (titleOf.get(r.sourceEntryId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      statusChangedAt: r.statusChangedAt ? r.statusChangedAt.toISOString() : null,
      statusChangedBy: r.statusChangedBy,
    }));
  }
}
