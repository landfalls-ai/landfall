// window-schedule.ts — specs/20260910-222116-maintenance-suppression-windows (epic #201, story
// #230). Pure, time-injectable evaluator: no I/O, no NestJS, no Prisma types. research.md R1
// (buy-vs-build): a bespoke evaluator over a small `cron`/`rrule` dependency, since this feature
// needs "is `now` inside this RANGE", not "when does this fire next" — see research.md for the
// full rationale.

/** The shape `isWindowActiveAt`/`matchesScope` need — a subset of the Prisma row, so this file
 * has no dependency on `@landfall/persistence`'s generated types. */
export interface MaintenanceWindowScheduleRow {
  enabled: boolean;
  recurrenceKind: string;
  oneOffStartAt: Date | null;
  oneOffEndAt: Date | null;
  recurringDaysOfWeekUtc: number[];
  recurringStartMinuteUtc: number | null;
  recurringDurationMinutes: number | null;
}

export interface MaintenanceWindowScopeRow {
  scopeSource: string | null;
  scopeServiceId: string | null;
}

/** Start of the UTC calendar day containing `at`. */
function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/**
 * Whether `window` is active at instant `at`. A `recurring` window is checked against both
 * TODAY's occurrence and YESTERDAY's — a window can cross UTC midnight (e.g. start 23:30 UTC +
 * 120min duration is still active at 00:45 UTC the next day, which is "yesterday" relative to
 * that occurrence's own start day).
 */
export function isWindowActiveAt(window: MaintenanceWindowScheduleRow, at: Date): boolean {
  if (!window.enabled) return false;

  if (window.recurrenceKind === 'one_off') {
    if (!window.oneOffStartAt || !window.oneOffEndAt) return false;
    return at >= window.oneOffStartAt && at < window.oneOffEndAt;
  }

  if (
    window.recurringDaysOfWeekUtc.length === 0 ||
    window.recurringStartMinuteUtc === null ||
    window.recurringDurationMinutes === null
  ) {
    return false;
  }

  return [0, -1].some((dayOffset) => {
    const occurrenceDay = new Date(at);
    occurrenceDay.setUTCDate(occurrenceDay.getUTCDate() + dayOffset);
    if (!window.recurringDaysOfWeekUtc.includes(occurrenceDay.getUTCDay())) return false;
    const start = startOfUtcDay(occurrenceDay).getTime() + window.recurringStartMinuteUtc! * 60_000;
    const end = start + window.recurringDurationMinutes! * 60_000;
    return at.getTime() >= start && at.getTime() < end;
  });
}

/**
 * AND semantics (spec.md Clarifications): both set fields must match; an unset field is not
 * checked, never treated as "matches everything." A window with neither field set is rejected at
 * creation (FR-003) — this function does not itself enforce that; the service does.
 */
export function matchesScope(
  window: MaintenanceWindowScopeRow,
  candidate: { source: string; entityId: string },
): boolean {
  if (window.scopeSource !== null && window.scopeSource !== candidate.source) return false;
  if (window.scopeServiceId !== null && window.scopeServiceId !== candidate.entityId) return false;
  return true;
}
