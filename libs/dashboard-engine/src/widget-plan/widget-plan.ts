// widget-plan.ts — raw-shape-driven widget planning (feature 013). The widget
// TYPE is chosen from a fixed POOL, but the data is derived from the ACTUAL raw
// provider payload — we do NOT assume a specific structure. Given a raw response
// (CloudWatch metric series, log events, ListMetrics list, CloudTrail events, a
// scalar, or something unknown), classify its shape, suggest a widget type, and
// extract the contract data for that type from whatever came back. Pure +
// jest-testable; the RAW is never normalized before the agent sees it — this only
// shapes it for RENDERING at the last step.

import { WIDGET_TYPES, type WidgetType } from '../contracts/widget-contracts';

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
        ? Object.keys(rows[0]).map((k) => ({ key: k, label: k, type: typeof rows[0][k] === 'number' ? 'number' : 'text' }))
        : [{ key: 'value', label: 'value', type: 'text' }];
      return { columns, rows };
    }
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
