// validate.ts — the closed data contracts per widget type. (Moved here from
// @landfall/dashboard-engine's widget-contracts.ts in feature 20260904-130050 and
// widened; the engine re-exports these.) Contracts are CLOSED: an unknown top-level
// key (or an unknown key inside a known row) is rejected, so a module or an edge
// agent cannot smuggle extra fields toward the renderer. Every string is treated
// as text by the shells (never markup) — that is what forecloses injection.
//
// Dependency-free by design (no zod): the validator is the security boundary, so
// it stays explicit and auditable.
import { TONES, WIDGET_TYPES, type WidgetType } from './types';

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

const MAX_SERIES = 8;
const MAX_POINTS = 5000;
const MAX_ROWS = 2000;
const MAX_LINES = 2000;
const MAX_EVENTS = 500;
const MAX_GEO_POINTS = 500;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTone = (v: unknown): boolean => v === undefined || (isString(v) && (TONES as readonly string[]).includes(v));

/** Reject any key not in `allowed` (closed contract). */
function closed(obj: Record<string, unknown>, allowed: string[], where: string, errors: string[]): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) errors.push(`${where}: unexpected key "${k}"`);
  }
}

function optString(d: Record<string, unknown>, k: string, where: string, e: string[]): void {
  if (d[k] !== undefined && !isString(d[k])) e.push(`${where}.${k} must be a string`);
}
function optNumber(d: Record<string, unknown>, k: string, where: string, e: string[]): void {
  if (d[k] !== undefined && !isFiniteNumber(d[k])) e.push(`${where}.${k} must be a finite number`);
}

function validateStat(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['value', 'unit', 'decimals', 'delta', 'deltaLabel', 'trend', 'tone', 'baseline', 'baselineLabel', 'spark'], 'stat', e);
  if (!isFiniteNumber(d.value)) e.push('stat.value must be a finite number');
  optString(d, 'unit', 'stat', e);
  optNumber(d, 'decimals', 'stat', e);
  optNumber(d, 'delta', 'stat', e);
  optString(d, 'deltaLabel', 'stat', e);
  if (d.trend !== undefined && !['up', 'down', 'flat'].includes(d.trend as string)) e.push('stat.trend invalid');
  if (!isTone(d.tone)) e.push('stat.tone invalid');
  optNumber(d, 'baseline', 'stat', e);
  optString(d, 'baselineLabel', 'stat', e);
  if (d.spark !== undefined && !(Array.isArray(d.spark) && d.spark.every(isFiniteNumber) && d.spark.length <= MAX_POINTS)) {
    e.push('stat.spark must be an array of finite numbers');
  }
}

function validateChart(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['series', 'yAxis', 'thresholds', 'markers', 'window', 'folded'], 'chart', e);
  if (!Array.isArray(d.series)) {
    e.push('chart.series must be an array');
    return;
  }
  if (d.series.length > MAX_SERIES) e.push(`chart.series holds ${d.series.length} series; the cap is ${MAX_SERIES} (fold the rest)`);
  d.series.forEach((s, i) => {
    if (!isObject(s)) return e.push(`chart.series[${i}] must be an object`);
    closed(s, ['label', 'unit', 'decimals', 'points'], `chart.series[${i}]`, e);
    if (!isString(s.label)) e.push(`chart.series[${i}].label must be a string`);
    optString(s, 'unit', `chart.series[${i}]`, e);
    optNumber(s, 'decimals', `chart.series[${i}]`, e);
    if (!Array.isArray(s.points)) return e.push(`chart.series[${i}].points must be an array`);
    if (s.points.length > MAX_POINTS) e.push(`chart.series[${i}].points exceeds ${MAX_POINTS}`);
    s.points.forEach((p, j) => {
      if (!isObject(p)) return e.push(`chart.series[${i}].points[${j}] must be an object`);
      closed(p, ['t', 'v'], `chart.series[${i}].points[${j}]`, e);
      if (!isString(p.t)) e.push(`chart.series[${i}].points[${j}].t must be a string`);
      if (!isFiniteNumber(p.v)) e.push(`chart.series[${i}].points[${j}].v must be a finite number`);
    });
  });
  if (d.yAxis !== undefined) {
    if (!isObject(d.yAxis)) e.push('chart.yAxis must be an object');
    else {
      closed(d.yAxis, ['min', 'max', 'unit', 'label'], 'chart.yAxis', e);
      optNumber(d.yAxis, 'min', 'chart.yAxis', e);
      optNumber(d.yAxis, 'max', 'chart.yAxis', e);
      optString(d.yAxis, 'unit', 'chart.yAxis', e);
      optString(d.yAxis, 'label', 'chart.yAxis', e);
    }
  }
  if (d.thresholds !== undefined) {
    if (!Array.isArray(d.thresholds)) e.push('chart.thresholds must be an array');
    else
      d.thresholds.forEach((t, i) => {
        if (!isObject(t)) return e.push(`chart.thresholds[${i}] must be an object`);
        closed(t, ['value', 'label', 'tone'], `chart.thresholds[${i}]`, e);
        if (!isFiniteNumber(t.value)) e.push(`chart.thresholds[${i}].value must be a finite number`);
        optString(t, 'label', `chart.thresholds[${i}]`, e);
        if (!isTone(t.tone)) e.push(`chart.thresholds[${i}].tone invalid`);
      });
  }
  if (d.markers !== undefined) {
    if (!Array.isArray(d.markers)) e.push('chart.markers must be an array');
    else
      d.markers.forEach((m, i) => {
        if (!isObject(m)) return e.push(`chart.markers[${i}] must be an object`);
        closed(m, ['t', 'label', 'kind'], `chart.markers[${i}]`, e);
        if (!isString(m.t)) e.push(`chart.markers[${i}].t must be a string`);
        if (!isString(m.label)) e.push(`chart.markers[${i}].label must be a string`);
        optString(m, 'kind', `chart.markers[${i}]`, e);
      });
  }
  if (d.window !== undefined) {
    if (!isObject(d.window)) e.push('chart.window must be an object');
    else {
      closed(d.window, ['from', 'to'], 'chart.window', e);
      if (!isString(d.window.from) || !isString(d.window.to)) e.push('chart.window needs from and to strings');
    }
  }
  optNumber(d, 'folded', 'chart', e);
}

const CELL_KEYS = ['v', 'tone'];
function validateCell(c: unknown, where: string, e: string[]): void {
  if (isString(c) || isFiniteNumber(c)) return;
  if (!isObject(c)) {
    e.push(`${where} must be a string, a number, or { v, tone? }`);
    return;
  }
  closed(c, CELL_KEYS, where, e);
  if (!isString(c.v) && !isFiniteNumber(c.v)) e.push(`${where}.v must be a string or number`);
  if (!isTone(c.tone)) e.push(`${where}.tone invalid`);
}

function validateTable(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['columns', 'rows', 'highlightKey'], 'table', e);
  if (!Array.isArray(d.columns)) e.push('table.columns must be an array');
  else
    d.columns.forEach((c, i) => {
      if (!isObject(c)) return e.push(`table.columns[${i}] must be an object`);
      closed(c, ['key', 'label', 'type'], `table.columns[${i}]`, e);
      if (!isString(c.key)) e.push(`table.columns[${i}].key must be a string`);
      if (!isString(c.label)) e.push(`table.columns[${i}].label must be a string`);
      if (!['string', 'number', 'time', 'status', 'share'].includes(c.type as string)) e.push(`table.columns[${i}].type invalid`);
    });
  if (!Array.isArray(d.rows)) e.push('table.rows must be an array');
  else {
    if (d.rows.length > MAX_ROWS) e.push(`table.rows exceeds ${MAX_ROWS}`);
    d.rows.forEach((r, i) => {
      if (!isObject(r)) return e.push(`table.rows[${i}] must be an object`);
      for (const [k, v] of Object.entries(r)) validateCell(v, `table.rows[${i}].${k}`, e);
    });
  }
  optString(d, 'highlightKey', 'table', e);
}

function validateLogView(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['lines', 'truncated'], 'logView', e);
  if (!Array.isArray(d.lines)) return void e.push('logView.lines must be an array');
  if (d.lines.length > MAX_LINES) e.push(`logView.lines exceeds ${MAX_LINES}`);
  d.lines.forEach((l, i) => {
    if (!isObject(l)) return e.push(`logView.lines[${i}] must be an object`);
    closed(l, ['t', 'level', 'message', 'fields'], `logView.lines[${i}]`, e);
    if (!isString(l.message)) e.push(`logView.lines[${i}].message must be a string`);
    optString(l, 't', `logView.lines[${i}]`, e);
    optString(l, 'level', `logView.lines[${i}]`, e);
    if (l.fields !== undefined && !isObject(l.fields)) e.push(`logView.lines[${i}].fields must be an object`);
  });
  if (d.truncated !== undefined && !isBool(d.truncated)) e.push('logView.truncated must be a boolean');
}

function validateTimeline(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['events'], 'timeline', e);
  if (!Array.isArray(d.events)) return void e.push('timeline.events must be an array');
  if (d.events.length > MAX_EVENTS) e.push(`timeline.events exceeds ${MAX_EVENTS}`);
  d.events.forEach((ev, i) => {
    if (!isObject(ev)) return e.push(`timeline.events[${i}] must be an object`);
    closed(ev, ['t', 'label', 'kind', 'detail', 'correlated', 'tone'], `timeline.events[${i}]`, e);
    if (!isString(ev.t)) e.push(`timeline.events[${i}].t must be a string`);
    if (!isString(ev.label)) e.push(`timeline.events[${i}].label must be a string`);
    optString(ev, 'kind', `timeline.events[${i}]`, e);
    optString(ev, 'detail', `timeline.events[${i}]`, e);
    if (ev.correlated !== undefined && !isBool(ev.correlated) && !isFiniteNumber(ev.correlated)) e.push(`timeline.events[${i}].correlated must be a boolean or number`);
    if (!isTone(ev.tone)) e.push(`timeline.events[${i}].tone invalid`);
  });
}

function validateGeo(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['points', 'unit', 'legend'], 'geo', e);
  if (!Array.isArray(d.points)) return void e.push('geo.points must be an array');
  if (d.points.length > MAX_GEO_POINTS) e.push(`geo.points exceeds ${MAX_GEO_POINTS}`);
  d.points.forEach((p, i) => {
    if (!isObject(p)) return e.push(`geo.points[${i}] must be an object`);
    closed(p, ['id', 'place', 'label', 'lat', 'lon', 'value', 'unit', 'tone', 'pulse', 'detail', 'peakTone'], `geo.points[${i}]`, e);
    if (!isString(p.place) || !p.place) e.push(`geo.points[${i}].place must be a non-empty string`);
    optString(p, 'id', `geo.points[${i}]`, e);
    optString(p, 'label', `geo.points[${i}]`, e);
    if (p.lat !== undefined && !(isFiniteNumber(p.lat) && p.lat >= -90 && p.lat <= 90)) e.push(`geo.points[${i}].lat out of range`);
    if (p.lon !== undefined && !(isFiniteNumber(p.lon) && p.lon >= -180 && p.lon <= 180)) e.push(`geo.points[${i}].lon out of range`);
    optNumber(p, 'value', `geo.points[${i}]`, e);
    optString(p, 'unit', `geo.points[${i}]`, e);
    if (!isTone(p.tone)) e.push(`geo.points[${i}].tone invalid`);
    if (!isTone(p.peakTone)) e.push(`geo.points[${i}].peakTone invalid`);
    if (p.pulse !== undefined && !isBool(p.pulse)) e.push(`geo.points[${i}].pulse must be a boolean`);
    optString(p, 'detail', `geo.points[${i}]`, e);
  });
  optString(d, 'unit', 'geo', e);
  optString(d, 'legend', 'geo', e);
}

function validateCodeFinding(d: Record<string, unknown>, e: string[]): void {
  closed(d, ['codeRef', 'snippet'], 'codeFinding', e);
  if (!isObject(d.codeRef)) e.push('codeFinding.codeRef must be an object');
  else {
    const c = d.codeRef;
    closed(c, ['provider', 'owner', 'repo', 'ref', 'path', 'lineStart', 'lineEnd', 'pullRequestNumber', 'permalink'], 'codeFinding.codeRef', e);
    for (const k of ['owner', 'repo', 'ref', 'permalink']) if (!isString(c[k]) || !c[k]) e.push(`codeFinding.codeRef.${k} must be a non-empty string`);
    if (isString(c.permalink) && !/^https:\/\//.test(c.permalink)) e.push('codeFinding.codeRef.permalink must be an https URL');
    optString(c, 'path', 'codeFinding.codeRef', e);
    optNumber(c, 'lineStart', 'codeFinding.codeRef', e);
    optNumber(c, 'lineEnd', 'codeFinding.codeRef', e);
    optNumber(c, 'pullRequestNumber', 'codeFinding.codeRef', e);
  }
  if (!isObject(d.snippet)) e.push('codeFinding.snippet must be an object');
  else {
    closed(d.snippet, ['lines', 'startLine'], 'codeFinding.snippet', e);
    if (!(Array.isArray(d.snippet.lines) && d.snippet.lines.every(isString))) e.push('codeFinding.snippet.lines must be strings');
    if (!isFiniteNumber(d.snippet.startLine)) e.push('codeFinding.snippet.startLine must be a number');
  }
}

const VALIDATORS: Record<WidgetType, (d: Record<string, unknown>, e: string[]) => void> = {
  stat: validateStat,
  chart: validateChart,
  table: validateTable,
  logView: validateLogView,
  timeline: validateTimeline,
  geo: validateGeo,
  codeFinding: validateCodeFinding,
};

/** Validate produced data against a widget type's contract. */
export function validateWidgetData(type: string, data: unknown): ValidationResult {
  const errors: string[] = [];
  if (!(WIDGET_TYPES as readonly string[]).includes(type)) {
    return { ok: false, errors: [`unknown widget type "${type}" (known: ${WIDGET_TYPES.join(', ')})`] };
  }
  if (!isObject(data)) {
    return { ok: false, errors: [`${type} data must be an object`] };
  }
  VALIDATORS[type as WidgetType](data, errors);
  return { ok: errors.length === 0, errors };
}

export const WIDGET_LIMITS = { MAX_SERIES, MAX_POINTS, MAX_ROWS, MAX_LINES, MAX_EVENTS, MAX_GEO_POINTS } as const;
