// CanvasPanel, where its ⋯ menu lives (specs/20261018-ui-overhaul, Phase 2 review fixes).
//
// With no toolbar to sit beside, a phone's tab strip would be a row holding only the menu, so the menu
// goes to the pane switch's More and the row is empty (the strip hides an empty slim row). A wider room,
// and a phone with a toolbar, keep it in the strip.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CanvasPanel, canvasMenuPlacement } from './CanvasPanel';
import { useWarroomStore } from './state/warroomStore';
import type { WidgetVM } from '../widgets/types';

// A static render reads zustand's INITIAL state, so a width the test sets would never be seen. Read the live one.
jest.mock('./state/warroomStore', () => {
  const actual = jest.requireActual('./state/warroomStore');
  const live = (selector: (s: unknown) => unknown = (s) => s): unknown => selector(actual.useWarroomStore.getState());
  return { ...actual, useWarroomStore: Object.assign(live, actual.useWarroomStore) };
});

const vm = (id: string): WidgetVM => ({ id, type: 'stat', title: `Card ${id}`, status: 'rendered', data: { value: 1 } });

beforeEach(() => window.localStorage.clear());
afterEach(() => useWarroomStore.setState({ roomWidth: 0 }));

function renderIn(roomWidth: number, { toolbarShown, withToolbar = true }: { toolbarShown?: boolean; withToolbar?: boolean } = {}): string {
  useWarroomStore.setState({ roomWidth });
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasPanel
        slug="acme"
        incident="inc-1"
        widgets={[vm('a')]}
        events={[]}
        investigation="running"
        onStart={() => undefined}
        toolbar={withToolbar ? <span data-testid="the-toolbar" /> : null}
        toolbarShown={toolbarShown}
      />
    </QueryClientProvider>,
  );
}

describe('canvasMenuPlacement', () => {
  it('is the strip, except for a one-pane room whose toolbar draws nothing', () => {
    expect(canvasMenuPlacement({ onePane: true, toolbarShown: false })).toBe('more');
    expect(canvasMenuPlacement({ onePane: true, toolbarShown: true })).toBe('strip');
    expect(canvasMenuPlacement({ onePane: false, toolbarShown: false })).toBe('strip');
    expect(canvasMenuPlacement({ onePane: false, toolbarShown: true })).toBe('strip');
  });
});

describe('<CanvasPanel> the canvas menu on a phone', () => {
  it('with no toolbar, leaves the strip empty and the menu to the pane switch', () => {
    const html = renderIn(390, { toolbarShown: false, withToolbar: false });
    expect(html).toContain('data-testid="subtabs-slim"');
    expect(html).toMatch(/<span class="wr-subtab-trailing"><\/span>/);
    expect(html).not.toContain('data-testid="canvas-menu"');
    expect(html).not.toContain('aria-label="Canvas options"');
  });

  it('with a toolbar, keeps the menu beside it in the strip', () => {
    const html = renderIn(390, { toolbarShown: true });
    expect(html).toContain('data-testid="the-toolbar"');
    expect(html).toContain('data-testid="canvas-menu"');
    expect(html.indexOf('data-testid="the-toolbar"')).toBeLessThan(html.indexOf('data-testid="canvas-menu"'));
  });

  it('does not move the menu unless the page says the toolbar draws nothing', () => {
    expect(renderIn(390, { withToolbar: false })).toContain('data-testid="canvas-menu"');
  });

  it('on a wide room keeps the menu in the strip even with no toolbar', () => {
    const html = renderIn(1200, { toolbarShown: false, withToolbar: false });
    expect(html).toContain('data-testid="canvas-menu"');
    expect(html).toContain('<nav class="wr-subtabs"');
  });

  it('an unmeasured room is not a phone', () => {
    expect(renderIn(0, { toolbarShown: false, withToolbar: false })).toContain('data-testid="canvas-menu"');
  });
});
