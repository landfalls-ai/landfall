// shapes.ts, 20260906-204144-data-source-sdk (research R2): the OPTIONAL shaped views a
// source may offer over its raw payload. Provider payloads still pass through raw and
// every consumer falls back to raw; these shapes exist so the vendor-specific parsing can
// live next to the vendor knowledge (in the plugin's `toSeries`/`toEntries`) instead of in
// a central per-provider switch. `RawSeries` moved here from
// `libs/dashboard-engine/src/widget-plan/widget-plan.ts` (dashboard-engine re-exports it);
// `epochToIso` is the former private `iso()` helper of that same file, shared so plugins
// and the planner agree on how an epoch becomes a timestamp.

/** One named series with real timestamps, the shape a chart widget renders. */
export interface RawSeries {
  label: string;
  unit?: string;
  /** Sorted ascending by `t` (ISO 8601); `v` is finite. Enforced by the conformance suite. */
  points: Array<{ t: string; v: number }>;
}

/** One log line with its timestamp, the shape a log widget renders. */
export interface LogEntry {
  /** ISO 8601. Entries are sorted ascending by `t` (conformance). */
  t: string;
  line: string;
  labels?: Record<string, string>;
  stream?: string;
}

/** A host-chosen, bounded time window in epoch milliseconds. */
export interface WindowBounds {
  fromMs: number;
  toMs: number;
}

/**
 * Epoch in seconds, milliseconds, microseconds or nanoseconds (Loki), a numeric string, an
 * ISO string or a Date, to ISO 8601; `undefined` when the value is not a time at all.
 */
export function epochToIso(t: unknown): string | undefined {
  if (t instanceof Date) return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
  if (typeof t === 'number') {
    if (!Number.isFinite(t) || t < 0) return undefined;
    // Magnitude tells the unit: s (< 1e11, before 5138 AD), ms (< 1e14), µs (< 1e17), ns.
    const ms = t < 1e11 ? t * 1000 : t < 1e14 ? t : t < 1e17 ? t / 1e3 : t / 1e6;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof t === 'string') {
    if (/^\d+(\.\d+)?$/.test(t)) return epochToIso(Number(t));
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  return undefined;
}
