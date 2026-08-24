// incident-open.util.ts — feature 20260823-105523.
//
// A cheap, per-request read of the incident's own PROJECTED status column
// (`Incident.status` — "not authoritative", per its own schema comment, since
// current state is a projection of the event-sourced timeline). Accepting
// that small staleness window here, rather than folding the authoritative
// timeline on every proxied call, is a deliberate cost/latency trade —
// documented, not accidental. `SignalsController.invoke` is what makes this
// the PRIMARY enforcement for incident-lifecycle revocation (SC-003's 60s
// bound holds even if `IncidentResolveRevocationListener` — the
// defense-in-depth NATS sweep — is delayed or down).
//
// Reuses the SAME resolved-status vocabulary `OrgMemoryExtractionService`'s
// NATS listener already keys off, imported rather than redeclared, so the
// per-request check and the sweep can never drift out of sync with each
// other.
import { PrismaService, withTenant } from '@landfall/persistence';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';

const RESOLVED_STATUSES = new Set(DEFAULT_RESOLVED_STATUSES);

/**
 * Whether an incident is still open (i.e. NOT in a resolved-family status).
 * An unknown incident id is treated as not-open (fail closed) — never as
 * "open" by default.
 */
export async function isIncidentOpen(
  prisma: PrismaService,
  tenantId: string,
  incidentId: string,
): Promise<boolean> {
  const incident = await withTenant(prisma, tenantId, (tx) =>
    tx.incident.findUnique({
      where: { id: incidentId },
      select: { status: true },
    }),
  );
  if (!incident) return false;
  const status = (incident.status ?? '').toLowerCase();
  return !RESOLVED_STATUSES.has(status);
}
