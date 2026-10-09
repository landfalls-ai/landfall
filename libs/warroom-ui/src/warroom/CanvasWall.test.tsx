// CanvasWall protected lane — feature 20260903-101046 (US1, T021; research R6,
// data-model §10). String-rendered like every warroom-ui spec (no jsdom): the
// REAL @dnd-kit wall renders, so the handle/grip markers asserted here are the
// ones `SortableCard` actually injects, not a mock's idea of them. The cards
// are real `WidgetCard`s, the same consumer `CanvasPanel` hands the chrome to.
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasWall, NO_OP_CHROME, type WallItem } from './CanvasWall';
import { WidgetCard } from '../widgets/WidgetCard';
import type { WidgetVM } from '../widgets/types';
import { layoutKey, saveLayout } from './state/canvasLayout';
import { useCanvasLayout } from './hooks/useCanvasLayout';

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const SCOPE = 'shared';

const vm = (id: string): WidgetVM => ({ id, type: 'stat', title: `Card ${id}`, status: 'rendered', data: { value: 1 } });

const item = (id: string, protectedItem?: true): WallItem => ({
  id,
  ...(protectedItem ? { protected: true as const } : {}),
  render: (chrome) => <WidgetCard key={id} widget={vm(id)} chrome={chrome} />,
});

const HANDLE_MARKERS = ['wg-drag', 'aria-label="Drag to reorder"'];
const GRIP_MARKERS = ['wg-resize', 'aria-label="Resize card"'];

// 20260921-180000: the wall no longer owns the layout — its caller does, so that
// `CanvasPanel` and the wall can never hold two copies of it (a second instance
// froze at mount and made compact mode ignore a card the viewer had just resized).
// This host is what `CanvasPanel` does, minus everything else it does.
function WallHost({ items }: { items: WallItem[] }): React.ReactElement {
  const layout = useCanvasLayout(SLUG, INCIDENT, SCOPE);
  return <CanvasWall layout={layout} items={items} />;
}

const render = (items: WallItem[]): string => renderToStaticMarkup(<WallHost items={items} />);

const cardIndex = (html: string, id: string): number => {
  const i = html.indexOf(`data-widget-id="${id}"`);
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
};

/** The lane's markup: from its wrapper up to the first sortable card (the lane always precedes them). */
const laneSlice = (html: string, firstSortableId: string): string => {
  const start = html.indexOf('data-testid="wall-protected"');
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, cardIndex(html, firstSortableId));
};

beforeEach(() => {
  window.localStorage.clear();
});

describe('<CanvasWall> protected lane (T021)', () => {
  it('renders a protected item before every sortable item even when the saved order lists it last', () => {
    saveLayout(layoutKey(SLUG, INCIDENT, SCOPE), { v: 1, order: ['s2', 's1', 'gov'], size: {} });
    const html = render([item('s1'), item('s2'), item('gov', true)]);
    const gov = cardIndex(html, 'gov');
    expect(gov).toBeLessThan(cardIndex(html, 's1'));
    expect(gov).toBeLessThan(cardIndex(html, 's2'));
    // The saved order still applies to the sortable wall itself.
    expect(cardIndex(html, 's2')).toBeLessThan(cardIndex(html, 's1'));
    // The lane is a full-width flex item so it sits above the wall, not beside a card.
    expect(html).toContain('data-testid="wall-protected"');
    expect(html).toMatch(/data-testid="wall-protected" style="flex-basis:100%"/);
  });

  it('gives a protected item no drag handle and no resize grip, while sortable cards keep both', () => {
    const html = render([item('gov', true), item('s1')]);
    const lane = laneSlice(html, 's1');
    expect(lane).toContain('data-widget-id="gov"');
    for (const marker of [...HANDLE_MARKERS, ...GRIP_MARKERS]) expect(lane).not.toContain(marker);
    const wall = html.slice(cardIndex(html, 's1'));
    for (const marker of [...HANDLE_MARKERS, ...GRIP_MARKERS]) expect(wall).toContain(marker);
  });

  it('keeps two protected items in the order given, regardless of a saved order', () => {
    saveLayout(layoutKey(SLUG, INCIDENT, SCOPE), { v: 1, order: ['p2', 'p1'], size: {} });
    const html = render([item('p1', true), item('p2', true), item('s1')]);
    expect(cardIndex(html, 'p1')).toBeLessThan(cardIndex(html, 'p2'));
    expect(cardIndex(html, 'p2')).toBeLessThan(cardIndex(html, 's1'));
    const lane = laneSlice(html, 's1');
    expect(lane).toContain('data-widget-id="p1"');
    expect(lane).toContain('data-widget-id="p2"');
    for (const marker of [...HANDLE_MARKERS, ...GRIP_MARKERS]) expect(lane).not.toContain(marker);
  });

  it('renders no lane wrapper when nothing is protected (existing walls unchanged)', () => {
    const html = render([item('s1'), item('s2')]);
    expect(html).not.toContain('wall-protected');
    expect(html.startsWith('<div class="wr-wall">')).toBe(true);
  });

  it('NO_OP_CHROME has no handle and no grip', () => {
    expect(NO_OP_CHROME.handle).toBeUndefined();
    expect(NO_OP_CHROME.grip).toBeNull();
    expect(NO_OP_CHROME.card.style).toEqual({});
  });
});
