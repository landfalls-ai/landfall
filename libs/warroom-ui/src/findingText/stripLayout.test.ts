// stripLayout.test.ts — the plan's picture, as rules, on every timeline in the
// regression set and the timeline gallery, at a phone's width and three
// panel widths, with no line and then each line in turn being read. The same
// rules run again in a browser with real fonts, and the plan's own states are
// compared with the approved screenshots (apps/web/test/e2e/governance.e2e.ts,
// specs/20260929-230000-finding-text-timeline/plan/compare.py).
import corpus from './corpus.fixture.json';
import gallery from './timeline.fixture.json';
import { MAX_LANES, pos, scaleOf, stepsOf, type Scale, type Step } from './lanes';
import { structure } from './structure';
import { STRIP, labelsOf, layoutStrip, markBox, overlaps, type StripLayout } from './stripLayout';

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

/** A phone's strip, and three widths the Context tab and the Edge panel draw at. */
const WIDTHS: Array<{ width: number; compact: boolean }> = [
  { width: 240, compact: true },
  { width: 340, compact: false },
  { width: 480, compact: false },
  { width: 760, compact: false },
];

function layouts(c: Case): Array<{ width: number; compact: boolean; active: number; L: StripLayout }> {
  const out: Array<{ width: number; compact: boolean; active: number; L: StripLayout }> = [];
  for (const { width, compact } of WIDTHS) {
    for (const active of [-1, ...c.steps.map((s) => s.index)]) {
      out.push({ width, compact, active, L: layoutStrip({ steps: c.steps, scale: c.scale, width, active, compact, rangeWidth: compact ? 0 : 90 }) });
    }
  }
  return out;
}

describe('the timeline strip layout', () => {
  it('covers the gallery and the regression set', () => {
    expect(cases.length).toBeGreaterThanOrEqual(14);
  });

  it("uses the plan's measurements, as numbers (measured from the approved screenshots)", () => {
    expect([STRIP.laneH, STRIP.laneHCompact, STRIP.soloH, STRIP.soloHCompact]).toEqual([22, 17, 58, 52]);
    expect([STRIP.dotR, STRIP.barH, STRIP.barHActive, STRIP.minBar]).toEqual([4.5, 6, 8, 9]);
    expect([STRIP.durationFont, STRIP.axisFont, STRIP.chipFont, STRIP.soloFont]).toEqual([10, 10.5, 9.5, 11]);
    expect(STRIP.durationShare).toBe(0.14);
  });

  describe.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    it("keeps the plan's lane pitch: 22px lanes, 58 for the one lane, 17 and 52 on a phone", () => {
      for (const { compact, L } of layouts(c)) {
        let top = STRIP.band;
        expect(L.lanesTop).toBe(STRIP.band);
        for (const lane of L.lanes) {
          expect(lane.top).toBe(top);
          const want = lane.solo ? (compact ? STRIP.soloHCompact : STRIP.soloH) : compact ? STRIP.laneHCompact : STRIP.laneH;
          expect(lane.h).toBe(want);
          expect(lane.cy).toBe(lane.top + lane.h / 2);
          top += lane.h;
        }
        expect(L.lanesBottom).toBe(top);
      }
    });

    it('puts every circle and bar exactly at its time, circles on the hairline', () => {
      for (const { width, L } of layouts(c)) {
        const x = (t: number) => (pos(c.scale, t) / 100) * width;
        for (const lane of L.lanes) {
          const spans = lane.marks.filter((m) => m.kind === 'span');
          for (const m of lane.marks) {
            if (m.kind === 'dot') {
              expect(Math.abs(m.x - x(m.t))).toBeLessThan(0.01);
              expect(m.cy).toBe(lane.cy);
              expect(m.x - STRIP.dotR * 1.25).toBeGreaterThanOrEqual(0);
              expect(m.x + STRIP.dotR * 1.25).toBeLessThanOrEqual(width);
            } else {
              expect(Math.abs(m.x1 - x(m.a))).toBeLessThan(0.01);
              expect(m.x2 - m.x1).toBeGreaterThanOrEqual(STRIP.minBar);
              expect(m.x2).toBeLessThanOrEqual(width + 0.01);
              // On the hairline, or one row either side of it when two spans overlap.
              if (m.cy !== lane.cy) {
                expect(Math.abs(m.cy - lane.cy)).toBe(STRIP.rowOffset);
                expect(spans.some((o) => o !== m && o.kind === 'span' && o.x1 < m.x2 && m.x1 < o.x2)).toBe(true);
              }
            }
          }
        }
      }
    });

    it('lines every axis time up under its gridline, just below the last lane', () => {
      for (const { width, L } of layouts(c)) {
        expect(L.ticks.filter((t) => t.label).length).toBeGreaterThanOrEqual(2);
        for (const t of L.ticks) {
          expect(Math.abs(t.x - (pos(c.scale, t.t) / 100) * width)).toBeLessThan(0.01);
          if (!t.label) continue;
          const clamped = t.label.x === 0 || Math.abs(t.label.x + t.label.w - width) < 0.01;
          if (!clamped) expect(Math.abs(t.label.x + t.label.w / 2 - t.x)).toBeLessThan(0.01);
          expect(t.label.y - L.lanesBottom).toBeGreaterThanOrEqual(1);
          expect(t.label.y - L.lanesBottom).toBeLessThanOrEqual(3);
          expect(t.label.y + t.label.h).toBeLessThanOrEqual(L.height);
        }
      }
    });

    it("writes nothing in a lane but a long bar's duration, or the one lane's words", () => {
      for (const { width, L } of layouts(c)) {
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (!m.label) continue;
            if (lane.solo) {
              expect(m.label.kind).toBe('solo');
              continue;
            }
            expect(m.label.kind).toBe('duration');
            expect(m.kind).toBe('span');
            if (m.kind !== 'span') continue;
            expect(m.x2 - m.x1).toBeGreaterThanOrEqual(STRIP.durationShare * width - 0.01);
            const centred = Math.abs(m.label.x + m.label.w / 2 - (m.x1 + m.x2) / 2) < 0.01;
            const beside = Math.abs(m.label.x - (m.x2 + 4)) < 0.01;
            expect(centred || beside).toBe(true);
          }
        }
      }
    });

    it('never lets words touch, cover a mark, leave the plot or land on the lane above', () => {
      for (const { width, active, L } of layouts(c)) {
        const words = labelsOf(L);
        for (let i = 0; i < words.length; i++) {
          const w = words[i];
          if (w.x < -0.01 || w.x + w.w > width + 0.01) throw new Error(`${c.name} @${width}px: "${w.text}" leaves the plot`);
          for (const v of words.slice(i + 1)) {
            if (overlaps(w, v)) throw new Error(`${c.name} @${width}px active ${active}: "${w.text}" touches "${v.text}"`);
          }
        }
        for (const lane of L.lanes) {
          for (const m of lane.marks) {
            if (!m.label) continue;
            const b = m.label;
            // Its own lane, or (a duration over its bar) into the lane above's
            // empty upper half at most; the mark check below keeps it off that lane's marks.
            const above = L.lanes.find((l) => l.top + l.h === lane.top);
            expect(b.y).toBeGreaterThanOrEqual(lane.top - (b.kind === 'duration' ? (above ? above.h / 2 : STRIP.durationRise) : 0) - 0.01);
            const on = (idx: number) => idx === active;
            expect(b.y + b.h).toBeLessThanOrEqual(lane.top + lane.h);
            // Every mark, its own bar included (taller when active or stacked).
            for (const l of L.lanes) {
              for (const other of l.marks) {
                if (overlaps(b, markBox(other, on(l.index)))) throw new Error(`${c.name} @${width}px: "${b.text}" covers a mark`);
              }
            }
          }
        }
      }
    });

    it('draws the time of the line being read in the header row, its line through the lanes', () => {
      for (const { width, active, compact, L } of layouts(c)) {
        const step = c.steps.find((s) => s.index === active);
        if (!step || step.first == null) {
          expect(L.cursor).toBeNull();
          continue;
        }
        const cur = L.cursor!;
        expect(Math.abs(cur.x - (pos(c.scale, step.first) / 100) * width)).toBeLessThan(0.01);
        expect(cur.y1).toBe(L.lanesTop - 2);
        expect(cur.y2).toBe(L.lanesBottom + 2);
        expect(cur.chip.y).toBeGreaterThanOrEqual(0);
        expect(cur.chip.y + cur.chip.h).toBeLessThanOrEqual(L.lanesTop - 3);
        expect(cur.chip.x).toBeGreaterThanOrEqual(0);
        expect(cur.chip.x + cur.chip.w).toBeLessThanOrEqual(width + 0.01);
        // No axis time gives way to it.
        const rest = layoutStrip({ steps: c.steps, scale: c.scale, width, compact });
        expect(L.ticks.filter((t) => t.label).length).toBe(rest.ticks.filter((t) => t.label).length);
      }
    });

    it('names each lane without the words that pointed at a removed time', () => {
      for (const s of c.steps) {
        expect(s.name).not.toMatch(/(\s(from|at|to|until|since|by|between)|\s[.,;:]|[.,;:])$/i);
        // Nor in the middle: "Rollout paused at by …", "Rollback ran from 5x…".
        expect(s.name).not.toMatch(/\b(at|from|until|since|between)\s+(by|to|and|at|from|\d+x|\d{1,2}:\d{2})\b/i);
      }
    });

    it("never lets the cursor run through the one lane's words", () => {
      for (const { L } of layouts(c)) {
        if (!L.cursor) continue;
        const line = { x: L.cursor.x - 1, y: L.cursor.y1, w: 2, h: L.cursor.y2 - L.cursor.y1 };
        for (const lane of L.lanes.filter((l) => l.solo)) {
          for (const m of lane.marks) if (m.label) expect(overlaps(m.label, line)).toBe(false);
        }
      }
    });
  });

  it("writes the one lane's moments above and its span below, in words (FR-009)", () => {
    const solo = cases.find((c) => c.name === 'solo-lane')!;
    const L = layoutStrip({ steps: solo.steps, scale: solo.scale, width: 700 });
    const lane = L.lanes[0];
    expect(lane.solo).toBe(true);
    const words = lane.marks.map((m) => m.label?.text ?? '');
    expect(words.some((t) => /joined/.test(t))).toBe(true);
    // Above its ring, or dropped to the row below when a neighbour holds the row above.
    for (const m of lane.marks) {
      if (m.kind !== 'dot' || !m.label) continue;
      const clearAbove = m.label.y + m.label.h <= m.cy - STRIP.dotR;
      const clearBelow = m.label.y >= m.cy + STRIP.dotR;
      expect(clearAbove || clearBelow).toBe(true);
    }
  });

  it('names a moment by its own words, never by an earlier time', () => {
    const solo = cases.find((c) => c.name === 'solo-lane')!;
    const words = solo.steps[0].events.map((e) => e.label);
    expect(words.every((w) => !/\d{1,2}:\d{2}/.test(w))).toBe(true);
    expect(words).toContain('recovery finished');
  });

  it("writes the plan's durations over the long bars (corpus #2: 9 min, 8 min)", () => {
    const c = cases.find((k) => k.name === 'corpus #2')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 760 });
    const texts = L.lanes.flatMap((l) => l.marks.map((m) => m.label?.text)).filter(Boolean);
    expect(texts).toEqual(['9 min', '8 min']);
  });

  it('writes the durations on a phone too, as the plan does (corpus #2, 9 min and 8 min)', () => {
    const c = cases.find((k) => k.name === 'corpus #2')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 290, compact: true });
    const texts = L.lanes.flatMap((l) => l.marks.map((m) => m.label?.text)).filter(Boolean);
    expect(texts).toEqual(['9 min', '8 min']);
  });

  it('names the rollout lanes as a person would (rollout-waves)', () => {
    const c = cases.find((k) => k.name === 'rollout-waves')!;
    expect(c.steps.map((s) => s.name)).toEqual(['Canary', 'Wave 1', 'Wave 2', 'Rollout paused by the deploy…', 'Rollback ran']);
  });

  it('writes whole hours as hours ("2 h", never "2 h 0 min")', () => {
    const c = cases.find((k) => k.name === 'span-only')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
    const texts = L.lanes.flatMap((l) => l.marks.map((m) => m.label?.text)).filter(Boolean);
    expect(texts).toContain('2 h');
  });

  it("gives the one lane's first moment its own words (solo-lane: not the label)", () => {
    const solo = cases.find((k) => k.name === 'solo-lane')!;
    expect(solo.steps[0].events[0].label).toBe('web-edge-origin-1 and -2 began failing');
  });

  it('keeps a burst of moments as rings on one hairline, with no count or time written', () => {
    const c = cases.find((k) => k.name === 'seconds-cluster')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
    const lane = L.lanes[0];
    expect(lane.marks.filter((m) => m.kind === 'dot')).toHaveLength(4);
    expect(lane.marks.every((m) => m.cy === lane.cy && !m.label)).toBe(true);
  });

  it('draws two spans at once in one lane, one row either side of the hairline', () => {
    const c = cases.find((k) => k.name === 'overlap')!;
    const L = layoutStrip({ steps: c.steps, scale: c.scale, width: 480 });
    const lane = L.lanes[0];
    expect(lane.h).toBe(STRIP.laneH);
    const ys = lane.marks.filter((m) => m.kind === 'span').map((m) => m.cy - lane.cy);
    expect(ys.sort((a, b) => a - b)).toEqual([-STRIP.rowOffset, STRIP.rowOffset]);
  });
});
