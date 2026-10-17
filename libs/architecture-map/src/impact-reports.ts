// impact-reports.ts — fold a member's "this process is affected" reports out of
// an incident's timeline (specs/20261017-business-process-impact, research.md R5).
//
// Pure. A report is the one piece of evidence the deterministic brief can treat
// as established while the corroboration gate is off: a named member said so, and
// the event log says when. The latest event per (process, member) wins, so a
// member withdraws only their own report, and re-reporting after a withdrawal works.

export const PROCESS_IMPACT_REPORTED = 'process.impact_reported';

export interface TimelineLike {
  type: string;
  payload?: Record<string, unknown> | null;
}

export interface ImpactReport {
  processId: string;
  /** The reporter's stable id, never shown. */
  reportedBy: string;
  /** What the brief and widget show. */
  reportedByName: string;
}

export function projectImpactReports(events: readonly TimelineLike[]): ImpactReport[] {
  const latest = new Map<string, { report: ImpactReport; withdrawn: boolean }>();
  for (const e of events) {
    if (e.type !== PROCESS_IMPACT_REPORTED) continue;
    const p = e.payload ?? {};
    const processId = typeof p.processId === 'string' ? p.processId : '';
    const reportedBy = typeof p.reportedBy === 'string' ? p.reportedBy : '';
    if (!processId || !reportedBy) continue;
    const name = typeof p.reportedByName === 'string' && p.reportedByName.trim() ? p.reportedByName.trim() : 'a member';
    latest.set(`${processId}\u0000${reportedBy}`, { report: { processId, reportedBy, reportedByName: name }, withdrawn: p.withdrawn === true });
  }
  return [...latest.values()]
    .filter((x) => !x.withdrawn)
    .map((x) => x.report)
    .sort((a, b) => (a.processId < b.processId ? -1 : a.processId > b.processId ? 1 : a.reportedBy < b.reportedBy ? -1 : a.reportedBy > b.reportedBy ? 1 : 0));
}
