// ScheduleTimeline.test.tsx — the calendar's rows, bars, now line, popover and
// override hand-off. No jsdom: rendered to a string for what shows, and the
// element tree expanded by hand for what a click does (see oncall.test.tsx).
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { TimelineView } from '../../api/nativeOnCall';
import { ScheduleTimeline, rowsOf, type ScheduleTimelineProps } from './ScheduleTimeline';
import { PERSON_COLORS, buildWindow } from './timeline';

type El = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; 'aria-label'?: string }>;
function expand(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!React.isValidElement(node)) return node;
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: unknown) => React.ReactNode)(el.props));
  // `Button` and `IconButton` are forwardRef components (specs/20261018-ui-overhaul): an object with a `render` function, not a function.
  const fwd = el.type as unknown as { $$typeof?: symbol; render?: (p: unknown, r: unknown) => React.ReactNode };
  if (fwd && typeof fwd === 'object' && fwd.$$typeof === Symbol.for('react.forward_ref') && fwd.render) return expand(fwd.render(el.props, null));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf((node as El).props?.children);
}
function find(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, pred, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    const el = node as El;
    if (pred(el)) out.push(el);
    find(el.props.children, pred, out);
  }
  return out;
}
const tree = (e: React.ReactElement): React.ReactNode => {
  const spy = jest
    .spyOn(React, 'useState')
    .mockImplementation(((init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, jest.fn()]) as never);
  try {
    return expand(e);
  } finally {
    spy.mockRestore();
  }
};
const html = (e: React.ReactElement): string => renderToStaticMarkup(e);
const click = (e: React.ReactElement, label: string): void => {
  const b = find(tree(e), (el) => el.type === 'button' && (textOf(el) === label || el.props['aria-label'] === label))[0];
  if (!b) throw new Error(`no "${label}" button`);
  b.props.onClick?.();
};

const ANN = { userId: 'u-ann', displayName: 'Ann Lee' };
const BO = { userId: 'u-bo', displayName: 'Bo Kim' };
const NOW = Date.parse('2026-10-14T12:00:00Z');
const win = buildWindow('2026-10-12', 7, 'UTC');

const DATA: TimelineView = {
  timeZone: 'UTC',
  from: '2026-10-12T00:00:00.000Z',
  to: '2026-10-19T00:00:00.000Z',
  final: [
    { start: '2026-10-12T00:00:00.000Z', end: '2026-10-14T09:00:00.000Z', ...ANN, source: 'layer' },
    { start: '2026-10-14T09:00:00.000Z', end: '2026-10-14T17:00:00.000Z', ...BO, source: 'override' },
    { start: '2026-10-14T17:00:00.000Z', end: '2026-10-16T00:00:00.000Z', ...ANN, source: 'layer' },
    { start: '2026-10-16T00:00:00.000Z', end: '2026-10-19T00:00:00.000Z', userId: null, displayName: null, source: 'gap' },
  ],
  layers: [
    { id: 'l1', name: 'Primary', segments: [{ start: '2026-10-12T00:00:00.000Z', end: '2026-10-16T00:00:00.000Z', ...ANN, source: 'layer' }] },
    { id: 'l2', name: 'Backup', segments: [{ start: '2026-10-13T00:00:00.000Z', end: '2026-10-19T00:00:00.000Z', ...BO, source: 'layer' }] },
  ],
  overrides: [{ start: '2026-10-14T09:00:00.000Z', end: '2026-10-14T17:00:00.000Z', ...BO, source: 'override' }],
};

function props(over: Partial<ScheduleTimelineProps> = {}): ScheduleTimelineProps {
  return {
    data: DATA,
    win,
    nowMs: NOW,
    viewerZone: 'UTC',
    canOverride: true,
    onOverride: jest.fn(),
    rangeDays: 7,
    onRange: jest.fn(),
    onPrev: jest.fn(),
    onNext: jest.fn(),
    onToday: jest.fn(),
    ...over,
  };
}

describe('ScheduleTimeline', () => {
  it('prints both day labels, the short one carrying the month for narrow screens', () => {
    const out = html(<ScheduleTimeline {...props()} />);
    expect(out).toContain('class="oc-tl-d-full">Monday 12<');
    expect(out).toContain('class="oc-tl-d-short">Mon 12 Oct<');
  });

  it('draws final, each layer and overrides as rows, with day and month headers', () => {
    expect(rowsOf(DATA).map((r) => r.label)).toEqual(['Final schedule', 'Primary', 'Backup', 'Overrides']);
    const out = html(<ScheduleTimeline {...props()} />);
    for (const t of ['Final schedule', 'Primary', 'Backup', 'Overrides', 'October', 'Monday 12', 'Sunday 18']) expect(out).toContain(t);
    expect(out.match(/data-testid="oc-tl-row"/g)).toHaveLength(4);
    expect(out.match(/data-testid="oc-bar"/g)).toHaveLength(4 + 1 + 1 + 1);
  });

  it('places a bar by its real time and gives the same person the same colour in every row', () => {
    const out = html(<ScheduleTimeline {...props()} />);
    // Bo's 09:00 to 17:00 override: a third of a day of seven
    expect(out).toContain('width:4.7619');
    // first to appear gets the first palette slot, in every row
    expect(out.split(`--oc-c:${PERSON_COLORS[0]}`).length - 1).toBe(3); // final x2, Primary x1
    expect(out.split(`--oc-c:${PERSON_COLORS[1]}`).length - 1).toBe(3); // Bo: final, Backup, Overrides
  });

  it('fades the past, keeps the present and future solid, and shows gaps dashed', () => {
    const out = html(<ScheduleTimeline {...props()} />);
    expect(out).toContain('oc-bar--past');
    expect(out).toContain('oc-bar--current');
    expect(out).toContain('oc-bar--future');
    expect(out).toContain('oc-bar--gap');
    expect(out).toContain('Nobody on call');
  });

  it('draws the red now line only when now is inside the window', () => {
    const inside = html(<ScheduleTimeline {...props()} />);
    expect(inside).toContain('data-testid="oc-tl-now"');
    expect(inside).toContain(`left:${(((2.5 * 24) / (7 * 24)) * 100).toString().slice(0, 6)}`);
    expect(html(<ScheduleTimeline {...props({ nowMs: Date.parse('2026-11-30T00:00:00Z') })} />)).not.toContain('oc-tl-now"');
  });

  it('a bar shows initials when narrow and the name when wide', () => {
    const out = html(<ScheduleTimeline {...props()} />);
    expect(out).toContain('>BK<'); // the 8-hour override
    expect(out).toContain('>Ann Lee<'); // the multi-day shift
  });

  it('opens a popover with who, from, to and the viewer time, and hands the window to Override', () => {
    const onOverride = jest.fn();
    // final row index 2: Ann 14 Oct 17:00 to 16 Oct 00:00, still ahead of now
    const p = props({ initialSelected: 'final:2', viewerZone: 'Asia/Tokyo', onOverride });
    const out = html(<ScheduleTimeline {...p} />);
    expect(out).toContain('data-testid="oc-pop"');
    expect(out).toContain('Ann Lee');
    expect(out).toContain('From');
    expect(out).toContain('Today, 14 October, 17:00');
    expect(out).toContain('your time: Thursday, 15 October, 02:00');
    click(<ScheduleTimeline {...p} />, 'Override');
    expect(onOverride).toHaveBeenCalledWith({ start: '2026-10-14T17:00', end: '2026-10-16T00:00' });
  });

  it('offers no Override button when the viewer cannot override, or the shift is over', () => {
    expect(html(<ScheduleTimeline {...props({ initialSelected: 'final:2', canOverride: false })} />)).not.toContain('>Override<');
    expect(html(<ScheduleTimeline {...props({ initialSelected: 'final:0', nowMs: Date.parse('2026-10-18T00:00:00Z') })} />)).not.toContain('>Override<');
  });

  it('wires prev, today, next and the range toggle', () => {
    const p = props();
    click(<ScheduleTimeline {...p} />, 'Previous');
    click(<ScheduleTimeline {...p} />, 'Today');
    click(<ScheduleTimeline {...p} />, 'Next');
    click(<ScheduleTimeline {...p} />, '2 weeks');
    expect(p.onPrev).toHaveBeenCalled();
    expect(p.onToday).toHaveBeenCalled();
    expect(p.onNext).toHaveBeenCalled();
    expect(p.onRange).toHaveBeenCalledWith(14);
    expect(html(<ScheduleTimeline {...p} />)).toContain('aria-pressed="true"');
  });

  it('describes every bar for a screen reader, with no raw id', () => {
    const out = html(<ScheduleTimeline {...props()} />);
    expect(out).toMatch(/aria-label="Ann Lee, Mon 12 Oct, 00:00 to Wed 14 Oct, 09:00"/);
    expect(out).not.toContain('u-ann');
  });
});
