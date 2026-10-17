// impact-reports.ts — fold a member's "this process is affected" reports out of
// an incident's timeline (specs/20261017-business-process-impact, research.md R5;
// graded levels and impact windows: specs/20261017-business-impact-v2).
//
// Pure. A report is the one piece of evidence the deterministic brief can treat
// as established while the corroboration gate is off: a named member said so, and
// the event log says when. The latest event per (process, member) wins, so a
// member withdraws only their own report, and re-reporting after a withdrawal works.
//
// Two different ways a report stops counting, deliberately kept apart:
//   withdrawn  "I was wrong": the report is erased, and so is any impact window it opened.
//   restored   "it is working again": the report stays (the process WAS harmed) and,
//              once every standing report says restored, the impact window closes.

export const PROCESS_IMPACT_REPORTED = 'process.impact_reported';

/** How badly a member says the process is affected. `restored` ends their part of the impact. */
export type ImpactLevel = 'degraded' | 'partial' | 'full' | 'restored';
export const IMPACT_LEVELS: readonly ImpactLevel[] = ['degraded', 'partial', 'full', 'restored'];

export interface TimelineLike {
  type: string;
  payload?: Record<string, unknown> | null;
  /** When the event was appended (ISO 8601). Needed for impact windows only. */
  occurredAt?: string | Date | null;
}

export interface ImpactReport {
  processId: string;
  /** The reporter's stable id, never shown. */
  reportedBy: string;
  /** What the brief and widget show. */
  reportedByName: string;
  /** `null` for a report recorded before levels existed: affected, level not stated. */
  level: ImpactLevel | null;
}

/** When a process's impact started and, if every standing report says restored, when it ended. */
export interface ImpactWindow {
  startedAt: string;
  endedAt: string | null;
}

interface Folded {
  report: ImpactReport;
  withdrawn: boolean;
}

function readLevel(v: unknown): ImpactLevel | null {
  return typeof v === 'string' && (IMPACT_LEVELS as readonly string[]).includes(v) ? (v as ImpactLevel) : null;
}

function readAt(v: TimelineLike['occurredAt']): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  return typeof v === 'string' && v ? v : null;
}

function readReport(e: TimelineLike): Folded | null {
  if (e.type !== PROCESS_IMPACT_REPORTED) return null;
  const p = e.payload ?? {};
  const processId = typeof p.processId === 'string' ? p.processId : '';
  const reportedBy = typeof p.reportedBy === 'string' ? p.reportedBy : '';
  if (!processId || !reportedBy) return null;
  const name = typeof p.reportedByName === 'string' && p.reportedByName.trim() ? p.reportedByName.trim() : 'a member';
  return { report: { processId, reportedBy, reportedByName: name, level: readLevel(p.level) }, withdrawn: p.withdrawn === true };
}

const key = (r: ImpactReport): string => `${r.processId}\u0000${r.reportedBy}`;

export function projectImpactReports(events: readonly TimelineLike[]): ImpactReport[] {
  const latest = new Map<string, Folded>();
  for (const e of events) {
    const f = readReport(e);
    if (f) latest.set(key(f.report), f);
  }
  return [...latest.values()]
    .filter((x) => !x.withdrawn)
    .map((x) => x.report)
    .sort((a, b) => (a.processId < b.processId ? -1 : a.processId > b.processId ? 1 : a.reportedBy < b.reportedBy ? -1 : a.reportedBy > b.reportedBy ? 1 : 0));
}

/**
 * Per process: the impact window implied by the reports, in timeline order.
 *
 * The window opens at the first event after which some standing report is active
 * (any level but `restored`). It closes at the event after which none is active
 * but at least one standing report says `restored`. If the last report is
 * withdrawn instead, there was no impact to time and the window is dropped. A
 * process that becomes active again after closing reopens with its ORIGINAL start:
 * one incident, one impact, measured from when people first saw it.
 *
 * Events without a usable `occurredAt` still change who reports what, but never
 * open or close a window, so a malformed row cannot invent a time.
 */
export function projectImpactWindows(events: readonly TimelineLike[]): Map<string, ImpactWindow> {
  const standing = new Map<string, Map<string, ImpactReport>>(); // processId -> reporter -> report
  const windows = new Map<string, ImpactWindow>();
  for (const e of events) {
    const f = readReport(e);
    if (!f) continue;
    const { processId, reportedBy } = f.report;
    const byMember = standing.get(processId) ?? new Map<string, ImpactReport>();
    if (f.withdrawn) byMember.delete(reportedBy);
    else byMember.set(reportedBy, f.report);
    standing.set(processId, byMember);

    const at = readAt(e.occurredAt);
    // A member may say the impact began earlier than their report (specs/20261017-business-impact-v2). Only an
    // earlier, parseable time is taken; the server validated it against the incident when it was recorded.
    const claimed = !f.withdrawn && f.report.level !== 'restored' ? readAt((e.payload ?? {})['startedAt'] as string | undefined) : null;
    const startAt = at && claimed && Date.parse(claimed) < Date.parse(at) ? claimed : at;
    const reports = [...byMember.values()];
    const active = reports.some((r) => r.level !== 'restored');
    const current = windows.get(processId);
    if (active) {
      if (!current && startAt) windows.set(processId, { startedAt: startAt, endedAt: null });
      else if (current) {
        const earlier = startAt && Date.parse(startAt) < Date.parse(current.startedAt) ? startAt : current.startedAt;
        if (current.endedAt || earlier !== current.startedAt) windows.set(processId, { startedAt: earlier, endedAt: null });
      }
    } else if (reports.length === 0) {
      windows.delete(processId);
    } else if (current && !current.endedAt && at) {
      windows.set(processId, { startedAt: current.startedAt, endedAt: at });
    }
  }
  return windows;
}

const SEVERITY: Record<ImpactLevel, number> = { restored: 0, degraded: 1, partial: 2, full: 3 };

/**
 * The process's level from its standing reports: the worst active level wins.
 * `restored` only when every standing report says so; `null` when it is affected
 * but nobody stated a level (reports from before levels existed).
 */
export function rollUpLevel(levels: readonly (ImpactLevel | null)[]): ImpactLevel | null {
  if (levels.length === 0) return null;
  const active = levels.filter((l) => l !== 'restored');
  if (active.length === 0) return 'restored';
  const stated = active.filter((l): l is Exclude<ImpactLevel, 'restored'> => l !== null);
  if (stated.length === 0) return null;
  return stated.reduce((worst, l) => (SEVERITY[l] > SEVERITY[worst] ? l : worst));
}

/**
 * Per process: the worst level any standing report held at any point in the incident (specs/20261017-business-impact-v2
 * slice 3), for the post-incident record, where "how bad did it get" matters more than "how is it now". A withdrawn
 * report never counts (it was a mistake); `restored` never counts as a peak. Processes reported only without a level
 * are absent.
 */
export function projectPeakLevels(events: readonly TimelineLike[]): Map<string, Exclude<ImpactLevel, 'restored'>> {
  // Replay with withdrawal: a report counts toward the peak only if its author never withdrew it afterwards.
  const history = new Map<string, { levels: ImpactLevel[]; withdrawn: boolean }>(); // processId\0member
  for (const e of events) {
    const f = readReport(e);
    if (!f) continue;
    const k = key(f.report);
    const h = history.get(k) ?? { levels: [], withdrawn: false };
    if (f.withdrawn) h.withdrawn = true;
    else {
      h.withdrawn = false;
      if (f.report.level) h.levels.push(f.report.level);
    }
    history.set(k, h);
  }
  const peak = new Map<string, Exclude<ImpactLevel, 'restored'>>();
  for (const [k, h] of history) {
    if (h.withdrawn) continue;
    const processId = k.slice(0, k.indexOf('\u0000'));
    for (const l of h.levels) {
      if (l === 'restored') continue;
      const cur = peak.get(processId);
      if (!cur || SEVERITY[l] > SEVERITY[cur]) peak.set(processId, l);
    }
  }
  return peak;
}
