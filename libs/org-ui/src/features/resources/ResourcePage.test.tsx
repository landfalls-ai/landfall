// ResourcePage — feature 20260921-112107 (T012). String-rendered with a
// pre-seeded query cache (no network): the sections, their rows, and the links
// each row carries.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ResourcePage } from './ResourcePage';
import type { ResourcePageView } from '../../api/resources';

const inc = (n: number, id: string): ResourcePageView['triggered'][number] => ({ id, number: n, displayId: `Acme ${n}`, title: `Incident ${n}`, status: 'investigating', severity: 'sev2', createdAt: '2026-09-21T09:00:00.000Z' });
const view: ResourcePageView = {
  entity: { kind: 'cloudfront_distribution', id: 'E123ABC' },
  key: 'cloudfront_distribution:E123ABC',
  architecture: { id: 'el1', elementType: 'external_dependency', title: 'CloudFront (checkout)', summary: 'the CDN', confidence: 'established' },
  triggered: [inc(42, 'i42')],
  widgets: [{ incident: inc(41, 'i41'), widgets: [{ widgetId: 'w-5xx', title: '5xx rate', type: 'chart', builtAt: '2026-09-21T09:01:00.000Z' }] }],
  totals: { triggered: 3, widgets: 1 },
};

function render(key: string | null, data?: ResourcePageView): string {
  const qc = new QueryClient();
  if (key && data) qc.setQueryData(['resource-page', 'acme', key], data);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ResourcePage slug="acme" resourceKey={key} />
    </QueryClientProvider>,
  );
}

describe('<ResourcePage>', () => {
  it('explains itself without a key', () => {
    const html = render(null);
    expect(html).toContain('reached from an entity');
    expect(html).not.toContain('data-rp-section');
  });

  it('renders the entity, the architecture match, both incident sections, the widget link and the overflow count', () => {
    const html = render(view.key, view);
    expect(html).toContain('data-entity-key="cloudfront_distribution:E123ABC"');
    expect(html).toContain('data-rp-section="architecture"');
    expect(html).toContain('CloudFront (checkout)');
    expect(html).toContain('data-rp-section="triggered"');
    expect(html).toContain('Acme 42');
    expect(html).toContain('and 2 more');
    expect(html).toContain('data-rp-section="widgets"');
    expect(html).toContain('data-widget="w-5xx"');
    expect(html).toMatch(/warroom=1&amp;slug=acme&amp;incident=i41&amp;widget=w-5xx/);
    expect(html).toContain('Search the Company second brain for E123ABC');
  });

  it('shows empty lines when nothing referenced the entity', () => {
    const empty: ResourcePageView = { ...view, architecture: null, triggered: [], widgets: [], totals: { triggered: 0, widgets: 0 } };
    const html = render(view.key, empty);
    expect(html).not.toContain('data-rp-section="architecture"');
    expect(html).toContain('No incident was triggered about this entity.');
    expect(html).toContain('No widget has read this entity yet.');
  });
});
