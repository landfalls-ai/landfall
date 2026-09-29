// FindingText — a finding shown as a brief with a linked timeline (spec
// 20260929-230000-finding-text-timeline; the operator chose variant 1 of the
// design page on 2026-09-29: a pinned timeline over the brief, lanes coloured
// from each line's words, one component everywhere a finding is read).
//
// The brief: the first sentence as a headline, one numbered line per point
// ("Label: value" as a labelled row, quoted log lines as log blocks), sources
// as chips, every token marked (Tokens.tsx). The timeline, when the text has
// two distinct times or a span: one numbered lane per line on a shared axis,
// pinned at the top of this item while it is on screen. The line crossing
// about 40% of the visible height is "being read": its lane is at full
// strength, a cursor marks its first time. Clicking a lane brings its line
// there; hovering a time in the text shades it on the axis.
//
// Renders complete without interaction: nothing touches the DOM until an
// effect runs, so a string render (tests, a static export) shows everything
// but the reading highlight.
import React from 'react';

import { LogLine, Marked } from './Tokens';
import { clock, duration, MAX_LANES, pos, scaleOf, stepsOf, type Scale, type Step } from './lanes';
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

function Lane({ step, scale, labelled }: { step: Step; scale: Scale; labelled: boolean }): React.ReactElement {
  return (
    <div className={`ft-ln${labelled ? ' ft-ln--tall' : ''}${step.tone ? ' ft-t-' + step.tone : ''}`}>
      {scale.ticks.map((t) => (
        <i key={t} className="ft-grid" style={{ left: `${pos(scale, t)}%` }} />
      ))}
      {step.events.map((e, i) =>
        e.b != null ? (
          <React.Fragment key={i}>
            <span className="ft-span" style={{ left: `${pos(scale, e.a)}%`, width: `${Math.max(0.9, pos(scale, e.b) - pos(scale, e.a))}%` }} title={`${e.text} (${duration(e.a, e.b)})`}>
              {!labelled && pos(scale, e.b) - pos(scale, e.a) > 14 ? <em>{duration(e.a, e.b)}</em> : null}
            </span>
            {labelled && e.label ? (
              <span className="ft-evl ft-evl--below" style={{ left: `${pos(scale, e.a)}%` }}>
                {e.label} · {duration(e.a, e.b)}
              </span>
            ) : null}
          </React.Fragment>
        ) : (
          <React.Fragment key={i}>
            <span className="ft-dot" style={{ left: `${pos(scale, e.a)}%` }} title={e.text} />
            {labelled && e.label ? (
              <span className={`ft-evl ft-evl--above${pos(scale, e.a) > 70 ? ' ft-evl--end' : ''}`} style={{ left: `${pos(scale, e.a)}%` }}>
                {e.label}
              </span>
            ) : null}
          </React.Fragment>
        ),
      )}
    </div>
  );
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
  const timed = steps.filter((s) => s.events.length > 0);
  const shown = all ? timed : timed.slice(0, MAX_LANES);
  const labelled = timed.length === 1;
  const cur = active >= 0 ? steps[active] : undefined;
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
          {shown.map((s) => (
            <button
              key={s.index}
              type="button"
              className={`ft-lab${labelled ? ' ft-lab--tall' : ''}${s.index === active ? ' ft-on' : ''}`}
              data-lane={s.index}
              title={`Go to line ${s.index + 1}`}
              onClick={() => onLane(s.index)}
            >
              <span className={`ft-num${s.tone ? ' ft-t-' + s.tone : ''}`}>{s.index + 1}</span>
              <span className="ft-nm">{s.name}</span>
            </button>
          ))}
          {!all && timed.length > MAX_LANES ? (
            <button type="button" className="ft-lab ft-more" onClick={() => setAll(true)}>
              +{timed.length - MAX_LANES} more
            </button>
          ) : null}
        </div>
        <div className="ft-plot">
          {shown.map((s) => (
            <div key={s.index} className={`ft-lane-row${s.index === active ? ' ft-on' : ''}`} onClick={() => onLane(s.index)} data-lane={s.index}>
              <Lane step={s} scale={scale} labelled={labelled} />
            </div>
          ))}
          {!all && timed.length > MAX_LANES ? <div className="ft-lane-row ft-lane-row--more" /> : null}
          {cur && cur.first != null ? (
            <div className="ft-cursor" style={{ left: `${pos(scale, cur.first)}%` }} aria-hidden="true">
              <b>{clock(cur.first, true)}</b>
            </div>
          ) : null}
          {hover ? (
            <div
              className="ft-hover"
              aria-hidden="true"
              style={{ left: `${pos(scale, hover.a)}%`, width: hover.b != null ? `${Math.max(0, pos(scale, hover.b) - pos(scale, hover.a))}%` : 0 }}
            />
          ) : null}
        </div>
      </div>
      <div className="ft-strip-g">
        <span />
        <div className="ft-axis" aria-hidden="true">
          {scale.ticks.map((t) => (
            <span key={t} style={{ left: `${pos(scale, t)}%` }}>
              {clock(t)}
            </span>
          ))}
        </div>
      </div>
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
