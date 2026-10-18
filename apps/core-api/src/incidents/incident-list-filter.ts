// incident-list-filter — specs/20261018-ui-overhaul (research R8): the `where`
// for `GET /o/:slug/incidents`, with the optional Open / Closed / All view and
// search. The list pages by cursor (`number < cursor`, newest first), so a
// filter applied in the browser would show a partial answer; it narrows the
// query here instead. Pure, so the rules are unit-tested without a database.
import type { Prisma } from '@landfall/persistence';
import { ENDED_INCIDENT_STATUSES } from '@landfall/contracts';

export type IncidentListStatusFilter = 'open' | 'closed' | 'all';

export interface IncidentListFilterOptions {
  cursorNumber?: number;
  status?: IncidentListStatusFilter;
  q?: string;
}

/** `status` equals one of the ended statuses, ignoring case (it is free text from `status.changed`). */
const endedConditions = (): Prisma.IncidentWhereInput[] =>
  ENDED_INCIDENT_STATUSES.map((s) => ({ status: { equals: s, mode: 'insensitive' } }));

export function incidentListWhere(tenantId: string, opts: IncidentListFilterOptions): Prisma.IncidentWhereInput {
  const and: Prisma.IncidentWhereInput[] = [];
  if (opts.status === 'closed') {
    and.push({ OR: endedConditions() });
  } else if (opts.status === 'open') {
    // `NOT [a, b]` is "neither a nor b"; a null status makes each comparison
    // null rather than false, so the open view names null explicitly.
    and.push({ OR: [{ status: null }, { NOT: endedConditions() }] });
  }
  const q = opts.q?.trim();
  if (q) {
    const byTitle: Prisma.IncidentWhereInput = { title: { contains: q, mode: 'insensitive' } };
    and.push(/^\d+$/.test(q) ? { OR: [byTitle, { number: Number(q) }] } : byTitle);
  }
  return {
    // The explicit tenantId predicate is the isolation boundary on dev, where
    // DATABASE_URL is exempt from RLS (see listIncidents); it stays top-level.
    tenantId,
    ...(opts.cursorNumber !== undefined ? { number: { lt: opts.cursorNumber } } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}
