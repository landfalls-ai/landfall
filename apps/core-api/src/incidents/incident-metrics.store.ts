// incident-metrics.store.ts — feature 047 (GitHub issue #122): row ↔ library
// mapping and the two write modes for the derived `incident_metrics`
// projection. Prisma-facing only; the fold itself (computeIncidentMetrics /
// isExcludedFromMetrics) stays in the pure @landfall/org-metrics library and
// is orchestrated from IncidentsService, which owns loading timelines.
import type {
  DbClient,
  IncidentMetrics as IncidentMetricsRow,
  Prisma,
} from '@landfall/persistence';
import type { IncidentMetrics } from '@landfall/org-metrics';

/** One incident's fully-derived fold, ready to be written to `incident_metrics`. */
export interface RollupInput {
  incidentId: string;
  tenantId: string;
  metrics: IncidentMetrics;
  excludedFromMetrics: boolean;
  /** Highest timeline `seq` folded into this rollup; -1 for an empty timeline. */
  lastSeq: bigint;
  /**
   * specs/20260911-153730-org-signin-dashboard (data-model.md §3). Folded
   * directly in `IncidentsService.computeRollup` from a `scribe.postmortem.
   * drafted` event — deliberately NOT inside `computeIncidentMetrics`
   * (`@landfall/org-metrics`), which has no reason to know about postmortems
   * and stays a pure incident-lifecycle-timing fold. `null` means no
   * postmortem has been drafted; the only non-null value today is `"draft"`.
   */
  postmortemStatus: string | null;
  postmortemUpdatedAt: Date | null;
}

type RowData = Omit<Prisma.IncidentMetricsUncheckedCreateInput, 'incidentId' | 'tenantId'>;

/** Maps a fold result to the column values Prisma writes (mechanical, total). */
function toRowData(input: RollupInput): RowData {
  const m = input.metrics;
  return {
    lastSeq: input.lastSeq,
    openedAt: m.openedAt === null ? null : new Date(m.openedAt),
    acknowledgedAt: m.acknowledgedAt === null ? null : new Date(m.acknowledgedAt),
    resolvedAt: m.resolvedAt === null ? null : new Date(m.resolvedAt),
    ttaMs: m.timeToAcknowledgeMs === null ? null : BigInt(m.timeToAcknowledgeMs),
    ttrMs: m.timeToResolveMs === null ? null : BigInt(m.timeToResolveMs),
    status: m.status,
    severity: m.severity,
    open: m.open,
    excludedFromMetrics: input.excludedFromMetrics,
    postmortemStatus: input.postmortemStatus,
    postmortemUpdatedAt: input.postmortemUpdatedAt,
  };
}

/**
 * Maps a persisted row back to the library's `IncidentMetrics` type. Must be
 * the exact inverse of the fold that produced the row's fields (FR-005) — the
 * round-trip is what lets the projection-derived org metrics equal the
 * fold-derived ones.
 */
export function toLibraryMetrics(row: IncidentMetricsRow): IncidentMetrics {
  return {
    incidentId: row.incidentId,
    openedAt: row.openedAt === null ? null : row.openedAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt === null ? null : row.acknowledgedAt.toISOString(),
    resolvedAt: row.resolvedAt === null ? null : row.resolvedAt.toISOString(),
    timeToAcknowledgeMs: row.ttaMs === null ? null : Number(row.ttaMs),
    timeToResolveMs: row.ttrMs === null ? null : Number(row.ttrMs),
    status: row.status,
    severity: row.severity,
    open: row.open,
  };
}

/**
 * Writes one incident's rollup, guarded so a refresh computed from an
 * earlier timeline prefix can never overwrite one computed from a later
 * prefix (FR-008). Call inside the SAME transaction as the timeline append
 * this rollup reflects (FR-002).
 *
 * `UPDATE … WHERE last_seq <= :newLastSeq` first; if no row qualified (either
 * none exists yet, or a concurrent writer already committed a fold of a
 * LONGER prefix), fall back to an insert that silently no-ops on conflict —
 * a conflict there means the concurrent writer's longer-prefix fold already
 * won, and doing nothing is correct.
 */
export async function writeRollup(tx: DbClient, input: RollupInput): Promise<void> {
  const data = toRowData(input);
  const updated = await tx.incidentMetrics.updateMany({
    where: { incidentId: input.incidentId, lastSeq: { lte: input.lastSeq } },
    data,
  });
  if (updated.count === 0) {
    await tx.incidentMetrics.createMany({
      data: [{ incidentId: input.incidentId, tenantId: input.tenantId, ...data }],
      skipDuplicates: true,
    });
  }
}

/**
 * Unconditionally (re)writes one incident's rollup — used only by
 * {@link rebuildIncidentMetrics}-style repair paths, where the caller is
 * authoritative by definition and the monotonic guard of {@link writeRollup}
 * would be the wrong tool (data-model.md §3.4).
 */
export async function rebuildRollupRow(tx: DbClient, input: RollupInput): Promise<void> {
  const data = toRowData(input);
  await tx.incidentMetrics.upsert({
    where: { incidentId: input.incidentId },
    create: { incidentId: input.incidentId, tenantId: input.tenantId, ...data },
    update: data,
  });
}
