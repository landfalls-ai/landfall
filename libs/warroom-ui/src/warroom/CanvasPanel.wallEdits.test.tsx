// CanvasPanel.wallEdits.test.tsx: feature 20260921-190000 (shared canvas
// wall), research.md R15. Hiding, showing, pinning and unpinning a card are
// edits to the viewer's wall: a viewer who had never touched it owns it from
// then on, so the next share is offered rather than applied over it. The
// panel does that by calling `cardLayout.noteCurated()` from five handlers,
// and deleting any one of those calls used to leave every suite green.
//
// No jsdom in this repo, so nothing here can click. Instead the design
// system's `Menu` is wrapped (it still renders exactly as before) to keep the
// `items` each menu was built with. Selecting an item runs the same
// `onSelect` a click or a keypress would: the real card ⋯ menu, the real
// ⋯ canvas options menu (T039: it holds the hidden widgets), the real CanvasPanel handler behind each.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MenuItemSpec } from '../ds';
import { CanvasPanel, type SubInvestigation } from './CanvasPanel';
import type { WidgetVM } from '../widgets/types';
import type { IncidentEvent } from '../api/incidents';
import { hiddenKey, loadHidden, saveHidden } from './state/canvasHidden';
import { adoptionKey, saveAdoption, type LayoutAdoption } from './state/layoutAdoption';

interface CapturedMenu {
  label: string;
  triggerLabel?: string;
  items: MenuItemSpec[];
}
const mockMenus: CapturedMenu[] = [];

jest.mock('../ds', () => {
  const actual = jest.requireActual<typeof import('../ds')>('../ds');
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Menu: (props: React.ComponentProps<typeof actual.Menu>) => {
      mockMenus.push({ label: props.label, triggerLabel: props.triggerLabel, items: props.items });
      return createElement(actual.Menu, props);
    },
  };
});

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const vm = (id: string, extra: Partial<WidgetVM> = {}): WidgetVM => ({ id, type: 'stat', title: `Card ${id}`, status: 'rendered', data: { value: 1 }, ...extra });
const own = (seq: number): LayoutAdoption => ({ v: 1, state: 'own', seq });
const following = (seq: number): LayoutAdoption => ({ v: 1, state: 'following', seq });

function shareBy(displayName: string, seq: number, scope = 'shared'): IncidentEvent {
  return { seq, type: 'canvas.layout.saved', payload: { scope, layout: { v: 1, order: ['b', 'a'], size: {} }, displayName } };
}

function renderPanel(props: Partial<React.ComponentProps<typeof CanvasPanel>> = {}): string {
  mockMenus.length = 0;
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasPanel slug={SLUG} incident={INCIDENT} widgets={[vm('a'), vm('b')]} events={[]} investigation="running" onStart={() => undefined} {...props} />
    </QueryClientProvider>,
  );
}

/** Select one item of one menu from the last render, the way a click would. */
function select(menu: string, item: string): void {
  const found = mockMenus.find((m) => m.triggerLabel === menu || m.label === menu);
  if (!found) throw new Error(`no menu "${menu}" in: ${mockMenus.map((m) => m.triggerLabel ?? m.label).join(', ')}`);
  const entry = found.items.find((i) => i.label === item);
  if (!entry) throw new Error(`no "${item}" in "${menu}": ${found.items.map((i) => String(i.label)).join(', ')}`);
  entry.onSelect();
}

function storedAdoption(scope = 'shared'): unknown {
  const raw = window.localStorage.getItem(adoptionKey(SLUG, INCIDENT, scope));
  return raw === null ? null : JSON.parse(raw);
}

beforeEach(() => window.localStorage.clear());

describe('<CanvasPanel> hiding and showing cards on an untouched wall', () => {
  it("Hide from a card's ⋯ menu makes the wall the viewer's own, and the next share is offered", () => {
    renderPanel();
    select('Actions for Card a', 'Hide');
    expect(storedAdoption()).toEqual(own(-1));
    expect(loadHidden(hiddenKey(SLUG, INCIDENT, 'shared')).ids).toEqual(['a']);

    const html = renderPanel({ events: [shareBy('Maya', 12)] });
    expect(html).toContain('wr-layout-offer');
    expect(html).toContain('Maya shared a new arrangement.');
  });

  it('Show on one hidden card does the same', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: ['b'] });
    renderPanel();
    select('Canvas options', 'Show Card b');
    expect(storedAdoption()).toEqual(own(-1));
    expect(loadHidden(hiddenKey(SLUG, INCIDENT, 'shared')).ids).toEqual([]);
  });

  it('Show all does the same', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: ['a', 'b'] });
    renderPanel();
    select('Canvas options', 'Show all 2 hidden widgets');
    expect(storedAdoption()).toEqual(own(-1));
    expect(loadHidden(hiddenKey(SLUG, INCIDENT, 'shared')).ids).toEqual([]);
  });

  it('a wall nobody touched gets no offer, so the checks above are about the edit', () => {
    expect(renderPanel({ events: [shareBy('Maya', 12)] })).not.toContain('wr-layout-offer');
    expect(storedAdoption()).toBeNull();
  });
});

describe('<CanvasPanel> pinning and unpinning on an untouched wall', () => {
  it('Unpin from canvas on a pinned card makes the shared wall the viewer\'s own', () => {
    const onUnpin = jest.fn();
    renderPanel({ pinnedWidgets: [vm('p', { sourceSeq: 3, pinned: true })], onUnpin });
    select('Actions for Card p', 'Unpin from canvas');
    expect(onUnpin).toHaveBeenCalledWith(3);
    expect(storedAdoption()).toEqual(own(-1));
  });

  // The ⋯ menu offers Pin only on a teammate's sub-investigation, and the
  // edit is recorded against the wall on screen, which is that one.
  it("Pin to canvas on a teammate's sub-investigation card makes that wall the viewer's own", () => {
    const onPin = jest.fn();
    const sub: SubInvestigation = { humanActorId: 'h-ravi', displayName: 'Ravi', widgets: [vm('e', { sourceSeq: 4 })], trail: [], artifacts: [] };
    renderPanel({ sub, onPin });
    select('Actions for Card e', 'Pin to canvas');
    expect(onPin).toHaveBeenCalledWith(4);
    expect(storedAdoption('sub:h-ravi')).toEqual(own(-1));
  });
});

describe('<CanvasPanel> the same edits by a viewer following a share', () => {
  it('Hide leaves them following: a share never touches the hidden set', () => {
    saveAdoption(adoptionKey(SLUG, INCIDENT, 'shared'), following(12));
    renderPanel({ events: [shareBy('Maya', 12)] });
    select('Actions for Card a', 'Hide');
    expect(storedAdoption()).toEqual(following(12));
  });

  it('Unpin leaves them following too', () => {
    saveAdoption(adoptionKey(SLUG, INCIDENT, 'shared'), following(12));
    renderPanel({ events: [shareBy('Maya', 12)], pinnedWidgets: [vm('p', { sourceSeq: 3, pinned: true })], onUnpin: () => undefined });
    select('Actions for Card p', 'Unpin from canvas');
    expect(storedAdoption()).toEqual(following(12));
  });
});

// landfalls-ai/landfall#2408: pinning is a `widget.pinned` event on the shared timeline, a write.
// A viewer keeps the edits that are theirs alone (hide, show, move) and loses the ones that are
// the room's.
describe('<CanvasPanel> pin and unpin for a viewer who may not write', () => {
  const labelsOf = (menu: string): string[] => (mockMenus.find((m) => m.triggerLabel === menu || m.label === menu)?.items ?? []).map((i) => String(i.label));

  it('offers no Unpin from canvas on a pinned card, and still offers Hide', () => {
    renderPanel({ pinnedWidgets: [vm('p', { sourceSeq: 3, pinned: true })], onUnpin: jest.fn(), onPin: jest.fn(), readOnly: true });
    expect(labelsOf('Actions for Card p')).not.toContain('Unpin from canvas');
    expect(labelsOf('Actions for Card p')).toContain('Hide');
  });

  it("offers no Pin to canvas on a teammate's card", () => {
    const sub: SubInvestigation = { humanActorId: 'h-ravi', displayName: 'Ravi', widgets: [vm('e', { sourceSeq: 4 })], trail: [], artifacts: [] };
    renderPanel({ sub, onPin: jest.fn(), onUnpin: jest.fn(), readOnly: true });
    expect(labelsOf('Actions for Card e')).not.toContain('Pin to canvas');
    expect(labelsOf('Actions for Card e')).toContain('Hide');
  });

  it('a member who may write is offered both, so the two cases above mean something', () => {
    renderPanel({ pinnedWidgets: [vm('p', { sourceSeq: 3, pinned: true })], onUnpin: jest.fn(), readOnly: false });
    expect(labelsOf('Actions for Card p')).toContain('Unpin from canvas');
    const sub: SubInvestigation = { humanActorId: 'h-ravi', displayName: 'Ravi', widgets: [vm('e', { sourceSeq: 4 })], trail: [], artifacts: [] };
    renderPanel({ sub, onPin: jest.fn(), readOnly: false });
    expect(labelsOf('Actions for Card e')).toContain('Pin to canvas');
  });
});
