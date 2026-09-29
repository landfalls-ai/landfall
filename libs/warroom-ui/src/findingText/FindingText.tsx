// FindingText — a finding shown as a brief with a linked timeline (spec
// 20260929-230000-finding-text-timeline; the operator chose variant 1 of the
// design page on 2026-09-29: a pinned timeline over the brief, lanes coloured
// from each line's words, one component everywhere a finding is read).
//
// The brief: the first sentence as a headline, one numbered line per point
// ("Label: value" as a labelled row, quoted log lines as log blocks), sources
// as chips, every token marked (Tokens.tsx). The timeline, when the text has
// two distinct times or a span: one numbered lane per line on a shared axis,
// pinned at the top of this item while it is on screen, drawn from one layout
// (stripLayout.ts) so every circle, bar, gridline and time agree. The line crossing
// about 40% of the visible height is "being read": its lane is at full
// strength, a cursor marks its first time. Clicking a lane brings its line
// there; hovering a time in the text shades it on the axis.
//
// Renders complete without interaction: nothing touches the DOM until an
// effect runs, so a string render (tests, a static export) shows everything
// but the reading highlight.
import React from 'react';

import { LogLine, Marked } from './Tokens';
import { clock, MAX_LANES, pos, scaleOf, stepsOf, type Scale, type Step } from './lanes';
import { estimate, layoutStrip, STRIP, type Measure } from './stripLayout';
import { hasBlockMarkdown, structure, type Brief, type BriefLine } from './structure';
import './findingText.css';

export interface FindingTextProps {
  /** The statement to show: as written when known, else the stored one. */
  text: string;
  /** What "Show original text" shows. Defaults to `text`. */
  original?: string;
  /** Show the headline row. The chat shows its own headline and passes false. */
  showLead?: boolean;
  /** Pin the timeline while reading. Default true. */
  sticky?: boolean;
  /** An ISO date the times belong to, for the local-time hint. */
  dateHint?: string;
  /** Test seam: start with a line marked as being read. */
  initialActive?: number;
  /** Test seam: start showing the original text. */
  initialShowOriginal?: boolean;
  className?: string;
}

function lineParts(l: BriefLine): { label: string | null; body: string } {
  if (l.kind === 'kv') return { label: l.label, body: l.value };
  if (l.kind === 'log') return { label: l.label, body: l.line };
  return { label: null, body: l.text };
}

// A layout effect measures before paint in a browser. Without a DOM (a server,
// a string render in tests, where `window` may be a stub) React warns about
// it and there is nothing to measure, so use a plain effect there.
const useIsoLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect;

/** An element's width in pixels, kept current as the panel resizes. */
function useWidth(ref: React.RefObject<HTMLElement>, fallback: number): number {
  const [width, setWidth] = React.useState(fallback);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Text width in the strip's own fonts (the plot's mono, the body's sans), so
 * words are placed where they will actually be drawn. Falls back to an
 * estimate outside a browser. */
function useTextMeasure(plot: React.RefObject<HTMLElement>, root: React.RefObject<HTMLElement>): Measure {
  const [measure, setMeasure] = React.useState<Measure>(() => estimate);
  useIsoLayoutEffect(() => {
    const p = plot.current;
    const r = root.current;
    if (!p || !r || typeof document === 'undefined') return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = document.createElement('canvas').getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    const faces = { mono: getComputedStyle(p).fontFamily, sans: getComputedStyle(r).fontFamily };
    const cache = new Map<string, number>();
    const c = ctx;
    setMeasure(() => (text: string, px: number, face: 'mono' | 'sans' = 'mono') => {
      const key = face + px + '|' + text;
      let w = cache.get(key);
      if (w == null) {
        c.font = `${px}px ${faces[face]}`;
        w = c.measureText(text).width;
        cache.set(key, w);
      }
      return w;
    });
  }, [plot, root]);
  return measure;
}

/** The phone layout is for a strip this narrow (the prototype's phone rules). */
const COMPACT_BELOW = 440;

function Timeline({
  steps,
  scale,
  active,
  hover,
  onLane,
}: {
  steps: Step[];
  scale: Scale;
  active: number;
  hover: { a: number; b?: number } | null;
  onLane: (i: number) => void;
}): React.ReactElement {
  const [all, setAll] = React.useState(false);
  const stripRef = React.useRef<HTMLDivElement>(null);
  const plotRef = React.useRef<HTMLDivElement>(null);
  const titleRef = React.useRef<HTMLSpanElement>(null);
  const rangeRef = React.useRef<HTMLSpanElement>(null);
  const stripWidth = useWidth(stripRef, 720);
  const width = useWidth(plotRef, 520);
  const measure = useTextMeasure(plotRef, stripRef);
  const compact = stripWidth < COMPACT_BELOW;
  const [head, setHead] = React.useState({ title: 0, range: 0, column: 0 });
  useIsoLayoutEffect(() => {
    const t = titleRef.current?.offsetWidth ?? 0;
    const r = rangeRef.current?.offsetWidth ?? 0;
    const col = plotRef.current && stripRef.current ? plotRef.current.getBoundingClientRect().left - stripRef.current.getBoundingClientRect().left : 0;
    if (t !== head.title || r !== head.range || Math.round(col) !== head.column) setHead({ title: t, range: r, column: Math.round(col) });
  });
  const timed = React.useMemo(() => steps.filter((s) => s.events.length > 0), [steps]);
  const shown = React.useMemo(() => (all ? timed : timed.slice(0, MAX_LANES)), [all, timed]);
  const L = React.useMemo(
    () => layoutStrip({ steps: shown, scale, width, active, measure, compact, rangeWidth: compact ? 0 : head.range }),
    [shown, scale, width, active, measure, compact, head.range],
  );
  const x = (t: number) => (pos(scale, t) / 100) * L.width;
  const S = STRIP;
  // The title gives way to the chip where they would meet (a narrow strip).
  const titleHidden = !!L.cursor && head.title > 0 && L.cursor.chip.x + head.column < head.title + 8;
  const reading = !!L.cursor;
  return (
    <div
      ref={stripRef}
      className={`ft-strip${compact ? ' ft-strip--compact' : ''}${reading ? ' ft-strip--reading' : ''}`}
      data-testid="finding-timeline"
      aria-label="When it happened, UTC"
    >
      <div className="ft-strip-h">
        <span ref={titleRef} className="ft-strip-t" style={titleHidden ? { visibility: 'hidden' } : undefined}>
          When it happened, UTC
        </span>
        <span ref={rangeRef} className="ft-strip-r" style={L.rangeHidden ? { visibility: 'hidden' } : undefined}>
          {clock(scale.lo)} to {clock(scale.hi)}
        </span>
      </div>
      <div className="ft-strip-g">
        <div className="ft-labels">
          {L.lanes.map((lane) => {
            const s = shown.find((st) => st.index === lane.index)!;
            return (
              <button
                key={lane.index}
                type="button"
                className={`ft-lab${lane.index === active ? ' ft-on' : ''}`}
                style={{ height: lane.h }}
                data-lane={lane.index}
                title={`Go to line ${lane.index + 1}`}
                aria-label={`Line ${lane.index + 1}, ${s.name}: ${lane.marks.map((m) => m.title).join('; ')}`}
                onClick={() => onLane(lane.index)}
              >
                <span className={`ft-num${s.tone ? ' ft-t-' + s.tone : ''}`}>{lane.index + 1}</span>
                <span className="ft-nm">{s.name}</span>
              </button>
            );
          })}
        </div>
        <div className="ft-plot" ref={plotRef}>
          <svg
            className="ft-svg"
            width={L.width}
            height={L.height}
            viewBox={`0 0 ${L.width} ${L.height}`}
            style={{ marginTop: -S.band }}
            aria-hidden="true"
            data-width={L.width}
            data-lanes-top={L.lanesTop}
            data-lanes-bottom={L.lanesBottom}
          >
            {L.ticks.map((t) => (
              <line key={'g' + t.t} className="ft-gl" x1={t.x} x2={t.x} y1={L.lanesTop} y2={L.lanesBottom} data-t={t.t} />
            ))}
            {L.lanes.map((lane) => {
              const on = lane.index === active;
              return (
                <g
                  key={lane.index}
                  className={`ft-lane${lane.tone ? ' ft-t-' + lane.tone : ''}${on ? ' ft-on' : ''}${lane.solo ? ' ft-lane--solo' : ''}`}
                  data-lane={lane.index}
                  onClick={() => onLane(lane.index)}
                >
                  <rect className="ft-hit" x={0} y={lane.top} width={L.width} height={lane.h} />
                  <line className="ft-guide" x1={0} x2={L.width} y1={lane.cy} y2={lane.cy} />
                  {lane.marks.map((m, i) => {
                    if (m.kind !== 'span') return null;
                    const h = on ? S.barHActive : S.barH;
                    return (
                      <rect key={'s' + i} className="ft-bar" x={m.x1} y={m.cy - h / 2} width={m.x2 - m.x1} height={h} rx={h / 2} data-a={m.a} data-b={m.b}>
                        <title>{m.title}</title>
                      </rect>
                    );
                  })}
                  {lane.marks.map((m, i) =>
                    m.kind === 'dot' ? (
                      <circle key={'c' + i} className="ft-dotm" cx={m.x} cy={m.cy} r={on ? S.dotR * 1.25 : S.dotR} data-t={m.t}>
                        <title>{m.title}</title>
                      </circle>
                    ) : null,
                  )}
                  {lane.marks.map((m, i) =>
                    m.label ? (
                      <text key={'l' + i} className={`ft-w ft-w--${m.label.kind}`} x={m.label.x} y={m.label.y + m.label.h / 2} dominantBaseline="central">
                        {m.label.text}
                      </text>
                    ) : null,
                  )}
                </g>
              );
            })}
            {hover ? (
              <g className="ft-hv">
                {hover.b != null ? <rect x={x(hover.a)} y={L.lanesTop - 2} width={Math.max(0, x(hover.b) - x(hover.a))} height={L.lanesBottom - L.lanesTop + 4} /> : null}
                <line x1={x(hover.a)} x2={x(hover.a)} y1={L.lanesTop - 2} y2={L.lanesBottom + 2} />
                {hover.b != null ? <line x1={x(hover.b)} x2={x(hover.b)} y1={L.lanesTop - 2} y2={L.lanesBottom + 2} /> : null}
              </g>
            ) : null}
            {L.ticks.map((t) =>
              t.label ? (
                <text key={'t' + t.t} className="ft-axis" x={t.label.x} y={t.label.y + t.label.h / 2} dominantBaseline="central" data-t={t.t}>
                  {t.label.text}
                </text>
              ) : null,
            )}
            {L.cursor ? (
              <g className="ft-cursor">
                <line x1={L.cursor.x} x2={L.cursor.x} y1={L.cursor.y1} y2={L.cursor.y2} />
                <rect x={L.cursor.chip.x} y={L.cursor.chip.y} width={L.cursor.chip.w} height={L.cursor.chip.h} rx={3} />
                <text x={L.cursor.chip.x + L.cursor.chip.w / 2} y={L.cursor.chip.y + L.cursor.chip.h / 2} textAnchor="middle" dominantBaseline="central">
                  {L.cursor.chip.text}
                </text>
              </g>
            ) : null}
          </svg>
        </div>
      </div>
      {!all && timed.length > MAX_LANES ? (
        <button type="button" className="ft-more" onClick={() => setAll(true)}>
          +{timed.length - MAX_LANES} more {timed.length - MAX_LANES === 1 ? 'line' : 'lines'} with times
        </button>
      ) : null}
    </div>
  );
}

function BriefLines({
  brief,
  steps,
  showLead,
  active,
  reading,
  dateHint,
  onTime,
}: {
  brief: Brief;
  steps: Step[];
  showLead: boolean;
  active: number;
  reading: boolean;
  dateHint?: string;
  onTime: (s: { a: number; b?: number } | null) => void;
}): React.ReactElement {
  const numbered = brief.lines.length > 0;
  return (
    <div className={`ft-brief${reading ? ' ft-reading' : ''}`}>
      {showLead && brief.lead ? (
        <div className={`ft-row ft-row--lead${active === 0 ? ' ft-on' : ''}`} data-ft-step={0}>
          <span className="ft-row-num">{numbered ? <span className={`ft-num${steps[0].tone ? ' ft-t-' + steps[0].tone : ''}`}>1</span> : null}</span>
          <div className="ft-lead">
            <Marked text={brief.lead} dateHint={dateHint} onTime={onTime} />
          </div>
        </div>
      ) : null}
      {brief.lines.map((l, i) => {
        const step = steps[i + 1];
        const { label, body } = lineParts(l);
        return (
          <div key={i} className={`ft-row ft-row--${l.kind}${active === i + 1 ? ' ft-on' : ''}`} data-ft-step={i + 1}>
            <span className="ft-row-num">
              <span className={`ft-num${step.tone ? ' ft-t-' + step.tone : ''}`}>{i + 2}</span>
            </span>
            {l.kind === 'kv' ? (
              <div className="ft-kv">
                <div className="ft-kv-k">
                  <Marked text={label!} dateHint={dateHint} onTime={onTime} />
                </div>
                <div className="ft-kv-v">
                  <Marked text={body} dateHint={dateHint} onTime={onTime} />
                </div>
              </div>
            ) : l.kind === 'log' ? (
              <div className="ft-log">
                <div className="ft-log-cap">
                  <Marked text={label!} dateHint={dateHint} onTime={onTime} />
                </div>
                <LogLine line={body} />
              </div>
            ) : (
              <div className="ft-text">
                <Marked text={body} dateHint={dateHint} onTime={onTime} />
              </div>
            )}
          </div>
        );
      })}
      {brief.sources ? (
        <div className="ft-sources">
          <span className="ft-sources-l">Sources</span>
          {brief.sources
            .replace(/\.$/, '')
            .split(/;\s*/)
            .filter(Boolean)
            .map((s, i) => (
              <span key={i} className="ft-source">
                <Marked text={s} dateHint={dateHint} onTime={onTime} />
              </span>
            ))}
        </div>
      ) : null}
    </div>
  );
}

/** The element that scrolls this item: the war room's panel, the chat list,
 * or none (the page itself). */
function scrollArea(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** Where a line counts as being read: this percentage down the scrolling area. */
const READ_AT = 40;

export function FindingText({ text, original, showLead = true, sticky = true, dateHint, initialActive = -1, initialShowOriginal = false, className }: FindingTextProps): React.ReactElement {
  const brief = React.useMemo(() => structure(text), [text]);
  const steps = React.useMemo(() => stepsOf(brief), [brief]);
  // A timeline needs more than one sentence: a lone sentence with two times
  // reads fine with its chips (FR-008).
  const scale = React.useMemo(() => (brief.lines.length > 0 ? scaleOf(steps) : null), [brief, steps]);
  const [raw, setRaw] = React.useState(initialShowOriginal);
  const [active, setActive] = React.useState(initialActive);
  const [hover, setHover] = React.useState<{ a: number; b?: number } | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  // The reading position (FR-012): a 1% band 40% down the area that scrolls
  // this item (the war room's panel, the chat list, or the page), so the band
  // and a lane click's target are the same place.
  React.useEffect(() => {
    const root = rootRef.current;
    if (!root || raw || !scale || typeof IntersectionObserver === 'undefined') return undefined;
    const band = { root: scrollArea(root), rootMargin: `-${READ_AT}% 0px -${99 - READ_AT}% 0px` };
    const rows = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number(e.target.getAttribute('data-ft-step')));
    }, band);
    const whole = new IntersectionObserver((entries) => {
      for (const e of entries) if (!e.isIntersecting) setActive(-1);
    }, band);
    root.querySelectorAll('[data-ft-step]').forEach((r) => rows.observe(r));
    whole.observe(root);
    return () => {
      rows.disconnect();
      whole.disconnect();
    };
  }, [raw, scale, text, showLead]);

  const onLane = React.useCallback((i: number) => {
    const row = rootRef.current?.querySelector<HTMLElement>(`[data-ft-step="${i}"]`);
    setActive(i);
    if (!row) return;
    // Bring the line's top just above the reading band of its own scrolling
    // area; no motion for people who asked for none.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const area = scrollArea(row);
    const top = area ? area.getBoundingClientRect().top : 0;
    const height = area ? area.clientHeight : window.innerHeight;
    const by = row.getBoundingClientRect().top - (top + (height * READ_AT) / 100) + 8;
    (area ?? window).scrollBy({ top: by, behavior: still ? 'auto' : 'smooth' });
  }, []);

  const onTime = React.useCallback((s: { a: number; b?: number } | null) => setHover(s), []);

  return (
    <div ref={rootRef} className={`ft${sticky ? ' ft--sticky' : ''}${className ? ' ' + className : ''}`} data-testid="finding-text">
      {brief.lines.length > 0 || scale ? (
        <div className="ft-bar">
          <button type="button" role="switch" aria-checked={raw} className="ft-toggle" onClick={() => setRaw((v) => !v)}>
            <span className="ft-toggle-box" aria-hidden="true" />
            Show original text
          </button>
        </div>
      ) : null}
      {raw ? (
        <p className="ft-raw">{original ?? text}</p>
      ) : (
        <>
          {scale ? <Timeline steps={steps} scale={scale} active={active} hover={hover} onLane={onLane} /> : null}
          <BriefLines brief={brief} steps={steps} showLead={showLead} active={active} reading={!!scale && active >= 0} dateHint={dateHint} onTime={onTime} />
        </>
      )}
    </div>
  );
}

/** Whether a text is worth the full component where a caller already has a
 * simpler rendering (chat, postmortem): a list of two or more points, or a
 * timeline. Short findings keep their current look. */
export function isRichFinding(text: string): boolean {
  if (!text || hasBlockMarkdown(text)) return false;
  const b = structure(text);
  if (b.marked && b.lines.length >= 2) return true;
  if (b.lines.some((l) => l.kind === 'kv' || l.kind === 'log')) return true;
  return b.lines.length > 0 && scaleOf(stepsOf(b)) !== null;
}

/** "5 lines · 09:12 to 09:32", for a fold's summary. */
export function findingSummary(text: string): string {
  const b = structure(text);
  const sc = b.lines.length > 0 ? scaleOf(stepsOf(b)) : null;
  const parts: string[] = [];
  if (b.lines.length) parts.push(`${b.lines.length + 1} lines`);
  if (sc) parts.push(`${clock(sc.lo)} to ${clock(sc.hi)} UTC`);
  return parts.join(' · ');
}

/** The headline a host shows above a folded brief (the chat). */
export function findingLead(text: string): string {
  return structure(text).lead;
}
