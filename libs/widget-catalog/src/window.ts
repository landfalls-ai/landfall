// window.ts — time windows for query-backed widgets. Relative ("last 15m") or
// absolute (from/to), bounded to MAX_WINDOW_MS, never reversed, never in the future.
// Pure; `now` is injectable for tests.

export type TimeWindow = { lookback: string } | { from: string; to: string };

export interface ResolvedWindow {
  fromMs: number;
  toMs: number;
  from: string;
  to: string;
  /** Human label: "last 15 min", "incident window", "Sep 4 14:00 → 15:00". */
  label: string;
  /** True when the window ends at "now" and therefore slides on refresh. */
  sliding: boolean;
}

export const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** How far into the future a `to` may point (clock skew). */
const FUTURE_SLACK_MS = 60_000;

export type WindowPreset = 'incident' | '15m' | '1h' | '3h' | '6h' | '24h';
export const WINDOW_PRESETS: ReadonlyArray<{ key: WindowPreset; label: string; lookback?: string }> = [
  { key: 'incident', label: 'Incident window' },
  { key: '15m', label: 'Last 15 min', lookback: '15m' },
  { key: '1h', label: 'Last 1 hour', lookback: '1h' },
  { key: '3h', label: 'Last 3 hours', lookback: '3h' },
  { key: '6h', label: 'Last 6 hours', lookback: '6h' },
  { key: '24h', label: 'Last 24 hours', lookback: '24h' },
];

/** Minutes before the incident opened that the incident window starts at. */
export const INCIDENT_WINDOW_LEAD_MS = 30 * 60 * 1000;

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** Parse "15m" | "1h" | "7d" | "90s" → ms, or undefined. */
export function parseLookback(s: unknown): number | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d)$/i.exec(s.trim());
  if (!m) return undefined;
  const ms = Number(m[1]) * UNIT_MS[m[2].toLowerCase()];
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

export function lookbackLabel(ms: number): string {
  if (ms % UNIT_MS.d === 0) return `last ${ms / UNIT_MS.d} day${ms / UNIT_MS.d === 1 ? '' : 's'}`;
  if (ms % UNIT_MS.h === 0) return `last ${ms / UNIT_MS.h} hour${ms / UNIT_MS.h === 1 ? '' : 's'}`;
  if (ms % UNIT_MS.m === 0) return `last ${ms / UNIT_MS.m} min`;
  return `last ${Math.round(ms / 1000)} s`;
}

function fmtClock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * Normalize + bound a window. Returns `{ error }` for anything the product must refuse
 * (unparseable, reversed, future, longer than MAX_WINDOW_MS). A `lookback` longer than
 * the maximum is refused too (not silently clipped) so the viewer learns the bound.
 */
export function parseWindow(w: unknown, now: number = Date.now()): ResolvedWindow | { error: string } {
  if (!w || typeof w !== 'object') return { error: 'window must be { lookback } or { from, to }' };
  const o = w as Record<string, unknown>;
  if ('lookback' in o) {
    const ms = parseLookback(o.lookback);
    if (ms === undefined) return { error: `unparseable lookback "${String(o.lookback)}" (use e.g. 15m, 1h, 24h)` };
    if (ms > MAX_WINDOW_MS) return { error: `window longer than the 7-day maximum` };
    return { fromMs: now - ms, toMs: now, from: new Date(now - ms).toISOString(), to: new Date(now).toISOString(), label: lookbackLabel(ms), sliding: true };
  }
  if ('from' in o && 'to' in o) {
    const fromMs = Date.parse(String(o.from));
    const toMs = Date.parse(String(o.to));
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { error: 'from/to must be ISO-8601 timestamps' };
    if (toMs <= fromMs) return { error: 'window is reversed (to must be after from)' };
    if (toMs > now + FUTURE_SLACK_MS) return { error: 'window ends in the future' };
    if (toMs - fromMs > MAX_WINDOW_MS) return { error: 'window longer than the 7-day maximum' };
    const sameDay = new Date(fromMs).toISOString().slice(0, 10) === new Date(toMs).toISOString().slice(0, 10);
    const label = sameDay ? `${fmtClock(fromMs)} → ${fmtClock(toMs)} UTC` : `${new Date(fromMs).toISOString().slice(0, 16).replace('T', ' ')} → ${new Date(toMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return { fromMs, toMs, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), label, sliding: false };
  }
  return { error: 'window must be { lookback } or { from, to }' };
}

/** The incident window: lead time before the incident opened until now, capped. */
export function incidentWindow(openedAtIso: string | undefined, now: number = Date.now()): ResolvedWindow {
  const opened = openedAtIso ? Date.parse(openedAtIso) : NaN;
  let fromMs = Number.isFinite(opened) ? opened - INCIDENT_WINDOW_LEAD_MS : now - 3 * UNIT_MS.h;
  let capped = false;
  if (now - fromMs > MAX_WINDOW_MS) {
    fromMs = now - MAX_WINDOW_MS;
    capped = true;
  }
  if (fromMs >= now) fromMs = now - 15 * UNIT_MS.m;
  return {
    fromMs,
    toMs: now,
    from: new Date(fromMs).toISOString(),
    to: new Date(now).toISOString(),
    label: capped ? 'incident window (capped at 7 days)' : 'incident window',
    sliding: true,
  };
}

/** Is `w` a plain TimeWindow shape (for validators that accept one)? */
export function isTimeWindow(w: unknown): w is TimeWindow {
  if (!w || typeof w !== 'object') return false;
  const o = w as Record<string, unknown>;
  return typeof o.lookback === 'string' || (typeof o.from === 'string' && typeof o.to === 'string');
}

/** A default step (seconds) that keeps a series to ~120-360 points across the window. */
export function stepForWindow(fromMs: number, toMs: number): number {
  const span = Math.max(1, toMs - fromMs) / 1000;
  const candidates = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];
  for (const c of candidates) if (span / c <= 360) return c;
  return 21600;
}
