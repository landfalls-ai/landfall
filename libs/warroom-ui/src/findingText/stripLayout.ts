// stripLayout.ts — where everything on a finding's timeline goes, in pixels
// (spec 20260929-230000-finding-text-timeline, FR-008 to FR-014; revised
// 2026-09-30 after the operator found the first strip hard to read: times did
// not reach their circles, gridlines stopped short of the axis, a bar's
// duration sat in the lane above it, and the cursor's time covered the header).
//
// One coordinate system for the whole plot: every gridline, mark, label, the
// axis and the cursor are placed here, so they cannot drift apart, and the
// rules a reader relies on can be checked without a browser
// (stripLayout.test.ts) and again with real fonts (the e2e). Pure: text width
// comes from the caller's `measure`, a canvas in the browser, an estimate
// elsewhere.
//
// The rules:
//   - every circle and every bar sits exactly at its time on the axis;
//   - every gridline runs from the first lane to the axis and meets its tick;
//   - every mark carries its time as text when there is room, beside a circle
//     or inside or beside a bar; a label that would touch another label or
//     another mark is shortened, moved, or left out (never overlapped);
//   - no text leaves the plot or its own lane;
//   - the cursor's time sits on the axis, and axis labels it would touch step
//     aside for it.
import { clock, duration, pos, type LaneEvent, type Scale, type Step, type Tone } from './lanes';

/** Width of `text` in pixels at a font size. */
export type Measure = (text: string, px: number) => number;

/** The fallback measure: monospace digits are about 0.6em wide. */
export const estimate: Measure = (text, px) => text.length * px * 0.6;

export const STRIP = {
  /** Height of one lane. */
  laneH: 26,
  /** Height of the single lane when one line holds every time (FR-009). */
  soloH: 66,
  /** Axis row below the lanes: the tick, then its label. */
  axisH: 22,
  dotR: 4.5,
  /** A bar with its time range written inside. */
  barH: 14,
  /** A bar whose times are written beside it. */
  thinBarH: 8,
  /** A span narrower than this is drawn as a bracket |-|, never an oval. */
  shortSpan: 16,
  bracketH: 10,
  minSpan: 4,
  /** Space kept at the plot's ends for the first and last times. */
  padL: 8,
  padR: 44,
  /** Most rows one lane splits into when its marks overlap. */
  maxTracks: 3,
  /** Label font size. */
  font: 10,
  labelH: 13,
  /** Space kept between a label and anything else. */
  gap: 4,
  /** Padding inside a bar around its text. */
  barPad: 6,
} as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Label extends Box {
  text: string;
  /** Drawn inside a bar, in the lane's colour. */
  inside?: boolean;
}

export interface DotMark {
  kind: 'dot';
  t: number;
  x: number;
  cy: number;
  /** Moments too close to tell apart share a group; the first carries the
   * group's label ("4× 14:02:11–14:02:23"). The index of that first mark. */
  group: number;
  label: Label | null;
  /** The full description for a tooltip or a screen reader. */
  title: string;
}

export interface SpanMark {
  kind: 'span';
  a: number;
  b: number;
  x1: number;
  x2: number;
  cy: number;
  /** Drawn height: thin, or tall enough for the words inside it. */
  h: number;
  /** Drawn as a bracket because it is too short for a bar. */
  short: boolean;
  label: Label | null;
  title: string;
}

export type Mark = DotMark | SpanMark;

export interface LaneLayout {
  index: number;
  top: number;
  h: number;
  /** The centre of each row the lane uses: one, or more when marks overlap
   * (two spans at once, a moment inside a span). */
  tracks: number[];
  tone: Tone;
  marks: Mark[];
}

export interface TickLayout {
  t: number;
  x: number;
  label: Label | null;
}

export interface StripLayout {
  width: number;
  /** Where the axis starts and ends: time t sits at x0 + pos(t)% of (x1 - x0). */
  x0: number;
  x1: number;
  lanes: LaneLayout[];
  /** Bottom of the last lane; gridlines run from 0 to here. */
  axisY: number;
  height: number;
  ticks: TickLayout[];
  cursor: { t: number; x: number; label: Label } | null;
}

function overlaps(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h && b.y < a.y + a.h;
}

function fits(box: Box, width: number, top: number, bottom: number): boolean {
  return box.x >= 0 && box.x + box.w <= width && box.y >= top && box.y + box.h <= bottom;
}

/** "09:23:37" when the source gave seconds, else "09:23". */
function timeOf(s: number): string {
  return clock(s, true);
}

interface Candidate {
  text: string;
  box: Box;
  inside?: boolean;
}

/** Try each candidate in order; keep the first that fits and touches nothing
 * but the marks it labels (its own circles, or the bar it is written in). */
function place(cands: Candidate[], taken: Box[], width: number, top: number, bottom: number, own: readonly Box[] = []): Label | null {
  for (const c of cands) {
    if (!fits(c.box, width, top, bottom)) continue;
    const hit = taken.some((b) => !own.includes(b) && overlaps(c.box, b, STRIP.gap));
    if (hit) continue;
    return { ...c.box, text: c.text, inside: c.inside };
  }
  return null;
}

export function layoutStrip(opts: {
  steps: readonly Step[];
  scale: Scale;
  width: number;
  /** The step being read, or -1. */
  active?: number;
  measure?: Measure;
}): StripLayout {
  const { steps, scale } = opts;
  const width = Math.max(120, Math.round(opts.width));
  const measure = opts.measure ?? estimate;
  const active = opts.active ?? -1;
  const S = STRIP;
  // Room at the ends so the first and last moments keep their times.
  const padL = S.padL;
  const padR = width >= 320 ? S.padR : S.padR / 2;
  const x = (t: number): number => padL + (pos(scale, t) / 100) * (width - padL - padR);
  const solo = steps.length === 1;

  const lanes: LaneLayout[] = [];
  let top = 0;
  for (const step of steps) {
    // What the lane holds: each span, and each run of moments too close to
    // tell apart (they share a circle cluster and one label, rather than
    // being pushed onto rows that would mean nothing).
    type Item = { kind: 'span'; e: LaneEvent } | { kind: 'dots'; es: LaneEvent[] };
    const spans = step.events.filter((e) => e.b != null).sort((p, q) => p.a - q.a);
    const moments = step.events.filter((e) => e.b == null).sort((p, q) => p.a - q.a);
    const items: Item[] = spans.map((e) => ({ kind: 'span' as const, e }));
    for (const e of moments) {
      const prev = items[items.length - 1];
      if (prev && prev.kind === 'dots' && x(e.a) - x(prev.es[prev.es.length - 1].a) < 2 * S.dotR + 3) prev.es.push(e);
      else items.push({ kind: 'dots', es: [e] });
    }
    // Stack only what really overlaps: two spans at once, or moments inside a
    // span (Gantt rows).
    const extent = (it: Item): [number, number] =>
      it.kind === 'span' ? [x(it.e.a) - 1, Math.max(x(it.e.b!), x(it.e.a) + S.minSpan) + 1] : [x(it.es[0].a) - S.dotR - 2, x(it.es[it.es.length - 1].a) + S.dotR + 2];
    const rows: Array<Array<[number, number]>> = [];
    const rowOf: number[] = [];
    for (const it of items) {
      const [p, q] = extent(it);
      let r = rows.findIndex((row) => row.every(([u, v]) => q < u || p > v));
      if (r < 0) {
        if (rows.length < S.maxTracks) rows.push([]);
        r = rows.length - 1;
      }
      rows[r].push([p, q]);
      rowOf.push(r);
    }
    const n = Math.max(1, rows.length);
    const unit = solo ? S.soloH : S.laneH;
    const h = unit + (n - 1) * S.laneH;
    const tracks = Array.from({ length: n }, (_, i) => top + unit / 2 + i * S.laneH);
    const lane: LaneLayout = { index: step.index, top, h, tracks, tone: step.tone, marks: [] };

    // Marks first, so labels can see all of them.
    const taken: Box[] = [];
    const own = new Map<Mark, Box[]>();
    const owners: Array<{ mark: Mark; item: Item }> = [];
    for (const [k, it] of items.entries()) {
      const cy = tracks[rowOf[k]];
      if (it.kind === 'span') {
        const e = it.e;
        const x1 = x(e.a);
        const x2 = Math.max(x(e.b!), x1 + S.minSpan);
        // Too short to read as a bar: draw it as a bracket, never an oval.
        const short = x2 - x1 < S.shortSpan;
        const m: SpanMark = {
          kind: 'span',
          a: e.a,
          b: e.b!,
          x1,
          x2,
          cy,
          h: short ? S.bracketH : S.thinBarH,
          short,
          label: null,
          title: `${e.label ? e.label + ': ' : ''}${timeOf(e.a)} to ${timeOf(e.b!)} (${duration(e.a, e.b!)})`,
        };
        const box = { x: x1 - (short ? 1 : 0), y: cy - S.barH / 2, w: x2 - x1 + (short ? 2 : 0), h: S.barH };
        lane.marks.push(m);
        taken.push(box);
        own.set(m, [box]);
        owners.push({ mark: m, item: it });
      } else {
        const group = lane.marks.length;
        const circles: Box[] = [];
        for (const e of it.es) {
          const xd = x(e.a);
          const m: DotMark = { kind: 'dot', t: e.a, x: xd, cy, group, label: null, title: `${e.label ? e.label + ': ' : ''}${timeOf(e.a)}` };
          lane.marks.push(m);
          const box = { x: xd - S.dotR - 1, y: cy - S.dotR - 1, w: 2 * S.dotR + 2, h: 2 * S.dotR + 2 };
          taken.push(box);
          circles.push(box);
        }
        own.set(lane.marks[group], circles);
        owners.push({ mark: lane.marks[group], item: it });
      }
    }

    // Then labels, left to right, each against every mark and every label
    // placed so far in this lane.
    for (const { mark: m, item: it } of owners) {
      const inline = m.cy - S.labelH / 2;
      const cands: Candidate[] = [];
      if (m.kind === 'dot' && it.kind === 'dots') {
        const first = it.es[0];
        const lastE = it.es[it.es.length - 1];
        const x0 = x(first.a);
        const xn = x(lastE.a);
        const time = timeOf(first.a);
        const texts =
          it.es.length > 1
            ? [`${it.es.length}× ${time}–${timeOf(lastE.a)}`, `${it.es.length}× from ${time}`, `${it.es.length}×`]
            : solo && first.label
              ? [`${time} ${first.label}`, time]
              : [time];
        for (const text of texts) {
          const w = measure(text, S.font);
          if (solo) {
            // The one lane has a row above and a row below its marks.
            const above = m.cy - S.dotR - 4 - S.labelH;
            const below = m.cy + S.dotR + 4;
            const clamp = (v: number) => Math.min(Math.max(v, 0), width - w);
            for (const y of [above, below]) {
              cands.push({ text, box: { x: clamp(x0 - 2), y, w, h: S.labelH } });
              cands.push({ text, box: { x: clamp(xn - w + 2), y, w, h: S.labelH } });
              cands.push({ text, box: { x: clamp((x0 + xn) / 2 - w / 2), y, w, h: S.labelH } });
            }
          }
          cands.push({ text, box: { x: xn + S.dotR + S.gap, y: inline, w, h: S.labelH } });
          cands.push({ text, box: { x: x0 - S.dotR - S.gap - w, y: inline, w, h: S.labelH } });
        }
      } else if (m.kind === 'span') {
        const range = `${timeOf(m.a)}–${timeOf(m.b)}`;
        const dur = duration(m.a, m.b);
        // Times before a bare duration: the range, with its duration when it
        // fits, inside the bar or beside it, and only then "11 min".
        for (const text of [`${range} · ${dur}`, range, dur]) {
          const w = measure(text, S.font);
          if (!m.short && m.x2 - m.x1 >= w + 2 * S.barPad) {
            cands.push({ text, inside: true, box: { x: (m.x1 + m.x2) / 2 - w / 2, y: inline, w, h: S.labelH } });
          }
          cands.push({ text, box: { x: m.x2 + S.gap + 1, y: inline, w, h: S.labelH } });
          cands.push({ text, box: { x: m.x1 - S.gap - 1 - w, y: inline, w, h: S.labelH } });
        }
      }
      const label = place(cands, taken, width, top, top + h, own.get(m));
      m.label = label;
      // A bar with its words inside grows to hold them.
      if (label?.inside && m.kind === 'span') m.h = S.barH;
      if (label) taken.push(label);
    }
    lanes.push(lane);
    top += h;
  }

  const axisY = top;
  const tickY = axisY + 6;

  // The cursor: the first time of the line being read, its time on the axis.
  let cursor: StripLayout['cursor'] = null;
  const cur = active >= 0 ? steps.find((s) => s.index === active) : undefined;
  if (cur && cur.first != null) {
    const text = timeOf(cur.first);
    const w = measure(text, S.font) + 8;
    const cx = x(cur.first);
    cursor = { t: cur.first, x: cx, label: { text, x: Math.min(Math.max(cx - w / 2, 0), width - w), y: tickY - 1, w, h: S.labelH + 2 } };
  }

  const ticks: TickLayout[] = [];
  let last: Box | null = null;
  for (const t of scale.ticks) {
    const tx = x(t);
    const text = clock(t);
    const w = measure(text, S.font);
    const box: Box = { x: Math.min(Math.max(tx - w / 2, 0), width - w), y: tickY, w, h: S.labelH };
    const clash = (last && overlaps(box, last, S.gap)) || (cursor && overlaps(box, cursor.label, S.gap));
    ticks.push({ t, x: tx, label: clash ? null : { ...box, text } });
    if (!clash) last = box;
  }

  return { width, x0: padL, x1: width - padR, lanes, axisY, height: axisY + S.axisH, ticks, cursor };
}

/** Every label on the strip, for checks: marks' labels, axis labels, the cursor's. */
export function labelsOf(L: StripLayout): Array<Label & { lane: number | 'axis' | 'cursor' }> {
  const out: Array<Label & { lane: number | 'axis' | 'cursor' }> = [];
  for (const lane of L.lanes) for (const m of lane.marks) if (m.label) out.push({ ...m.label, lane: lane.index });
  for (const t of L.ticks) if (t.label) out.push({ ...t.label, lane: 'axis' });
  if (L.cursor) out.push({ ...L.cursor.label, lane: 'cursor' });
  return out;
}

export { overlaps };
