// display-ids.ts — feature 054. Every org-memory read surface that reaches a
// human or an external caller (chat replies, the MCP tool, the Edge Bridge
// history endpoint) must name a source incident the same way the rest of the
// platform does: `{organization} {number}` (feature 031), never the raw
// database id (PR #464 review finding — `MemoryEntry.sourceIncidentIds` is
// stored as raw ids internally, which is correct for the DB, but leaked
// verbatim into chat text and API responses before this fix).
import { PrismaService, withTenant } from '@landfall/persistence';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';

/** Map a set of raw incident ids (from one tenant) to their display ids,
 * preserving order and tolerating an id that no longer resolves (returns the
 * raw id as a last resort rather than dropping it — a missing/deleted
 * incident is a real edge case, not a reason to silently shrink the list). */
export async function toIncidentDisplayIds(
  prisma: PrismaService,
  tenantId: string,
  orgName: string,
  incidentIds: readonly string[],
): Promise<string[]> {
  if (incidentIds.length === 0) return [];
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.incident.findMany({ where: { tenantId, id: { in: [...incidentIds] } }, select: { id: true, number: true } }),
  );
  const byId = new Map(rows.map((r) => [r.id, r.number]));
  return incidentIds.map((id) => (byId.has(id) ? formatIncidentDisplayId(orgName, byId.get(id)!) : id));
}
