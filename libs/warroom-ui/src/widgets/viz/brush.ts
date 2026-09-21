// brush.ts — feature 20260921-102919 (widget brush zoom, research R1, R5, R14,
// data-model §2). The pure arithmetic behind a brush on a chart or timeline:
// ordering and clamping a dragged range to the axis, the "is this a brush or a
// click" rule, the keyboard step between ticks, the local range chip, and the
// per-widget override key. No React, no DOM; `now` is injectable for tests.

/** A drag narrower than this is a click, not a brush (FR-003). */
export const BRUSH_MIN_PX = 6;
/** A range shorter than this is ignored (FR-003). */
export const BRUSH_MIN_MS = 30_000;

export interface MsRange {
  fromMs: number;
  toMs: number;
}

export interface BrushAxis {
  x0Ms: number;
  x1Ms: number;
}

/** Puts two brush endpoints in order, whichever way the pointer moved. */
export function orderRange(aMs: number, bMs: number): MsRange {
  return aMs <= bMs ? { fromMs: aMs, toMs: bMs } : { fromMs: bMs, toMs: aMs };
}

/**
 * Clamp to the axis and to now (R14). BOTH endpoints are clamped into
 * `[x0, min(x1, now)]`, so the result can never be inverted: an axis whose end
 * sits a little ahead of the browser's clock (a server-stamped window) plus a
 * drag near the live edge used to yield `from > to`, which the server refused
 * as "reversed" (PR #2263 review). A degenerate result (`from === to`) is
 * filtered by `meetsBrushRule`.
 */
export function clampRange(range: MsRange, axis: BrushAxis, nowMs: number): MsRange {
  const lo = axis.x0Ms;
  const hi = Math.max(lo, Math.min(axis.x1Ms, nowMs));
  const clamp = (ms: number): number => Math.min(hi, Math.max(lo, ms));
  const a = clamp(range.fromMs);
  const b = clamp(range.toMs);
  return a <= b ? { fromMs: a, toMs: b } : { fromMs: b, toMs: a };
}

/** A gesture counts as a brush only when it spans at least 6px AND 30s. */
export function meetsBrushRule(px: number, ms: number): boolean {
  return Math.abs(px) >= BRUSH_MIN_PX && Math.abs(ms) >= BRUSH_MIN_MS;
}

/**
 * Keyboard brushing moves one tick at a time. `ticksMs` is sorted ascending;
 * a null current position starts at the first tick (dir 1) or the last (dir -1);
 * the result never leaves the axis. Without ticks the axis edge is the step.
 */
export function keyboardStep(ticksMs: readonly number[], currentMs: number | null, dir: -1 | 1, axis: BrushAxis): number {
  const clamp = (ms: number): number => Math.min(Math.max(ms, axis.x0Ms), axis.x1Ms);
  if (ticksMs.length === 0) return clamp(dir === 1 ? axis.x1Ms : axis.x0Ms);
  if (currentMs === null) return clamp(dir === 1 ? ticksMs[0] : ticksMs[ticksMs.length - 1]);
  if (dir === 1) {
    for (const t of ticksMs) if (t > currentMs) return clamp(t);
    return clamp(Math.max(currentMs, ticksMs[ticksMs.length - 1]));
  }
  for (let i = ticksMs.length - 1; i >= 0; i--) if (ticksMs[i] < currentMs) return clamp(ticksMs[i]);
  return clamp(Math.min(currentMs, ticksMs[0]));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function chipSide(d: Date, withDate: boolean): string {
  const clock = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return withDate ? `${MONTHS[d.getMonth()]} ${d.getDate()} ${clock}` : clock;
}

/**
 * The range chip beside a local axis: `HH:MM → HH:MM` in local time; when either
 * end is not today (local), both sides carry a `MMM D ` prefix (R14).
 */
export function rangeChipLabel(fromIso: string, toIso: string, now: number = Date.now()): string {
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const today = new Date(now);
  const withDate = !sameLocalDay(from, today) || !sameLocalDay(to, today);
  return `${chipSide(from, withDate)} → ${chipSide(to, withDate)}`;
}

/** The per-widget cache key suffix for an override, same shape as a custom canvas window key (R5). */
export function overrideKeyFor(w: { from: string; to: string }): string {
  return `${w.from}..${w.to}`;
}
