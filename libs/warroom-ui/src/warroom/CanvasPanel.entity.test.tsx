// CanvasPanel entity attributes — feature 20260921-112107 (T017). String
// rendered: cards carry `data-entity` from the VM, and a card without an entity
// carries none. The dimming itself is driven by hover state the string render
// cannot exercise; the Playwright walkthrough covers it.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CanvasPanel } from './CanvasPanel';
import { WidgetCard } from '../widgets/WidgetCard';
import type { WidgetVM } from '../widgets/types';

const vm = (id: string, entity?: WidgetVM['entity']): WidgetVM => ({ id, type: 'stat', title: id, status: 'rendered', data: { value: 1 }, ...(entity ? { entity } : {}) });

describe('entity on the card (feature 20260921-112107)', () => {
  it('a card carries its entity key, or nothing', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={vm('a', { kind: 'cloudfront_distribution', id: 'E1' })} />)).toContain('data-entity="cloudfront_distribution:E1"');
    expect(renderToStaticMarkup(<WidgetCard widget={vm('b')} />)).not.toContain('data-entity');
  });
  it('a dimmed card carries the class', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={vm('a')} dimmed />)).toContain('wg-card--dimmed');
  });
  it('the panel renders every card with its own entity attribute', () => {
    const qc = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CanvasPanel slug="acme" incident="inc" widgets={[vm('a', { kind: 'log_group', id: '/x' }), vm('b')]} events={[]} investigation="running" onStart={() => undefined} />
      </QueryClientProvider>,
    );
    expect(html).toContain('data-entity="log_group:/x"');
    expect((html.match(/data-entity=/g) ?? []).length).toBe(1);
    expect(html).not.toContain('wg-card--dimmed');
  });
});
