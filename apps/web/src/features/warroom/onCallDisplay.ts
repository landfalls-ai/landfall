// onCallDisplay.ts (story #212/#213, epic #193 P0-3) — pure display/countdown
// helpers for the on-call schedule panel. No fetch, no React: jsdom-free
// testable, matching `onCallJoinDisplay.ts`'s own stated reason for existing.
// Feature 024's rule applies here too: every responder is shown by display name
// + initials, never a raw PagerDuty id — `initials()` from `../../lib/format` is
// the SAME helper the rest of this app already uses (`useCurrentUser.ts`), not a
// new backend-lib dependency.
import { initials } from '../../lib/format';
import type { OnCallHandoffWarning, OnCallScheduleResolution, OnCallScheduleShift } from '../../api/oncall';

export interface OnCallResponderDisplay {
  displayName: string;
  initials: string;
}

export function responderDisplay(displayName: string): OnCallResponderDisplay {
  return { displayName, initials: initials(displayName) };
}

export interface OnCallShiftDisplay {
  responders: OnCallResponderDisplay[];
  startsAt: string;
  endsAt: string;
}

function shiftDisplay(shift: OnCallScheduleShift): OnCallShiftDisplay {
  return {
    responders: shift.responders.map((r) => responderDisplay(r.displayName)),
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
  };
}

/** What the panel needs to render, or `null` when there is nothing to show — the
 * caller (`OnCallPanel`) treats `null` as "render nothing" (US1 AC3). */
export interface OnCallPanelDisplay {
  outcome: OnCallScheduleResolution['outcome'];
  current: OnCallShiftDisplay | null;
  next: OnCallShiftDisplay | null;
}

export function panelDisplay(resolution: OnCallScheduleResolution): OnCallPanelDisplay | null {
  if (resolution.outcome === 'lookup-failed') {
    return { outcome: resolution.outcome, current: null, next: null };
  }
  return {
    outcome: resolution.outcome,
    current: resolution.current ? shiftDisplay(resolution.current) : null,
    next: resolution.next ? shiftDisplay(resolution.next) : null,
  };
}

export interface HandoffWarningDisplay {
  outgoing: OnCallResponderDisplay;
  incoming: OnCallResponderDisplay;
  /** Live-ticking minute count to a FIXED `handoffAt` instant — the server already
   * decided a warning applies; this only formats a countdown to an already-given
   * timestamp (never re-derives eligibility). */
  minutesUntil: number;
}

/** Recompute only the displayed minute count from the fixed `handoffAt` the
 * server returned — `nowMs` is passed in so this stays a pure, clockless,
 * exhaustively-testable function (the caller reads the wall clock). */
export function handoffWarningDisplay(warning: OnCallHandoffWarning, nowMs: number): HandoffWarningDisplay {
  const handoffAtMs = Date.parse(warning.handoffAt);
  const minutesUntil = Number.isFinite(handoffAtMs) ? Math.max(0, Math.round((handoffAtMs - nowMs) / 60_000)) : warning.minutesUntil;
  return {
    outgoing: responderDisplay(warning.outgoing.displayName),
    incoming: responderDisplay(warning.incoming.displayName),
    minutesUntil,
  };
}
