// metrics.ts — pure MTTR/MTTA + incident aggregate computation (feature 019b).
//
// The event-sourced timeline is the source of truth (constitution IV); these are
// read-only folds over it — no new store, no mutation. Status VALUES are read as-is
// from the timeline and never normalized (owner directive): we classify only
// "is this status resolved-like?" via an overridable set, and otherwise pass the
// raw string through in the by-status/by-severity breakdowns.
import {
  DEFAULT_RESOLVED_STATUSES,
  type IncidentMetrics,
  type IncidentTimeline,
  type MetricEvent,
  type OrgMetrics,
  type StatusClassification,
} from './types';

function str(payload: Record<string, unknown> | undefined, key: string): string | null {
  const v = payload?.[key];
  return typeof v === 'string' ? v : null;
}

/** ms between two ISO timestamps, or null if either is missing/invalid. */
function durationMs(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  const d = b - a;
  return d >= 0 ? d : null; // ignore out-of-order/negative durations
}

/**
 * Derive one incident's lifecycle timing from its ordered events.
 * - openedAt: first `incident.opened` (falls back to the earliest event).
 * - acknowledgedAt: first `status.changed` moving the status OFF "open" that is not
 *   itself a resolved status (i.e. genuine engagement before resolution).
 * - resolvedAt: first `status.changed` into a resolved-like status.
 * Events must be pre-ordered ascending; we do not re-sort (caller owns seq order).
 */
export function computeIncidentMetrics(
  timeline: IncidentTimeline,
  classification: StatusClassification = { resolvedStatuses: DEFAULT_RESOLVED_STATUSES },
): IncidentMetrics {
  const resolved = new Set(classification.resolvedStatuses.map((s) => s.toLowerCase()));
  const isResolved = (s: string | null) => !!s && resolved.has(s.toLowerCase());

  const events = timeline.events;
  let openedAt: string | null = null;
  let acknowledgedAt: string | null = null;
  let resolvedAt: string | null = null;
  let status: string | null = null;
  let severity: string | null = null;

  for (const ev of events) {
    if (ev.type === 'incident.opened') {
      if (openedAt === null) openedAt = ev.occurredAt;
      status = str(ev.payload, 'status') ?? 'open';
      severity = str(ev.payload, 'severity') ?? severity;
    } else if (ev.type === 'status.changed') {
      const next = str(ev.payload, 'status');
      if (next !== null) {
        status = next;
        if (isResolved(next)) {
          if (resolvedAt === null) resolvedAt = ev.occurredAt;
        } else if (next.toLowerCase() !== 'open' && acknowledgedAt === null) {
          acknowledgedAt = ev.occurredAt;
        }
      }
    } else if (ev.type === 'severity.changed') {
      severity = str(ev.payload, 'severity') ?? severity;
    }
  }

  // Fallback: if no explicit incident.opened, use the earliest event time.
  if (openedAt === null && events.length > 0) openedAt = earliest(events);

  return {
    incidentId: timeline.incidentId,
    openedAt,
    acknowledgedAt,
    resolvedAt,
    timeToAcknowledgeMs: durationMs(openedAt, acknowledgedAt),
    timeToResolveMs: durationMs(openedAt, resolvedAt),
    status,
    severity,
    // 20260904-090804 (FR-013): an archived room is over even though `archived`
    // is not a resolution (it never enters TTR). The war-room side already
    // treats it as ended (`libs/warroom-ui/src/lib/incidentEnd.ts`).
    open: resolvedAt === null && (status ?? '').toLowerCase() !== 'archived',
  };
}

function earliest(events: MetricEvent[]): string | null {
  let min: string | null = null;
  let minT = Number.POSITIVE_INFINITY;
  for (const e of events) {
    const t = Date.parse(e.occurredAt);
    if (!Number.isNaN(t) && t < minT) {
      minT = t;
      min = e.occurredAt;
    }
  }
  return min;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * Aggregate a set of already-derived per-incident metrics into the org-level
 * MTTR/MTTA + count rollup. Pure aggregation only — no timeline folding — so it
 * is equally valid whether `metrics` came from folding timelines just now
 * (fold-on-read) or from a derived per-incident projection row (feature 047,
 * GitHub issue #122). Extracted out of {@link computeOrgMetrics} so the
 * projection path and the fold path share exactly one implementation of the
 * arithmetic and cannot disagree (FR-005).
 */
export function rollupOrgMetrics(metrics: IncidentMetrics[]): OrgMetrics {
  const ttas = metrics.map((p) => p.timeToAcknowledgeMs).filter((n): n is number => n !== null);
  const ttrs = metrics.map((p) => p.timeToResolveMs).filter((n): n is number => n !== null);

  const bySeverity: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const p of metrics) {
    if (p.severity) bySeverity[p.severity] = (bySeverity[p.severity] ?? 0) + 1;
    if (p.status) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
  }

  return {
    totalIncidents: metrics.length,
    openIncidents: metrics.filter((p) => p.open).length,
    resolvedIncidents: metrics.filter((p) => !p.open).length,
    mttaMs: mean(ttas),
    mttrMs: mean(ttrs),
    bySeverity,
    byStatus,
  };
}

/** Roll a set of incident timelines up into org-level MTTR/MTTA + counts. */
export function computeOrgMetrics(
  timelines: IncidentTimeline[],
  classification: StatusClassification = { resolvedStatuses: DEFAULT_RESOLVED_STATUSES },
): OrgMetrics {
  return rollupOrgMetrics(timelines.map((t) => computeIncidentMetrics(t, classification)));
}
