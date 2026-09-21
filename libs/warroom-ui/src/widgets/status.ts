// status.ts — feature 20260921-092354 (widget menu + info view, research R3).
// The one freshness claim a card may make, as a pure function: `statusBadge`
// in WidgetCard.tsx used to build the badge element and its words inline; the
// quiet card now shows a status dot whose tooltip and accessible name are these
// same words, and the info panel repeats them. Exactly one state per widget,
// `live` ONLY for a widget in the batched refresh cycle (FR-014), and
// quarantine checked first because "known wrong" is the stronger claim.
import type { Tone } from '../ds/Chip';
import type { WidgetVM } from './types';
import { rangeChipLabel } from './viz/brush';

/** "12s ago" / "3m ago" / "2h ago" for the badge; empty when unknown. Lives here
 * (not in WidgetCard.tsx, which re-exports it) so the card can import `statusOf`
 * without a module cycle. */
export function agoLabel(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export type WidgetState = 'live' | 'zoomed' | 'snapshot' | 'stale' | 'building' | 'failed' | 'flagged' | 'no-data';

export interface WidgetStatus {
  state: WidgetState;
  /** Starts with the state word; the tooltip / aria-label text. */
  label: string;
  tone: Tone;
  pulse: boolean;
}

/** "14:02" local clock for a snapshot; empty when unknown. */
export function clockOf(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Did this widget come back empty because the SOURCE could not be read, rather than
 * because the window held nothing?
 *
 * The discriminator is the `partial` flag the render host records per plugin call, and
 * deliberately NOT the error message. Both cases carry a message — the empty-window one
 * says so in words — so sniffing the string would be fragile in exactly the way that
 * matters, silently reclassifying an outage as silence when a provider reworded itself.
 *
 * Returns false when the record cannot say. A widget restored from the timeline carries
 * a flat provenance with no plugin calls at all, so it keeps the older, weaker wording
 * rather than guessing which case it was.
 */
export function sourceUnavailable(w: WidgetVM): boolean {
  const calls = w.lastRender?.provenance?.pluginCalls;
  return Array.isArray(calls) && calls.some((c) => c?.partial === true);
}

export function statusOf(w: WidgetVM, quarantined: boolean, now: number = Date.now()): WidgetStatus {
  // #1033: content quoting a hypothesis/finding since flagged wrong and
  // quarantined must stop claiming "live" — checked before anything else.
  if (quarantined && w.status === 'rendered') {
    return { state: 'flagged', label: 'flagged wrong · content may be out of date', tone: 'danger', pulse: false };
  }
  if (w.status === 'pending' || w.refresh === 'building') {
    return { state: 'building', label: 'building…', tone: 'neutral', pulse: true };
  }
  if (w.status === 'failed') {
    return { state: 'failed', label: 'failed', tone: 'danger', pulse: false };
  }
  if (w.refresh === 'stale' || w.stale) {
    return { state: 'stale', label: `stale · last good${w.error ? ` · ${w.error}` : ''}`, tone: 'warning', pulse: false };
  }
  if (w.status === 'no-data') {
    // 20260921-180000: a refused source and an empty window arrive here as the SAME
    // status, and until now said the same sentence. During an incident those lead to
    // opposite decisions — "nothing is happening" against "we cannot see" — and the
    // platform already knows which is true.
    //
    // Still ONE claim per card: a better word for a state that exists, never a second
    // badge beside it.
    if (sourceUnavailable(w)) {
      const why = w.error ? ` · ${w.error}` : '';
      return { state: 'no-data', label: `source unavailable${why}`, tone: 'warning', pulse: false };
    }
    return { state: 'no-data', label: 'no data in this window', tone: 'neutral', pulse: false };
  }
  // Feature 20260921-102919 (brush zoom, R5): a widget read for its own
  // narrower window is "zoomed", after the stronger claims above and before
  // `live` (a zoomed range cannot slide, so it must not claim to).
  if (w.override) {
    const ago = agoLabel(w.fetchedAt, now);
    return {
      state: 'zoomed',
      label: `zoomed · ${rangeChipLabel(w.override.from, w.override.to, now)}${ago ? ` · updated ${ago}` : ''}`,
      tone: 'accent',
      pulse: false,
    };
  }
  if (w.refresh === 'live') {
    const ago = agoLabel(w.fetchedAt, now);
    return { state: 'live', label: `live${ago ? ` · updated ${ago}` : ''}`, tone: 'success', pulse: true };
  }
  // Anything else is a snapshot: data-only widgets (edge, status, remediation,
  // code finding) and query-backed widgets outside the refresh cycle.
  const at = clockOf(w.capturedAt ?? w.fetchedAt);
  return { state: 'snapshot', label: `snapshot${at ? ` · ${at}` : ''}`, tone: 'neutral', pulse: false };
}
