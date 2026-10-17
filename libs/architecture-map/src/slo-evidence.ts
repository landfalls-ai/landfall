// slo-evidence.ts — an SLO burning fast as evidence that a business process is
// affected (specs/20261017-business-impact-v2, slice 2; research-competitors.md M6).
//
// Pure. Burn rates are ephemeral (the SLO evaluator keeps only the latest result,
// in a cache), so they are never read when a brief is built. Instead, the moment
// a bound SLO first crosses a fast-burn threshold during an open incident, the
// server appends one `process.slo_burn_observed` event to that incident. From
// then on it is an ordinary, attributable fact in the timeline, and the brief
// stays a pure projection of the timeline.
//
// Thresholds are the Google SRE workbook multiwindow pair the SLO engine already
// evaluates (libs/slo windows.ts): 14.4x on the fast (1 h) window spends 2% of a
// 30-day budget in an hour; 6x on the slow (6 h) window spends 5% in six hours.

export const PROCESS_SLO_BURN_OBSERVED = 'process.slo_burn_observed';

export const SLO_BURN_THRESHOLDS: Readonly<Record<'fast' | 'slow', number>> = { fast: 14.4, slow: 6 };

export interface SloBurnCrossing {
  window: 'fast' | 'slow';
  burnMultiple: number;
}

/**
 * Whether a burn-rate result crosses a fast-burn threshold. The fast window is
 * checked first because it is the sharper signal. Indeterminate windows never cross.
 */
export function sloBurnCrossing(windows: readonly { label: string; burnMultiple: number | null }[]): SloBurnCrossing | null {
  for (const label of ['fast', 'slow'] as const) {
    const w = windows.find((x) => x.label === label);
    if (w && typeof w.burnMultiple === 'number' && Number.isFinite(w.burnMultiple) && w.burnMultiple >= SLO_BURN_THRESHOLDS[label]) {
      return { window: label, burnMultiple: Math.round(w.burnMultiple * 10) / 10 };
    }
  }
  return null;
}

export interface SloBurnEvidence {
  processId: string;
  sloId: string;
  sloName: string;
  burnMultiple: number;
  window: 'fast' | 'slow';
  /** Recorded at the time of the event: whether an administrator marked this binding as authoritative. */
  authoritative: boolean;
}

interface TimelineLike {
  type: string;
  payload?: Record<string, unknown> | null;
}

/** The first observation per (process, SLO) in this incident, in timeline order. */
export function projectSloBurnEvidence(events: readonly TimelineLike[]): SloBurnEvidence[] {
  const seen = new Map<string, SloBurnEvidence>();
  for (const e of events) {
    if (e.type !== PROCESS_SLO_BURN_OBSERVED) continue;
    const p = e.payload ?? {};
    const processId = typeof p.processId === 'string' ? p.processId : '';
    const sloId = typeof p.sloId === 'string' ? p.sloId : '';
    const burnMultiple = typeof p.burnMultiple === 'number' && Number.isFinite(p.burnMultiple) ? p.burnMultiple : NaN;
    const window = p.window === 'fast' || p.window === 'slow' ? p.window : null;
    if (!processId || !sloId || Number.isNaN(burnMultiple) || !window) continue;
    const key = `${processId}\u0000${sloId}`;
    if (seen.has(key)) continue;
    const sloName = typeof p.sloName === 'string' && p.sloName.trim() ? p.sloName.trim() : 'an SLO';
    seen.set(key, { processId, sloId, sloName, burnMultiple, window, authoritative: p.authoritative === true });
  }
  return [...seen.values()];
}
