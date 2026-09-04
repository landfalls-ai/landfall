// widget-plan.ts — raw-shape-driven widget planning (feature 013). The widget
// TYPE is chosen from a fixed POOL, but the data is derived from the ACTUAL raw
// provider payload — we do NOT assume a specific structure. Given a raw response
// (CloudWatch metric series, log events, ListMetrics list, CloudTrail events, a
// scalar, or something unknown), classify its shape, suggest a widget type, and
// extract the contract data for that type from whatever came back. Pure +
// jest-testable; the RAW is never normalized before the agent sees it — this only
// shapes it for RENDERING at the last step.

import { WIDGET_TYPES, type WidgetType } from '../contracts/widget-contracts';
import { TONES, WIDGET_LIMITS } from '@landfall/widget-catalog';

export type RawShape = 'metric-series' | 'scalar' | 'log-events' | 'trail-events' | 'metric-list' | 'unknown';

/** The pool of widget types the planner may choose from. */
export const WIDGET_POOL: readonly WidgetType[] = WIDGET_TYPES;

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function num(v: unknown): number {
  return typeof v === 'number' ? v : Number(v ?? 0);
}

/** Detect the shape of a raw provider payload by structure — no fixed assumption. */
export function classifyRaw(raw: unknown): RawShape {
  if (typeof raw === 'number') return 'scalar';
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) return 'metric-series';
  if (!isObj(raw)) return 'unknown';
  const r = raw;
  if (arr(r.MetricDataResults).length || arr(r.Datapoints).length || (Array.isArray(r.series) && (r.series as unknown[]).every((v) => typeof v === 'number'))) return 'metric-series';
  if (arr(r.events).some((e) => isObj(e) && ('message' in e || 'timestamp' in e))) return 'log-events';
  if (arr(r.Events).some((e) => isObj(e) && ('EventName' in e || 'CloudTrailEvent' in e))) return 'trail-events';
  if (arr(r.Metrics).length || arr(r.logGroups).length) return 'metric-list';
  return 'unknown';
}

/** Suggest a widget type from the pool for a detected shape. */
export function suggestWidgetType(shape: RawShape): WidgetType {
  switch (shape) {
    case 'metric-series': return 'chart';
    case 'scalar': return 'stat';
    case 'log-events': return 'logView';
    case 'trail-events': return 'timeline';
    case 'metric-list': return 'table';
    default: return 'table';
  }
}

/** Pull a numeric series out of a metric-shaped raw (for chart/stat). */
export function extractSeries(raw: unknown): number[] {
  if (typeof raw === 'number') return [raw];
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) return raw as number[];
  if (!isObj(raw)) return [];
  const r = raw;
  if (Array.isArray(r.series) && (r.series as unknown[]).every((v) => typeof v === 'number')) return r.series as number[];
  if (arr(r.Datapoints).length) return arr(r.Datapoints).map((d) => (isObj(d) ? num(d.Value ?? d.Sum ?? d.Average) : 0));
  if (arr(r.MetricDataResults).length) {
    const first = arr(r.MetricDataResults)[0];
    return isObj(first) ? arr(first.Values).map(num) : [];
  }
  return [];
}

/**
 * Extract the render-ready data for `type` from the RAW payload, using the raw's
 * actual shape. Never assumes a structure: logs → their messages, trail → events,
 * lists → rows of whatever fields exist, metrics → the numeric series.
 */
export function extractForWidget(raw: unknown, type: WidgetType): Record<string, unknown> {
  switch (type) {
    case 'stat': {
      const s = extractSeries(raw);
      return { value: s.length ? s[s.length - 1] : 0 };
    }
    case 'chart': {
      const s = extractSeries(raw);
      return { series: [{ label: 'series', points: s.map((v, i) => ({ t: String(i), v })) }] };
    }
    case 'logView': {
      const events = isObj(raw) ? arr(raw.events) : [];
      return { lines: events.map((e) => ({ message: isObj(e) ? String(e.message ?? JSON.stringify(e)) : String(e) })) };
    }
    case 'timeline': {
      const events = isObj(raw) ? (arr(raw.Events).length ? arr(raw.Events) : arr(raw.events)) : [];
      return { events: events.map((e, i) => ({ t: String(isObj(e) ? (e.EventTime ?? e.timestamp ?? i) : i), label: isObj(e) ? String(e.EventName ?? e.message ?? '') : String(e) })) };
    }
    case 'table': {
      const rows = tableRows(raw);
      const columns = rows.length
        ? Object.keys(rows[0]).map((k) => ({ key: k, label: k, type: typeof rows[0][k] === 'number' ? 'number' : 'string' }))
        : [{ key: 'value', label: 'value', type: 'string' }];
      return { columns, rows: rows.map(cellsOnly) };
    }
    case 'geo': {
      // 20260904-130050: a non-metric payload (log events with a region field, a
      // list) becomes one point per distinct place, counted.
      const events = isObj(raw) ? (arr(raw.events).length ? arr(raw.events) : arr(raw.Events)) : [];
      const counts = new Map<string, number>();
      for (const e of events) {
        const place = placeOf(e);
        if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
      }
      return { points: [...counts.entries()].map(([place, value]) => ({ place, value })) };
    }
    case 'codeFinding':
      // Never query-backed (contracts/codefinding-widget.md).
      return { codeRef: { owner: '', repo: '', ref: '', permalink: 'https://invalid.example' }, snippet: { lines: [], startLine: 1 } };
  }
}

/** Table cells must be string | number | {v, tone}; stringify anything else. */
function cellsOnly(row: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'number' ? v : String(v ?? '');
  return out;
}

const PLACE_KEYS = ['region', 'Region', 'edge', 'edgeLocation', 'x-edge-location', 'location', 'pop', 'az', 'availabilityZone', 'AvailabilityZone', 'country', 'city'];
function placeOf(e: unknown): string | undefined {
  if (!isObj(e)) return undefined;
  for (const k of PLACE_KEYS) if (typeof e[k] === 'string' && e[k]) return e[k] as string;
  const msg = typeof e.message === 'string' ? e.message : '';
  const m = /\b(?:region|edge|pop|az)[=:]\s*([a-z]{2}-[a-z]+-\d[a-z]?|[A-Z]{3}\d*(?:-[A-Z0-9]+)?)/i.exec(msg);
  return m ? m[1] : undefined;
}

// ---------------------------------------------------------------------------
// Feature 20260904-130050 (canvas widgets v3): timestamped, multi-series extraction.
// `extractSeries` above (feature 013) returns bare numbers and only the FIRST
// MetricDataResult — that is why charts had an index axis and a getMetricData
// widget rendered empty (review.md finding 2). `extractSeriesSet` keeps every
// series a provider returned, with its label and real timestamps, for the shapes
// the connected providers actually emit. Nothing here is normalized before the
// agent sees it — this only shapes the RAW for rendering.
// ---------------------------------------------------------------------------

export interface RawSeries {
  label: string;
  unit?: string;
  points: Array<{ t: string; v: number }>;
}

const MAX_SERIES = WIDGET_LIMITS.MAX_SERIES;

/** Epoch in seconds, milliseconds, microseconds or nanoseconds (Loki) → ISO; undefined when not a time. */
function iso(t: unknown): string | undefined {
  if (t instanceof Date) return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
  if (typeof t === 'number') {
    if (!Number.isFinite(t) || t < 0) return undefined;
    // Magnitude tells the unit: s (< 1e11, before 5138 AD), ms (< 1e14), µs (< 1e17), ns.
    const ms = t < 1e11 ? t * 1000 : t < 1e14 ? t : t < 1e17 ? t / 1e3 : t / 1e6;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof t === 'string') {
    if (/^\d+(\.\d+)?$/.test(t)) return iso(Number(t));
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  return undefined;
}

function sortPoints(points: Array<{ t: string; v: number }>): Array<{ t: string; v: number }> {
  return points.slice().sort((a, b) => a.t.localeCompare(b.t));
}

function promLabel(metric: unknown): string {
  if (!isObj(metric)) return 'series';
  const name = typeof metric.__name__ === 'string' ? metric.__name__ : '';
  const rest = Object.entries(metric)
    .filter(([k]) => k !== '__name__')
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(',');
  return rest ? (name ? `${name}{${rest}}` : rest) : name || 'series';
}

/** Every timestamped series a raw provider payload carries (empty for non-metric shapes). */
export function extractSeriesSet(raw: unknown): RawSeries[] {
  if (typeof raw === 'number') return [{ label: 'value', points: [{ t: new Date().toISOString(), v: raw }] }];
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) {
    return [{ label: 'series', points: raw.map((v, i) => ({ t: String(i), v })) }];
  }
  if (!isObj(raw)) return [];
  const r = raw;
  // CloudWatch GetMetricStatistics (already normalized by the proxy to {Timestamp, Value}, or native)
  if (arr(r.Datapoints).length) {
    const points = arr(r.Datapoints).flatMap((d) => {
      if (!isObj(d)) return [];
      const t = iso(d.Timestamp);
      const v = num(d.Value ?? d.Average ?? d.Sum ?? d.Maximum ?? d.Minimum);
      return t ? [{ t, v }] : [];
    });
    const label = typeof r.Label === 'string' && r.Label ? r.Label : 'series';
    return [{ label, points: sortPoints(points) }];
  }
  // CloudWatch GetMetricData
  if (arr(r.MetricDataResults).length) {
    return arr(r.MetricDataResults).flatMap((m) => {
      if (!isObj(m)) return [];
      const ts = arr(m.Timestamps);
      const vs = arr(m.Values);
      const points = ts.flatMap((t, i) => {
        const at = iso(t);
        return at && i < vs.length ? [{ t: at, v: num(vs[i]) }] : [];
      });
      return [{ label: String(m.Label ?? m.Id ?? 'series'), points: sortPoints(points) }];
    });
  }
  // Datadog v1 queryMetrics
  if (arr(r.series).length && arr(r.series).some((s) => isObj(s) && Array.isArray(s.pointlist))) {
    return arr(r.series).flatMap((s) => {
      if (!isObj(s)) return [];
      const points = arr(s.pointlist).flatMap((p) => {
        if (!Array.isArray(p) || p.length < 2) return [];
        const t = iso(p[0]);
        return t && p[1] !== null ? [{ t, v: num(p[1]) }] : [];
      });
      const label = String(s.scope ?? s.metric ?? s.expression ?? 'series');
      return [{ label, ...(typeof s.unit === 'string' ? { unit: s.unit } : {}), points: sortPoints(points) }];
    });
  }
  // Prometheus / Loki matrix (`data.result[].values` = [[epoch-s, "v"], ...]). A Loki
  // `streams` result carries LOG LINES in the value slot, not numbers: it is a log
  // shape for the planner, never a series (a nanosecond stamp + a line used to
  // reach `new Date(...)` and throw; senior review of PR #2180).
  const data = isObj(r.data) ? r.data : undefined;
  if (data && data.resultType === 'streams') return [];
  if (data && arr(data.result).length && (data.resultType === 'matrix' || data.resultType === 'vector' || arr(data.result).some((x) => isObj(x) && (Array.isArray(x.values) || Array.isArray(x.value))))) {
    return arr(data.result).flatMap((x) => {
      if (!isObj(x)) return [];
      const rows = Array.isArray(x.values) ? arr(x.values) : Array.isArray(x.value) ? [x.value] : [];
      const points = rows.flatMap((p) => {
        if (!Array.isArray(p) || p.length < 2) return [];
        const t = iso(p[0]);
        const v = typeof p[1] === 'number' ? p[1] : typeof p[1] === 'string' && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(p[1].trim()) ? Number(p[1]) : NaN;
        return t && Number.isFinite(v) ? [{ t, v }] : [];
      });
      return [{ label: promLabel(x.metric ?? x.stream), points: sortPoints(points) }];
    }).filter((s) => s.points.length > 0);
  }
  // Legacy numeric envelope
  if (Array.isArray(r.series) && (r.series as unknown[]).every((v) => typeof v === 'number')) {
    return [{ label: 'series', points: (r.series as number[]).map((v, i) => ({ t: String(i), v })) }];
  }
  return [];
}

const MAX_GEO_SERIES = 60;
const MAX_ROW_SERIES = 500;

/** Keep the first `cap`; fold the rest into one summed "other" series (charts only). */
export function foldSeries(all: RawSeries[], cap: number = MAX_SERIES): { series: RawSeries[]; folded: number } {
  if (all.length <= cap) return { series: all, folded: 0 };
  const keep = all.slice(0, cap - 1);
  const rest = all.slice(cap - 1);
  const sums = new Map<string, number>();
  for (const s of rest) for (const p of s.points) sums.set(p.t, (sums.get(p.t) ?? 0) + p.v);
  keep.push({ label: `other (${rest.length})`, points: sortPoints([...sums.entries()].map(([t, v]) => ({ t, v }))) });
  return { series: keep, folded: rest.length };
}

function last(points: Array<{ v: number }>): number | undefined {
  return points.length ? points[points.length - 1].v : undefined;
}

/**
 * Tone by how far a value sits above the set's smallest (a relative, honest
 * heuristic for a split whose members share a unit). Positive sets compare
 * ratios to the minimum; a set that reaches zero or below (a rate, an anomaly
 * band) compares position within the range instead, so a negative minimum
 * cannot make every positive member "critical" (senior review of PR #2180).
 * A single-member set is always "good": there is nothing to rank against.
 */
export function toneByRank(value: number, values: number[]): 'good' | 'warning' | 'critical' {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 2 || !Number.isFinite(value)) return 'good';
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min > 0) {
    if (value >= min * 5 && value - min > 0.5) return 'critical';
    if (value >= min * 2 && value - min > 0.1) return 'warning';
    return 'good';
  }
  const range = max - min;
  if (range <= 0) return 'good';
  const pos = (value - min) / range;
  if (pos >= 0.8 && range > 0.5) return 'critical';
  if (pos >= 0.5 && range > 0.1) return 'warning';
  return 'good';
}

export interface ShapeOptions {
  window?: { from: string; to: string };
  unit?: string;
  groupBy?: string;
}

/**
 * Render-ready data for `type` from a timestamped series set. Chart keeps every
 * series; stat takes the first series' last value and a sparkline; table lists one
 * row per series (last/min/max/avg); geo makes one point per series, named by
 * its label (a region split arrives as one series per region); timeline/logView
 * fall back to a per-point listing.
 */
export function shapeSeriesSet(type: WidgetType, all: RawSeries[], opts: ShapeOptions = {}): Record<string, unknown> | undefined {
  if (!all.length) return undefined;
  // The fold is a CHART rule (eight fixed-order colors). A map keeps up to 60
  // places (largest last value first, the rest dropped and counted); rows keep
  // up to 500 series (senior review of PR #2180: one cap for every type folded
  // real edge locations into an unplaceable "other").
  const byLast = (a: RawSeries, b: RawSeries): number => (last(b.points) ?? -Infinity) - (last(a.points) ?? -Infinity);
  const { series, folded } =
    type === 'chart'
      ? foldSeries(all)
      : type === 'geo'
        ? { series: all.length > MAX_GEO_SERIES ? [...all].sort(byLast).slice(0, MAX_GEO_SERIES) : all, folded: Math.max(0, all.length - MAX_GEO_SERIES) }
        : { series: all.slice(0, MAX_ROW_SERIES), folded: Math.max(0, all.length - MAX_ROW_SERIES) };
  switch (type) {
    case 'chart':
      return {
        series: series.map((s) => ({ label: s.label, ...(s.unit ?? opts.unit ? { unit: s.unit ?? opts.unit } : {}), points: s.points })),
        ...(opts.window ? { window: opts.window } : {}),
        ...(folded ? { folded } : {}),
      };
    case 'stat': {
      const first = series[0];
      const value = last(first.points) ?? 0;
      const baseline = first.points.length > 1 ? first.points[0].v : undefined;
      const out: Record<string, unknown> = { value, spark: first.points.slice(-24).map((p) => p.v) };
      if (first.unit ?? opts.unit) out.unit = first.unit ?? opts.unit;
      if (baseline !== undefined) {
        out.baseline = baseline;
        out.delta = value - baseline;
        out.trend = value > baseline ? 'up' : value < baseline ? 'down' : 'flat';
      }
      return out;
    }
    case 'table':
      return {
        columns: [
          { key: 'series', label: opts.groupBy ?? 'series', type: 'string' },
          { key: 'last', label: 'last', type: 'number' },
          { key: 'min', label: 'min', type: 'number' },
          { key: 'max', label: 'max', type: 'number' },
          { key: 'avg', label: 'avg', type: 'number' },
        ],
        rows: series.map((s) => {
          const vs = s.points.map((p) => p.v);
          const avg = vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
          return { series: s.label, last: last(s.points) ?? 0, min: vs.length ? Math.min(...vs) : 0, max: vs.length ? Math.max(...vs) : 0, avg: Math.round(avg * 1000) / 1000 };
        }),
      };
    case 'geo': {
      const lasts = series.map((s) => last(s.points) ?? 0);
      const unit = series[0]?.unit ?? opts.unit;
      const fmt = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(2));
      const peaks = series.map((s) => s.points.reduce((m, p) => (p.v > m.v ? p : m), { t: '', v: -Infinity }));
      // Peaks are ranked against the window's BASELINE (the smallest last value), so
      // a place that was elevated during the window keeps a "was affected" ring after
      // it recovers, ranked the same way its current value would be.
      const baseline = Math.min(...lasts.filter((v) => Number.isFinite(v)));
      const points = series.map((s, i) => {
        const tone = toneByRank(lasts[i], lasts);
        const peak = peaks[i];
        const detail = Number.isFinite(peak.v) && peak.v > lasts[i] * 1.5 ? `peak ${fmt(peak.v)}${unit ?? ''} at ${peak.t.slice(11, 16)} UTC` : undefined;
        const peakTone = detail ? toneByRank(peak.v, [baseline, peak.v, ...lasts]) : 'good';
        // Severity rank is the catalog's own TONES order (good < warning < serious < critical; neutral last).
        const rank = (t: string): number => (t === 'neutral' ? -1 : (TONES as readonly string[]).indexOf(t));
        const worseThanNow = rank(peakTone) > rank(tone);
        return {
          place: s.label,
          value: lasts[i],
          tone,
          ...(detail ? { detail } : {}),
          ...(worseThanNow ? { peakTone } : {}),
          ...(tone === 'critical' ? { pulse: true, label: `${s.label} · ${fmt(lasts[i])}${unit ?? ''}` } : {}),
        };
      });
      return { points, ...(unit ? { unit } : {}), ...(folded ? { legend: `${folded} more place${folded === 1 ? '' : 's'} not shown` } : {}) };
    }
    case 'timeline':
      return { events: series.flatMap((s) => s.points.slice(-50).map((p) => ({ t: p.t, label: `${s.label}: ${p.v}` }))) };
    case 'logView':
      return { lines: series.flatMap((s) => s.points.slice(-100).map((p) => ({ t: p.t, message: `${s.label} ${p.v}` }))) };
    case 'codeFinding':
      return undefined;
  }
}

function tableRows(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw.map((v, i) => ({ i, v: String(v) }));
  if (!isObj(raw)) return [];
  const r = raw;
  const list = arr(r.Metrics).length ? arr(r.Metrics) : arr(r.logGroups).length ? arr(r.logGroups) : arr(r.events);
  return list.slice(0, 200).map((item) => (isObj(item) ? flatten(item) : { value: String(item) }));
}

function flatten(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = isObj(v) || Array.isArray(v) ? JSON.stringify(v) : v;
  return out;
}

/** One-shot: classify → suggest (unless a type is forced) → extract. */
export function planWidget(raw: unknown, forcedType?: WidgetType): { shape: RawShape; type: WidgetType; data: Record<string, unknown> } {
  const shape = classifyRaw(raw);
  const type = forcedType && WIDGET_POOL.includes(forcedType) ? forcedType : suggestWidgetType(shape);
  return { shape, type, data: extractForWidget(raw, type) };
}
