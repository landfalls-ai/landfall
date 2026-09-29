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

// Layout effects run before paint in a browser; on a server there is nothing
// to measure, and React warns about useLayoutEffect there.
const useIsoLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/** The plot's width in pixels, kept current as the panel resizes. */
function usePlotWidth(ref: React.RefObject<HTMLElement>): number {
  const [width, setWidth] = React.useState(520);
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

/** Text width in the plot's own font, so labels are placed where they will
 * actually be drawn. Falls back to an estimate outside a browser. */
function useTextMeasure(ref: React.RefObject<HTMLElement>): Measure {
  const [measure, setMeasure] = React.useState<Measure>(() => estimate);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof document === 'undefined') return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = document.createElement('canvas').getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    const family = getComputedStyle(el).fontFamily;
    const cache = new Map<string, number>();
    const c = ctx;
    setMeasure(() => (text: string, px: number) => {
      const key = px + '|' + text;
      let w = cache.get(key);
      if (w == null) {
        c.font = `${px}px ${family}`;
        w = c.measureText(text).width;
        cache.set(key, w);
      }
      return w;
    });
  }, [ref]);
  return measure;
}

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
  const plotRef = React.useRef<HTMLDivElement>(null);
  const width = usePlotWidth(plotRef);
  const measure = useTextMeasure(plotRef);
  const timed = React.useMemo(() => steps.filter((s) => s.events.length > 0), [steps]);
  const shown = React.useMemo(() => (all ? timed : timed.slice(0, MAX_LANES)), [all, timed]);
  const L = React.useMemo(() => layoutStrip({ steps: shown, scale, width, active, measure }), [shown, scale, width, active, measure]);
  const x = (t: number) => L.x0 + (pos(scale, t) / 100) * (L.x1 - L.x0);
  const S = STRIP;
  return (
    <div className="ft-strip" data-testid="finding-timeline" aria-label="When it happened, UTC">
      <div className="ft-strip-h">
        <span>When it happened, UTC</span>
        <span className="ft-strip-r">
          {clock(scale.lo)} to {clock(scale.hi)}
        </span>
      </div>
      <div className="ft-strip-g">
        <div className="ft-labels">
          {L.lanes.map((lane) => {
            const s = shown.find((st) => st.index === lane.index)!;
            const times = lane.marks.map((m) => m.title).join('; ');
            return (
              <button
                key={lane.index}
                type="button"
                className={`ft-lab${lane.index === active ? ' ft-on' : ''}`}
                style={{ height: lane.h, paddingTop: lane.tracks[0] - lane.top - 11 }}
                data-lane={lane.index}
                title={`Go to line ${lane.index + 1}`}
                aria-label={`Line ${lane.index + 1}, ${s.name}: ${times}`}
                onClick={() => onLane(lane.index)}
              >
                <span className={`ft-num${s.tone ? ' ft-t-' + s.tone : ''}`}>{lane.index + 1}</span>
                <span className="ft-nm">{s.name}</span>
              </button>
            );
          })}
        </div>
        <div className="ft-plot" ref={plotRef}>
          <svg className="ft-svg" width={L.width} height={L.height} viewBox={`0 0 ${L.width} ${L.height}`} aria-hidden="true" data-width={L.width}>
            {L.ticks.map((t) => (
              <line key={'g' + t.t} className="ft-gl" x1={t.x} x2={t.x} y1={0} y2={L.axisY} data-t={t.t} />
            ))}
            {hover ? (
              hover.b != null ? (
                <rect className="ft-hv" x={x(hover.a)} y={0} width={Math.max(1, x(hover.b) - x(hover.a))} height={L.axisY} />
              ) : (
                <line className="ft-hv" x1={x(hover.a)} x2={x(hover.a)} y1={0} y2={L.axisY} />
              )
            ) : null}
            {L.lanes.map((lane) => (
              <g
                key={lane.index}
                className={`ft-lane${lane.tone ? ' ft-t-' + lane.tone : ''}${lane.index === active ? ' ft-on' : ''}`}
                data-lane={lane.index}
                onClick={() => onLane(lane.index)}
              >
                <rect className="ft-hit" x={0} y={lane.top} width={L.width} height={lane.h} />
                {lane.tracks.map((cy) => (
                  <line key={cy} className="ft-guide" x1={0} x2={L.width} y1={cy} y2={cy} />
                ))}
                {lane.index === active
                  ? lane.marks.map((m, i) => {
                      const mx = m.kind === 'dot' ? m.x : m.x1;
                      return <line key={'d' + i} className="ft-drop" x1={mx} x2={mx} y1={m.cy + (m.kind === 'dot' ? S.dotR : m.h / 2)} y2={L.axisY} />;
                    })
                  : null}
                {lane.marks.map((m, i) =>
                  m.kind !== 'span' ? null : m.short ? (
                    // Too short for a bar: a bracket |-| that cannot be mistaken for a moment.
                    <g key={'s' + i} className="ft-brk" data-a={m.a} data-b={m.b}>
                      <title>{m.title}</title>
                      <rect className="ft-bar" x={m.x1} y={m.cy - 1.5} width={m.x2 - m.x1} height={3} data-a={m.a} data-b={m.b} />
                      <line x1={m.x1} x2={m.x1} y1={m.cy - m.h / 2} y2={m.cy + m.h / 2} />
                      <line x1={m.x2} x2={m.x2} y1={m.cy - m.h / 2} y2={m.cy + m.h / 2} />
                    </g>
                  ) : (
                    <rect key={'s' + i} className="ft-bar" x={m.x1} y={m.cy - m.h / 2} width={m.x2 - m.x1} height={m.h} rx={Math.min(m.h, m.x2 - m.x1) / 2} data-a={m.a} data-b={m.b}>
                      <title>{m.title}</title>
                    </rect>
                  ),
                )}
                {lane.marks.map((m, i) =>
                  m.kind === 'dot' ? (
                    <circle key={'c' + i} className="ft-dotm" cx={m.x} cy={m.cy} r={S.dotR} data-t={m.t}>
                      <title>{m.title}</title>
                    </circle>
                  ) : null,
                )}
                {lane.marks.map((m, i) =>
                  m.label ? (
                    <text key={'l' + i} className={`ft-lbl${m.label.inside ? ' ft-lbl--in' : ''}`} x={m.label.x} y={m.label.y + m.label.h / 2} dominantBaseline="central">
                      {m.label.text}
                    </text>
                  ) : null,
                )}
              </g>
            ))}
            <line className="ft-base" x1={0} x2={L.width} y1={L.axisY} y2={L.axisY} />
            {L.ticks.map((t) => (
              <g key={'t' + t.t} className="ft-tick">
                <line x1={t.x} x2={t.x} y1={L.axisY} y2={L.axisY + 4} />
                {t.label ? (
                  <text x={t.label.x} y={t.label.y + t.label.h / 2} dominantBaseline="central">
                    {t.label.text}
                  </text>
                ) : null}
              </g>
            ))}
            {L.cursor ? (
              <g className="ft-cursor">
                <line x1={L.cursor.x} x2={L.cursor.x} y1={0} y2={L.cursor.label.y} />
                <rect x={L.cursor.label.x} y={L.cursor.label.y} width={L.cursor.label.w} height={L.cursor.label.h} rx={3} />
                <text x={L.cursor.label.x + L.cursor.label.w / 2} y={L.cursor.label.y + L.cursor.label.h / 2} textAnchor="middle" dominantBaseline="central">
                  {L.cursor.label.text}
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
