// shape-utils.ts, 20260906-204144-data-source-sdk (research R2, T040): the few helpers
// every plugin's `toSeries`/`toEntries` shares. Internal to the plugins directory (not
// re-exported from the barrel); the shapes they produce are `RawSeries`/`LogEntry` from
// `model/shapes.ts`. Every adapter is best effort: it returns `undefined` when the
// payload is not the shape it knows, never a guess, so consumers fall back to raw.

import type { LogEntry, RawSeries } from '../model/shapes';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A finite number from a number or a numeric string; `undefined` for anything else (NaN, null, text). */
export function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && /^\s*[-+]?(\d+(\.\d+)?|\.\d+)(e[-+]?\d+)?\s*$/i.test(value)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Points sorted ascending by `t` (ISO strings compare lexically). Returns a copy. */
export function sortPoints(points: RawSeries['points']): RawSeries['points'] {
  return points.slice().sort((a, b) => a.t.localeCompare(b.t));
}

/** Entries sorted ascending by `t`. Returns a copy. */
export function sortEntries(entries: LogEntry[]): LogEntry[] {
  return entries.slice().sort((a, b) => a.t.localeCompare(b.t));
}

/** Only string-valued members of a label object, as `Record<string, string>`. */
export function stringLabels(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Prometheus-style series label: `name{k=v,...}` from a metric/stream label set, `series`
 * when there is nothing to name it by. (Moved from dashboard-engine's widget planner.)
 */
export function promLabel(metric: unknown): string {
  if (!isRecord(metric)) return 'series';
  const name = typeof metric['__name__'] === 'string' ? metric['__name__'] : '';
  const rest = Object.entries(metric)
    .filter(([k]) => k !== '__name__')
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(',');
  return rest ? (name ? `${name}{${rest}}` : rest) : name || 'series';
}
