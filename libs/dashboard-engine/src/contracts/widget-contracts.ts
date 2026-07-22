// widget-contracts.ts — the typed data contracts per WidgetType. (Feature 003,
// US3: T036.)
//
// The hybrid-canvas safety property: a module produces DATA only; a fixed,
// typed widget library renders it host-side. Before any data reaches a render
// shell it MUST validate against its widget type's contract — contract-invalid
// data is rejected (and routed into the self-debug loop, T037), never rendered.
// Contracts are CLOSED (unknown top-level keys are rejected) so a module cannot
// smuggle extra fields toward the renderer, and every string is treated as text
// by the shells (never markup) — that is what forecloses HTML/script injection.
//
// Dependency-free by design (no zod): the shapes are small and the validator is
// the security boundary, so we keep it explicit and auditable.

export const WIDGET_TYPES = ['stat', 'chart', 'table', 'logView', 'timeline'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reject any key not in `allowed` (closed contract). */
function closed(obj: Record<string, unknown>, allowed: string[], where: string, errors: string[]): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) errors.push(`${where}: unexpected key "${k}"`);
  }
}

function validateStat(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['value', 'unit', 'decimals', 'delta', 'trend'], 'stat', e);
  if (!isFiniteNumber(d.value)) e.push('stat.value must be a finite number');
  if (d.unit !== undefined && !isString(d.unit)) e.push('stat.unit must be a string');
  if (d.trend !== undefined && !['up', 'down', 'flat'].includes(d.trend as string)) e.push('stat.trend invalid');
}

function validateChart(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['series', 'yAxis'], 'chart', e);
  if (!Array.isArray(d.series)) {
    e.push('chart.series must be an array');
    return;
  }
  d.series.forEach((s, i) => {
    if (!isObject(s)) return e.push(`chart.series[${i}] must be an object`);
    closed(s, ['label', 'unit', 'decimals', 'points'], `chart.series[${i}]`, e);
    if (!isString(s.label)) e.push(`chart.series[${i}].label must be a string`);
    if (!Array.isArray(s.points)) return e.push(`chart.series[${i}].points must be an array`);
    s.points.forEach((p, j) => {
      if (!isObject(p)) return e.push(`chart.series[${i}].points[${j}] must be an object`);
      closed(p, ['t', 'v'], `chart.series[${i}].points[${j}]`, e);
      if (!isString(p.t)) e.push(`chart.series[${i}].points[${j}].t must be a string`);
      if (!isFiniteNumber(p.v)) e.push(`chart.series[${i}].points[${j}].v must be a finite number`);
    });
  });
}

function validateLogView(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['lines', 'truncated'], 'logView', e);
  if (!Array.isArray(d.lines)) return void e.push('logView.lines must be an array');
  d.lines.forEach((l, i) => {
    if (!isObject(l)) return e.push(`logView.lines[${i}] must be an object`);
    closed(l, ['t', 'level', 'message', 'fields'], `logView.lines[${i}]`, e);
    if (!isString(l.message)) e.push(`logView.lines[${i}].message must be a string`);
  });
}

function validateTable(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['columns', 'rows'], 'table', e);
  if (!Array.isArray(d.columns)) e.push('table.columns must be an array');
  if (!Array.isArray(d.rows)) e.push('table.rows must be an array');
}

function validateTimeline(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['events'], 'timeline', e);
  if (!Array.isArray(d.events)) return void e.push('timeline.events must be an array');
  d.events.forEach((ev, i) => {
    if (!isObject(ev)) return e.push(`timeline.events[${i}] must be an object`);
    closed(ev, ['t', 'label', 'kind', 'detail'], `timeline.events[${i}]`, e);
    if (!isString(ev.t)) e.push(`timeline.events[${i}].t must be a string`);
    if (!isString(ev.label)) e.push(`timeline.events[${i}].label must be a string`);
  });
}

const VALIDATORS: Record<WidgetType, (d: Record<string, unknown>, e: string[]) => void> = {
  stat: validateStat,
  chart: validateChart,
  table: validateTable,
  logView: validateLogView,
  timeline: validateTimeline,
};

/** Validate produced data against a widget type's contract. */
export function validateWidgetData(type: string, data: unknown): ValidationResult {
  const errors: string[] = [];
  if (!WIDGET_TYPES.includes(type as WidgetType)) {
    return { ok: false, errors: [`unknown widget type "${type}"`] };
  }
  if (!isObject(data)) {
    return { ok: false, errors: [`${type} data must be an object`] };
  }
  VALIDATORS[type as WidgetType](data, errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Shape a module's numeric transform output into its widget type's data contract.
 * (The host owns raw->contract marshalling for the MVP; a richer module ABI may
 * later have the module emit structured data directly.)
 */
export function shapeWidgetData(type: WidgetType, series: number[]): Record<string, unknown> {
  switch (type) {
    case 'stat':
      return { value: series.length ? series[series.length - 1] : 0 };
    case 'chart':
      return { series: [{ label: 'series', points: series.map((v, i) => ({ t: String(i), v })) }] };
    case 'table':
      return {
        columns: [
          { key: 'i', label: '#', type: 'number' },
          { key: 'v', label: 'value', type: 'number' },
        ],
        rows: series.map((v, i) => ({ i, v })),
      };
    case 'logView':
      return { lines: series.map((v) => ({ message: String(v) })) };
    case 'timeline':
      return { events: series.map((v, i) => ({ t: String(i), label: String(v) })) };
  }
}
