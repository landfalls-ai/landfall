// CanvasPanel — feature 20260921-092354 (T025/T032). String-rendered like the
// rest of warroom-ui (no jsdom), so the assertions are about what the panel
// PUTS ON THE PAGE for a given state: every widget card carries one ⋯ menu,
// the status and remediation cards are never hidden, a hidden id leaves the
// wall and the `hidden (n)` control appears, and the info view renders inside
// the split row. Interactions run in the Playwright walkthrough.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CanvasPanel } from './CanvasPanel';
import type { WidgetVM } from '../widgets/types';
import { hiddenKey, saveHidden } from './state/canvasHidden';
import { STATUS_WIDGET_ID } from '../widgets/statusOverlay';
import { REMEDIATION_WIDGET_ID } from './suggestions';

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const vm = (id: string, title = `Card ${id}`): WidgetVM => ({ id, type: 'stat', title, status: 'rendered', data: { value: 1 } });

function render(widgets: WidgetVM[]): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <CanvasPanel slug={SLUG} incident={INCIDENT} widgets={widgets} events={[]} investigation="running" onStart={() => undefined} />
    </QueryClientProvider>,
  );
}

beforeEach(() => window.localStorage.clear());

describe('<CanvasPanel> widget menus and hidden set', () => {
  it('every widget card carries exactly one ⋯ menu trigger and no legacy action row', () => {
    const html = render([vm('a'), vm('b')]);
    expect((html.match(/data-widget-menu="/g) ?? []).length).toBe(2);
    expect(html).not.toContain('wg-actions');
    expect(html).not.toContain('⤢ expand');
  });

  it('a hidden widget leaves the wall and the hidden control counts it', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: ['b'] });
    const html = render([vm('a'), vm('b', 'Latency p99')]);
    expect(html).toContain('data-widget-id="a"');
    expect(html).not.toContain('data-widget-id="b"');
    expect(html).toContain('data-testid="hidden-control"');
    expect(html).toContain('data-hidden-count="1"');
    expect(html).toContain('1 hidden widget');
  });

  it('no hidden control when nothing is hidden', () => {
    expect(render([vm('a')])).not.toContain('data-testid="hidden-control"');
  });

  it('the status and remediation cards ignore a saved hidden entry (FR-025)', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: [STATUS_WIDGET_ID, REMEDIATION_WIDGET_ID, 'x'] });
    const html = render([
      { ...vm(STATUS_WIDGET_ID, 'Investigation status'), type: 'logView', data: { lines: [] } },
      { ...vm(REMEDIATION_WIDGET_ID, 'Remediation'), type: 'logView', data: { lines: [] } },
      vm('x'),
    ]);
    expect(html).toContain(`data-widget-id="${STATUS_WIDGET_ID}"`);
    expect(html).toContain(`data-widget-id="${REMEDIATION_WIDGET_ID}"`);
    expect(html).not.toContain('data-widget-id="x"');
    expect(html).toContain('data-hidden-count="1"');
  });

  it('the wall sits inside the split row that hosts the docked info panel', () => {
    const html = render([vm('a')]);
    expect(html).toContain('class="wr-canvas-split"');
    expect(html).toContain('class="wr-wall-col"');
    expect(html).not.toContain('ds-sidepanel'); // closed at rest
  });
});
