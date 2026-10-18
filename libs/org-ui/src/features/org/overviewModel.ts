// overviewModel: the pure part of the Overview home panels. What counts as an
// open incident, which improvements lead, and how the second brain's thoughts
// roll up into a few numbers and a short "what we learned" list. No React and
// no I/O, so the rules are tested without a render.
import { isEndedIncidentStatus } from '@landfall/contracts';
import type { Improvement, Incident, Maturity, OverviewMemoryEntry, Priority } from '../../api';

/** Open = not ended. specs/20261018-ui-overhaul (research R8): the one shared
 * list (`ENDED_INCIDENT_STATUSES`: resolved, closed, mitigated, recovered,
 * done, archived) that the incident list's Closed view and the room clock also
 * use. This was a substring regex, so "unresolved" read as settled and "done"
 * as open; archived stays finished, as it was (production 2026-10-17: 13 of 32
 * incidents archived, and listing them under "Happening now" contradicted the
 * open count). */
export function isOpenIncident(incident: Pick<Incident, 'status'>): boolean {
  return !isEndedIncidentStatus(incident.status);
}

/** A room that really happened. The guided demo and a Demo sandbox run (`synthetic`) never did, so the
 * org metrics leave them out (`isSyntheticIncident`, libs/org-metrics) and the Open figure does not count
 * them. Home's panels follow the same rule, or "Happening now" would list a room beside an Open count of 0
 * (live Edge run, 2026-10-18). The demo in progress has its own strip on Home, and the Incidents tab still
 * lists it with its Demo pill. A self-monitoring incident is NOT filtered here: it is excluded from the
 * metrics only, and stays in the list because it really happened. */
function happened(incident: Pick<Incident, 'synthetic'>): boolean {
  return incident.synthetic !== true;
}

/** "SEV-1", "sev2" and "P3" all carry their rank as a digit; anything else sorts last. */
function severityRank(severity: string | null): number {
  const digit = severity?.match(/\d/)?.[0];
  return digit ? Number(digit) : 9;
}

/** Open incidents first by severity, then newest. */
export function openIncidents(items: readonly Incident[], limit: number): Incident[] {
  return items
    .filter((i) => happened(i) && isOpenIncident(i))
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

/** The newest settled incidents, newest first. A demo does not date "the latest incident". */
export function recentlySettled(items: readonly Incident[], limit: number): Incident[] {
  return items
    .filter((i) => happened(i) && !isOpenIncident(i))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

const PRIORITY_RANK: Record<Priority, number> = { p1: 0, p2: 1, p3: 2 };

/** Open improvements, most urgent first; within a priority, oldest first (the longest-waiting). */
export function leadingImprovements(items: readonly Improvement[], limit: number): Improvement[] {
  return items
    .filter((i) => i.status === 'open')
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit);
}

export interface BrainSummary {
  /** Thoughts still offered to investigations (not retired, not deleted). */
  total: number;
  byMaturity: Record<Maturity, number>;
  /** Learned from incidents, as opposed to typed in by a person. */
  fromIncidents: number;
  /** The strongest few: most supporting incidents first, then most recently confirmed. */
  top: OverviewMemoryEntry[];
}

export function summarizeBrain(entries: readonly OverviewMemoryEntry[], topLimit: number): BrainSummary {
  const live = entries.filter((e) => e.status !== 'deleted' && e.maturity !== 'retired');
  const byMaturity: Record<Maturity, number> = { seedling: 0, growing: 0, established: 0, retired: 0 };
  for (const e of live) byMaturity[e.maturity ?? 'seedling'] += 1;
  const top = [...live]
    .sort(
      (a, b) =>
        (b.corroborations ?? 0) - (a.corroborations ?? 0) ||
        (b.lastConfirmedAt ?? b.updatedAt).localeCompare(a.lastConfirmedAt ?? a.updatedAt),
    )
    .slice(0, topLimit);
  return { total: live.length, byMaturity, fromIncidents: live.filter((e) => e.kind === 'lesson').length, top };
}

/** "3 days ago" style age for a settled incident; empty when the date is not one. */
export function ageLabel(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.max(0, Math.round((now - t) / 60_000));
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
