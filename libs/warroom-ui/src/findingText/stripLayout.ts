// stripLayout.ts — where everything on a finding's timeline goes, in pixels
// (spec 20260929-230000-finding-text-timeline, FR-008 to FR-014f).
//
// The picture is the approved plan (variant 1; its screenshots are in the
// spec's plan/ folder): 22px lanes on a hairline, 6px solid bars, 9px rings,
// a faint duration over a long bar, the time of the line being read in a chip
// in the header row with its line through the circle. Revised 2026-09-30 after
// the operator twice found the shipped strip unlike the plan (a senior review
// measured the plan and found why): gridlines are drawn once, continuous, from
// the first lane to the last, so every axis time visibly reaches its circles,
// and the phone layout is kept for phones.
//
// One coordinate system: y = 0 is the top of the header row (the chip's
// band), the lanes start at `band`, the axis times sit under the last lane.
// Pure: text width comes from the caller's `measure`.
import { clock, duration, pos, type LaneEvent, type Scale, type Step, type Tone } from './lanes';

/** Width of `text` in pixels at a font size, in the plot's mono font or the
 * body font. */
export type Measure = (text: string, px: number, face?: 'mono' | 'sans') => number;

/** The fallback measure: monospace digits are about 0.6em; body text about 0.52em. */
export const estimate: Measure = (text, px, face = 'mono') => text.length * px * (face === 'mono' ? 0.6 : 0.52);

export const STRIP = {
  /** The header row, where the chip sits; the lanes start below it. */
  band: 18,
  laneH: 22,
  laneHCompact: 17,
  soloH: 58,
  soloHCompact: 52,
  /** Below this plot width the strip is a phone's: numbers only, 17px lanes. */
  compactBelow: 300,
  dotR: 4.5,
  barH: 6,
  barHActive: 8,
  /** Shortest bar drawn, so a one-minute span still reads as a bar. */
  minBar: 9,
  /** Two spans at once share a lane, one row above the hairline and one below. */
  rowOffset: 4,
  /** A bar gets its duration written over it when it is this share of the plot. */
  durationShare: 0.14,
  /** The duration sits on its lane's top edge (the plan's look), its 10px box
   * rising this far into the lane above: clear of that lane's rings (which end
   * 6.5px above the edge) and of its own lane's rings (6.5px below). */
  durationRise: 5,
  durationFont: 10,
  durationFontCompact: 9,
  durationRiseCompact: 4,
  soloFont: 11,
  soloFontCompact: 10,
  axisFont: 10.5,
  axisH: 16,
  chipFont: 9.5,
  chipH: 14,
  gap: 3,
} as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Label extends Box {
  text: string;
  face: 'mono' | 'sans';
  size: number;
  kind: 'duration' | 'solo' | 'axis' | 'chip';
}

export interface DotMark {
  kind: 'dot';
  t: number;
  x: number;
  cy: number;
  label: Label | null;
  title: string;
}

export interface SpanMark {
  kind: 'span';
  a: number;
  b: number;
  x1: number;
  x2: number;
  cy: number;
  label: Label | null;
  title: string;
}

export type Mark = DotMark | SpanMark;

export interface LaneLayout {
  index: number;
  top: number;
  h: number;
  /** The hairline every moment sits on. */
  cy: number;
  tone: Tone;
  solo: boolean;
  marks: Mark[];
}

export interface TickLayout {
  t: number;
  x: number;
  label: Label | null;
}

export interface StripLayout {
  width: number;
  compact: boolean;
  /** Top of the first lane; gridlines run from here... */
  lanesTop: number;
  /** ...to here, the bottom of the last lane. */
  lanesBottom: number;
  height: number;
  lanes: LaneLayout[];
  ticks: TickLayout[];
  cursor: { t: number; x: number; y1: number; y2: number; chip: Label } | null;
  /** The header's right-hand range would sit under the chip: hide it. */
  rangeHidden: boolean;
}

export function overlaps(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h && b.y < a.y + a.h;
}

function timeOf(s: number): string {
  return clock(s, true);
}

function textBox(text: string, y: number, size: number, face: 'mono' | 'sans', kind: Label['kind'], measure: Measure): Label {
  return { text, x: 0, y, w: measure(text, size, face), h: Math.round(size * 1.25), face, size, kind };
}

/** A mark's footprint, for keeping words off it: a ring at its size, a bar at
 * its drawn height (taller while its line is being read). */
export function markBox(m: Mark, active = false): Box {
  const r = active ? STRIP.dotR * 1.25 : STRIP.dotR;
  const h = active ? STRIP.barHActive : STRIP.barH;
  return m.kind === 'dot' ? { x: m.x - r - 1, y: m.cy - r - 1, w: 2 * r + 2, h: 2 * r + 2 } : { x: m.x1, y: m.cy - h / 2, w: m.x2 - m.x1, h };
}

export function layoutStrip(opts: {
  steps: readonly Step[];
  scale: Scale;
  width: number;
  /** The step being read, or -1. */
  active?: number;
  /** Width of the header's right-hand range text, if shown. */
  rangeWidth?: number;
  /** A phone's strip (under 440px): numbers only, 17px lanes. Defaults from the plot width. */
  compact?: boolean;
  measure?: Measure;
}): StripLayout {
  const { steps, scale } = opts;
  const width = Math.max(120, Math.round(opts.width));
  const measure = opts.measure ?? estimate;
  const active = opts.active ?? -1;
  const S = STRIP;
  const compact = opts.compact ?? width < S.compactBelow;
  const x = (t: number): number => (pos(scale, t) / 100) * width;
  const solo = steps.length === 1;
  const laneH = compact ? S.laneHCompact : S.laneH;
  const soloH = compact ? S.soloHCompact : S.soloH;
  const soloFont = compact ? S.soloFontCompact : S.soloFont;

  const lanes: LaneLayout[] = [];
  let top = S.band;
  for (const step of steps) {
    const h = solo ? soloH : laneH;
    const cy = top + h / 2;
    const lane: LaneLayout = { index: step.index, top, h, cy, tone: step.tone, solo, marks: [] };

    // Spans: overlapping ones share the lane, one row above the hairline and
    // one below; a third shares the lower row. Moments always sit on the
    // hairline, over any bar (their ring punches through it).
    const spans = step.events.filter((e) => e.b != null).sort((p, q) => p.a - q.a);
    const ends: number[] = [];
    const rowOf: number[] = [];
    for (const e of spans) {
      const x1 = x(e.a);
      let r = ends.findIndex((end) => end < x1 - 1);
      if (r < 0) r = ends.length < 2 ? ends.length : 1;
      ends[r] = Math.max(ends[r] ?? -Infinity, Math.max(x(e.b!), x1 + S.minBar));
      rowOf.push(r);
    }
    const stacked = ends.length > 1;
    spans.forEach((e, i) => {
      const x1 = x(e.a);
      const x2 = Math.max(x(e.b!), x1 + S.minBar);
      const y = stacked ? cy + (rowOf[i] === 0 ? -S.rowOffset : S.rowOffset) : cy;
      lane.marks.push({ kind: 'span', a: e.a, b: e.b!, x1, x2, cy: y, label: null, title: describe(e, true) });
    });
    const moments = step.events.filter((e) => e.b == null).sort((p, q) => p.a - q.a);
    for (const e of moments) lane.marks.push({ kind: 'dot', t: e.a, x: x(e.a), cy, label: null, title: describe(e, false) });
    lanes.push(lane);
    top += h;
  }
  const lanesTop = S.band;
  const lanesBottom = top;

  const boxes: Array<{ mark: Mark; box: Box }> = lanes.flatMap((l) => l.marks.map((m) => ({ mark: m, box: markBox(m, l.index === active) })));
  const words: Label[] = [];
  /** Room for words: inside the plot, off every mark (its own included:
   * a duration must clear its own bar, which is taller when active or
   * stacked) and off every word already placed. */
  const clear = (b: Box, gap: number = S.gap): boolean =>
    b.x >= 0 && b.x + b.w <= width && !boxes.some((o) => overlaps(b, o.box, gap)) && !words.some((w) => overlaps(b, w, gap));

  // The cursor: the first time of the line being read. Its chip sits in the
  // header row; its line runs from just above the first lane to just below
  // the last, through the circle.
  let cursor: StripLayout['cursor'] = null;
  const cur = active >= 0 ? steps.find((s) => s.index === active) : undefined;
  if (cur && cur.first != null) {
    const cx = x(cur.first);
    const chip = textBox(timeOf(cur.first), 1, S.chipFont, 'mono', 'chip', measure);
    chip.w += 8;
    chip.h = S.chipH;
    chip.x = Math.min(Math.max(cx - chip.w / 2, 0), width - chip.w);
    cursor = { t: cur.first, x: cx, y1: lanesTop - 2, y2: lanesBottom + 2, chip };
    words.push(chip);
  }
  const rangeWidth = opts.rangeWidth ?? 0;
  const rangeHidden = !!cursor && rangeWidth > 0 && cursor.chip.x + cursor.chip.w + 6 > width - rangeWidth;

  // A long bar's duration, faint, over the bar (the plan's place). Its box may
  // rise a little into the lane above, never onto that lane's marks; failing
  // that, beside the bar's end; failing that, left out (the bar's tooltip has it).
  for (const lane of lanes) {
    if (lane.solo) continue;
    const above = lanes.find((l) => l.top + l.h === lane.top);
    for (const m of lane.marks) {
      if (m.kind !== 'span' || m.x2 - m.x1 < S.durationShare * width) continue;
      const text = duration(m.a, m.b);
      const font = compact ? S.durationFontCompact : S.durationFont;
      const over = textBox(text, lane.top - (compact ? S.durationRiseCompact : S.durationRise), font, 'mono', 'duration', measure);
      over.h = font;
      over.x = (m.x1 + m.x2) / 2 - over.w / 2;
      const aboveBlocked = !!above && above.marks.some((am) => overlaps(markBox(am, above.index === active), { ...over, x: over.x - 3, w: over.w + 6 }));
      const beside = textBox(text, m.cy - Math.round(font * 1.25) / 2, font, 'mono', 'duration', measure);
      beside.x = m.x2 + 4;
      // Rings on the bar (moments inside the span) can leave no room at the
      // usual height; where the lane above is empty over the bar, rise just
      // clear of them, never past half of the lane above.
      const own = lane.marks.filter((o) => o !== m && overlaps(markBox(o, lane.index === active), { ...over, y: lane.top, h: lane.h })).map((o) => markBox(o, lane.index === active).y);
      const higher = { ...over, y: Math.min(over.y, ...own.map((y) => y - font - 1)) };
      const floor = lane.top - (above ? above.h / 2 : S.durationRise);
      const pick =
        !aboveBlocked && over.y >= 0 && clear(over)
          ? over
          : higher.y < over.y && higher.y >= Math.max(0, floor) && clear(higher)
            ? higher
            : clear(beside)
              ? beside
              : null;
      if (pick) {
        m.label = pick;
        words.push(pick);
      }
    }
  }

  // The one-lane case (FR-009): a moment's words above its circle, a span's
  // words and duration below its bar; a label that would collide moves to the
  // other row, and is left out only if both are taken.
  for (const lane of lanes.filter((l) => l.solo)) {
    const events = steps.find((s) => s.index === lane.index)!.events;
    const rowY = (row: 'above' | 'below') => (row === 'above' ? lane.top + 2 : lane.top + lane.h - 1 - Math.round(soloFont * 1.25));
    // While the line is read, the cursor runs down through this lane: words
    // start clear of it rather than under it.
    const line: Box | null = cursor ? { x: cursor.x - 1, y: cursor.y1, w: 2, h: cursor.y2 - cursor.y1 } : null;
    const put = (m: Mark, text: string, rows: Array<'above' | 'below'>, anchor: number, align: 'centre' | 'start' | 'end') => {
      for (const row of rows) {
        const b = textBox(text, rowY(row), soloFont, 'sans', 'solo', measure);
        const first = align === 'start' ? anchor : align === 'end' ? anchor - b.w : anchor - b.w / 2;
        const xs = line ? [first, line.x + line.w + 4, line.x - 4 - b.w] : [first];
        for (const x0 of xs) {
          b.x = Math.min(Math.max(x0, 0), width - b.w);
          if (clear(b, 1) && !(line && overlaps(b, line))) {
            m.label = { ...b };
            words.push(m.label);
            return;
          }
        }
      }
    };
    for (const m of lane.marks) {
      const e = events.find((ev) => (m.kind === 'dot' ? ev.b == null && ev.a === m.t : ev.b != null && ev.a === m.a && ev.b === m.b));
      if (!e) continue;
      if (m.kind === 'dot') {
        if (e.label) put(m, e.label, ['above', 'below'], m.x, m.x > width * 0.7 ? 'end' : 'centre');
      } else {
        put(m, (e.label ? e.label + ' · ' : '') + duration(m.a, m.b), ['below', 'above'], m.x1, 'start');
      }
    }
  }

  // The axis: each time under its gridline, clamped into the plot.
  const ticks: TickLayout[] = [];
  let last: Box | null = null;
  for (const t of scale.ticks) {
    const tx = x(t);
    const b = textBox(clock(t), lanesBottom + 2, S.axisFont, 'mono', 'axis', measure);
    b.x = Math.min(Math.max(tx - b.w / 2, 0), width - b.w);
    const clash = !!last && overlaps(b, last, 6);
    ticks.push({ t, x: tx, label: clash ? null : b });
    if (!clash) last = b;
  }

  return { width, compact, lanesTop, lanesBottom, height: lanesBottom + S.axisH + 2, lanes, ticks, cursor, rangeHidden };
}

function describe(e: LaneEvent, span: boolean): string {
  const when = span ? `${timeOf(e.a)} to ${timeOf(e.b!)} (${duration(e.a, e.b!)})` : timeOf(e.a);
  return e.label ? `${e.label}: ${when}` : when;
}

/** Every word on the strip, for checks. */
export function labelsOf(L: StripLayout): Label[] {
  const out: Label[] = [];
  for (const lane of L.lanes) for (const m of lane.marks) if (m.label) out.push(m.label);
  for (const t of L.ticks) if (t.label) out.push(t.label);
  if (L.cursor) out.push(L.cursor.chip);
  return out;
}
