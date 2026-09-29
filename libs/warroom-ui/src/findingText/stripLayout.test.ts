// stripLayout.test.ts — the rules a reader relies on, checked on every timeline
// in the regression set and the timeline gallery, at every width the strip is
// shown at (a phone, the Edge panel, the Context tab, a wide page), with and
// without a line being read. The same rules run again in a browser with real
// fonts (apps/web/test/e2e/finding-timeline.e2e.ts).
import corpus from './corpus.fixture.json';
import gallery from './timeline.fixture.json';
import { MAX_LANES, pos, scaleOf, stepsOf, type Scale, type Step } from './lanes';
import { structure } from './structure';
import { STRIP, labelsOf, layoutStrip, overlaps, type Box, type StripLayout } from './stripLayout';

interface Case {
  name: string;
  steps: Step[];
  scale: Scale;
}

function timed(statement: string): { steps: Step[]; scale: Scale } | null {
  const b = structure(statement);
  if (!b.lines.length) return null;
  const all = stepsOf(b);
  const scale = scaleOf(all);
  if (!scale) return null;
  // What the component draws: the timed lanes, at most MAX_LANES of them.
  return { steps: all.filter((s) => s.events.length > 0).slice(0, MAX_LANES), scale };
}

const cases: Case[] = [
  ...(gallery as Array<{ name: string; statement: string }>).map((g) => ({ name: g.name, ...timed(g.statement)! })),
  ...(corpus as Array<{ statement: string }>).flatMap((c, i) => {
    const t = timed(c.statement);
    return t ? [{ name: `corpus #${i}`, ...t }] : [];
  }),
];

const WIDTHS = [240, 320, 480, 720];

function layouts(c: Case): Array<{ width: number; active: number; L: StripLayout }> {
  const out: Array<{ width: number; active: number; L: StripLayout }> = [];
  for (const width of WIDTHS) {
    for (const active of [-1, ...c.steps.map((s) => s.index)]) out.push({ width, active, L: layoutStrip({ steps: c.steps, scale: c.scale, width, active }) });
  }
  return out;
}

function markBoxes(L: StripLayout): Array<Box & { lane: number }> {
  const out: Array<Box & { lane: number }> = [];
  for (const lane of L.lanes) {
    for (const m of lane.marks) {
      if (m.kind === 'dot') out.push({ lane: lane.index, x: m.x - STRIP.dotR, y: m.cy - STRIP.dotR, w: 2 * STRIP.dotR, h: 2 * STRIP.dotR });
      else out.push({ lane: lane.index, x: m.x1, y: m.cy - m.h / 2, w: m.x2 - m.x1, h: m.h });
    }
  }
  return out;
}

/** Where the axis puts time t. */
function xAt(L: StripLayout, scale: Scale, t: number): number {
  return L.x0 + (pos(scale, t) / 100) * (L.x1 - L.x0);
}

/** A mark shows its time when it has a label, or its group's first mark does. */
function shown(lane: StripLayout['lanes'][number], m: StripLayout['lanes'][number]['marks'][number]): boolean {
  if (m.label) return true;
  return m.kind === 'dot' && !!lane.marks[m.group]?.label;
}

describe('the timeline strip layout', () => {
  it('covers the gallery and the regression set', () => {
    expect(cases.length).toBeGreaterThanOrEqual(14);
    expect(cases.every((c) => c.steps.length > 0)).toBe(true);
  });

  describe.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    it('puts every mark exactly at its time, inside the plot', () => {
      for (const { width, L } of layouts(c)) {
        const x = (t: number) => xAt(L, c.scale, t);
        // The axis's own gridlines agree with that mapping.
        for (const t of L.ticks) expect(Math.abs(t.x - x(t.t))).toBeLessThan(0.01);
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (m.kind === 'dot') {
              expect(Math.abs(m.x - x(m.t))).toBeLessThan(0.01);
              expect(m.x - STRIP.dotR).toBeGreaterThanOrEqual(0);
              expect(m.x + STRIP.dotR).toBeLessThanOrEqual(width);
            } else {
              expect(Math.abs(m.x1 - x(m.a))).toBeLessThan(0.01);
              expect(m.x1).toBeGreaterThanOrEqual(0);
              expect(m.x2).toBeLessThanOrEqual(width);
              expect(m.x2).toBeGreaterThan(m.x1);
            }
            expect(lane.tracks).toContain(m.cy);
          }
        }
      }
    });

    it('lines every axis time up with its gridline, and the gridlines run into the axis', () => {
      for (const { width, L } of layouts(c)) {
        expect(L.axisY).toBe(L.lanes[L.lanes.length - 1].top + L.lanes[L.lanes.length - 1].h);
        expect(L.ticks.filter((t) => t.label).length).toBeGreaterThanOrEqual(2);
        for (const t of L.ticks) {
          expect(t.x).toBeGreaterThanOrEqual(0);
          expect(t.x).toBeLessThanOrEqual(width);
          if (!t.label) continue;
          const centre = t.label.x + t.label.w / 2;
          const clamped = t.label.x === 0 || Math.abs(t.label.x + t.label.w - width) < 0.01;
          if (!clamped) expect(Math.abs(centre - t.x)).toBeLessThan(0.01);
          expect(t.label.y).toBeGreaterThanOrEqual(L.axisY);
          expect(t.label.y + t.label.h).toBeLessThanOrEqual(L.height);
        }
      }
    });

    it('never lets two labels touch, or a label cover another mark', () => {
      for (const { width, active, L } of layouts(c)) {
        const labels = labelsOf(L);
        for (let i = 0; i < labels.length; i++) {
          for (let j = i + 1; j < labels.length; j++) {
            if (overlaps(labels[i], labels[j])) throw new Error(`${c.name} @${width}px active ${active}: "${labels[i].text}" touches "${labels[j].text}"`);
          }
        }
        const marks = markBoxes(L);
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (!m.label) continue;
            for (const b of marks) {
              const own = m.kind === 'span' && m.label.inside && b.lane === lane.index && Math.abs(b.x - m.x1) < 0.01 && Math.abs(b.w - (m.x2 - m.x1)) < 0.01;
              if (own) continue;
              if (overlaps(m.label, b)) throw new Error(`${c.name} @${width}px: label "${m.label.text}" covers a mark in lane ${b.lane + 1}`);
            }
          }
        }
      }
    });

    it('keeps every label inside the plot and inside its own lane', () => {
      for (const { width, L } of layouts(c)) {
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (!m.label) continue;
            expect(m.label.x).toBeGreaterThanOrEqual(0);
            expect(m.label.x + m.label.w).toBeLessThanOrEqual(width + 0.01);
            expect(m.label.y).toBeGreaterThanOrEqual(lane.top);
            expect(m.label.y + m.label.h).toBeLessThanOrEqual(lane.top + lane.h);
          }
        }
      }
    });

    it('shows the time of the line being read on the axis, clear of the axis labels', () => {
      for (const { width, active, L } of layouts(c)) {
        const step = c.steps.find((s) => s.index === active);
        if (!step || step.first == null) {
          expect(L.cursor).toBeNull();
          continue;
        }
        expect(L.cursor).not.toBeNull();
        const cur = L.cursor!;
        expect(Math.abs(cur.x - xAt(L, c.scale, step.first))).toBeLessThan(0.01);
        expect(cur.label.x).toBeGreaterThanOrEqual(0);
        expect(cur.label.x + cur.label.w).toBeLessThanOrEqual(width + 0.01);
        expect(cur.label.y).toBeGreaterThanOrEqual(L.axisY);
        for (const t of L.ticks) if (t.label) expect(overlaps(t.label, cur.label)).toBe(false);
      }
    });

    it('never draws a span as an oval: a bar is wider than it is tall, a short span is a bracket', () => {
      for (const { width, L } of layouts(c)) {
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (m.kind !== 'span') continue;
            if (m.short) expect(m.x2 - m.x1).toBeLessThan(STRIP.shortSpan);
            else if (m.x2 - m.x1 < m.h * 2) throw new Error(`${c.name} @${width}px: a ${m.x2 - m.x1}px span drawn ${m.h}px tall`);
          }
        }
      }
    });

    it('keeps moments too close to tell apart on one row, under one label', () => {
      for (const { width, L } of layouts(c)) {
        for (const lane of L.lanes) {
          const dots = lane.marks.filter((m) => m.kind === 'dot').sort((p, q) => (p as { x: number }).x - (q as { x: number }).x);
          for (let i = 1; i < dots.length; i++) {
            const [p, q] = [dots[i - 1], dots[i]] as Array<{ x: number; cy: number; group: number }>;
            if (q.x - p.x < 2 * STRIP.dotR + 3 && p.cy !== q.cy) throw new Error(`${c.name} @${width}px: two moments ${q.x - p.x}px apart sit on different rows`);
          }
        }
      }
    });

    it('adds a row to a lane only when something there really overlaps', () => {
      for (const { width, L } of layouts(c)) {
        for (const lane of L.lanes) {
          if (lane.tracks.length === 1) continue;
          const spans = lane.marks.filter((m) => m.kind === 'span');
          if (!spans.length) throw new Error(`${c.name} @${width}px: lane ${lane.index + 1} stacks moments that overlap nothing`);
        }
      }
    });

    it('names each lane without the words that pointed at a removed time', () => {
      for (const s of c.steps) expect(s.name).not.toMatch(/(\s(from|at|to|until|since|by|between)|\s[.,;:]|[.,;:])$/i);
    });

    it('gives every lane at least one time as text from 320px up', () => {
      for (const { width, L } of layouts(c)) {
        if (width < 320) continue;
        for (const lane of L.lanes) {
          const labelled = lane.marks.filter((m) => m.label);
          if (!labelled.length) throw new Error(`${c.name} @${width}px: lane ${lane.index + 1} shows no time`);
        }
      }
    });
  });

  it('labels most marks at the Context tab width', () => {
    let marks = 0;
    let labelled = 0;
    for (const c of cases) {
      const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
      for (const lane of L.lanes) {
        for (const m of lane.marks) {
          marks += 1;
          if (shown(lane, m)) labelled += 1;
        }
      }
    }
    expect(labelled / marks).toBeGreaterThanOrEqual(0.9);
  });

  it('names each moment when one line holds every time (FR-009)', () => {
    const solo = cases.find((c) => c.name === 'solo-lane')!;
    expect(solo.steps).toHaveLength(1);
    const L = layoutStrip({ steps: solo.steps, scale: solo.scale, width: 480 });
    const texts = L.lanes[0].marks.map((m) => m.label?.text ?? '');
    expect(texts.some((t) => /joined/.test(t))).toBe(true);
  });

  it('writes a burst of moments as one count and range (seconds-cluster)', () => {
    const c = cases.find((k) => k.name === 'seconds-cluster')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
    const lane = L.lanes[0];
    expect(lane.tracks).toHaveLength(1);
    expect(lane.marks.map((m) => m.label?.text).filter(Boolean)).toContain('4× 14:02:11–14:02:23');
  });

  it("keeps the last moment's time at the right edge (rollout-waves, 09:55)", () => {
    const c = cases.find((k) => k.name === 'rollout-waves')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
    const texts = L.lanes.flatMap((l) => l.marks.map((m) => m.label?.text ?? ''));
    expect(texts).toContain('09:55');
  });

  it('writes a span as its times before its duration (rollout-waves, 09:41 to 09:52)', () => {
    const c = cases.find((k) => k.name === 'rollout-waves')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 420 });
    const texts = L.lanes.flatMap((l) => l.marks.map((m) => m.label?.text ?? ''));
    expect(texts.some((t) => t.startsWith('09:41–09:52'))).toBe(true);
  });
});
