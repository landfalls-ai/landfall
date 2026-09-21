// describe.ts — what a chart or a map says when somebody cannot see it
// (feature 20260921-180000).
//
// A chart is one image to a screen reader, on a surface whose entire job is conveying
// the shape of a number over time. "time series chart" tells a responder nothing they
// could act on.
//
// Pure functions beside their own test, the shape `status.ts` and `viz/brush.ts` use, so
// the wording is covered by a runner CI actually runs rather than only by an end-to-end
// pass that runs on no branch.
import type { ChartSeries, GeoPoint } from '@landfall/widget-catalog';
import { fmtValue } from './TimeSeriesChart';

/** A readable clock for a point in time, or empty when it is not a real timestamp. */
function at(t: string | undefined): string {
  if (!t) return '';
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * One series, described: what it is, where it ran, and what it is doing now.
 *
 * The three facts are chosen because they are what a sighted responder takes from a
 * glance — the range tells them whether anything moved, the latest value tells them
 * where it ended, and the peak's time tells them when to look. A point count would be
 * a fact about the data rather than about the incident.
 */
export function describeOneSeries(s: ChartSeries, fallbackUnit?: string): string {
  const points = Array.isArray(s.points) ? s.points.filter((p) => Number.isFinite(p?.v)) : [];
  const unit = s.unit ?? fallbackUnit;
  if (!points.length) return `${s.label}: no points.`;
  const values = points.map((p) => p.v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const last = points[points.length - 1];
  const peak = points.reduce((m, p) => (p.v > m.v ? p : m), points[0]);
  const peakAt = at(peak.t);
  const range = lo === hi ? `flat at ${fmtValue(lo, unit, s.decimals)}` : `from ${fmtValue(lo, unit, s.decimals)} to ${fmtValue(hi, unit, s.decimals)}`;
  const peakPart = lo === hi || !peakAt ? '' : `, peaking at ${peakAt}`;
  return `${s.label}: ${range}${peakPart}, latest ${fmtValue(last.v, unit, s.decimals)}.`;
}

/**
 * The whole chart. Says plainly when there is nothing rather than describing an empty
 * range, because "from 0 to 0" would be a description of the absence of data dressed up
 * as data.
 */
export function describeSeries(series: readonly ChartSeries[] | undefined, unit?: string): string {
  const live = (series ?? []).filter((s) => Array.isArray(s?.points) && s.points.length);
  if (!live.length) return 'No data to describe.';
  if (live.length === 1) return describeOneSeries(live[0], unit);
  const head = `${live.length} series.`;
  // Bounded: a description read aloud is linear, and a responder listening to the
  // twentieth series has long since lost the first.
  const shown = live.slice(0, 4).map((s) => describeOneSeries(s, unit));
  const rest = live.length > shown.length ? ` And ${live.length - shown.length} more.` : '';
  return `${head} ${shown.join(' ')}${rest}`;
}

/**
 * Is this place in trouble?
 *
 * `WorldMap` had its own copy of this, which is what decides the highlighted marker,
 * the label priority and the draw order. The description below must agree with the
 * picture, so there is now one predicate and the map imports it — including the
 * `pulse` arm, which the description's first version missed and which would have made
 * a pulsing marker visible to somebody looking and absent for somebody listening.
 */
export function isAffectedPlace(p: GeoPoint): boolean {
  return p.tone === 'warning' || p.tone === 'serious' || p.tone === 'critical' || p.pulse === true;
}

/**
 * A map, described by what is actually worth hearing: which places are in trouble, not
 * how many dots were placed. The existing label says "world map with N placed points",
 * which is a fact about the rendering rather than about the incident.
 */
export function describePlaces(points: readonly GeoPoint[] | undefined, unit?: string): string {
  const all = points ?? [];
  if (!all.length) return 'No places to describe.';
  const affected = all.filter(isAffectedPlace);
  if (!affected.length) return `${all.length} place${all.length === 1 ? '' : 's'}, none affected.`;
  const named = affected
    .slice(0, 4)
    .map((p) => (p.value === undefined ? p.place : `${p.place} at ${fmtValue(p.value, p.unit ?? unit)}`))
    .join(', ');
  const rest = affected.length > 4 ? `, and ${affected.length - 4} more` : '';
  return `${affected.length} of ${all.length} place${all.length === 1 ? '' : 's'} affected: ${named}${rest}.`;
}
