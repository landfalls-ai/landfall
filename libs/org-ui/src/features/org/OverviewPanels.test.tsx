// OverviewPanels: server-rendered with the query cache seeded (the same way the
// settings page test does), so no network and no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OverviewPanels } from './OverviewPanels';

const SLUG = 'acme';

function render(seed: (c: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <OverviewPanels slug={SLUG} />
    </QueryClientProvider>,
  );
}

describe('OverviewPanels', () => {
  it('shows open and settled incidents, leading improvements and what was learned', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [
          { id: 'i1', title: 'Checkout errors', status: 'investigating', severity: 'SEV-1', createdAt: new Date().toISOString() },
          { id: 'i2', title: 'Old cache stampede', status: 'resolved', severity: 'SEV-2', createdAt: '2026-09-01T00:00:00Z' },
        ],
        improvements: [
          { id: 'm1', title: 'Add a connection-limit alarm', kind: 'detect', priority: 'p1', status: 'open', createdAt: '2026-10-01T00:00:00Z' },
        ],
        memory: [
          { id: 'e1', title: 'shop-db saturates at 150 connections', summary: 'Seen in three incidents.', status: 'active', maturity: 'established', corroborations: 3, kind: 'lesson', updatedAt: '2026-10-02T00:00:00Z' },
        ],
      });
    });
    expect(html).toContain('Happening now');
    expect(html).toContain('Checkout errors');
    expect(html).toContain('Recently settled');
    expect(html).toContain('Old cache stampede');
    expect(html).toContain('Add a connection-limit alarm');
    expect(html).toContain('Priority 1');
    expect(html).toContain('shop-db saturates at 150 connections');
    expect(html).toContain('1</b> thing known');
  });

  it('says so plainly when there is nothing yet', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], { metrics: null, unavailable: [], incidents: [], improvements: [], memory: [] });
    });
    expect(html).toContain('Nothing open.');
    expect(html).toContain('No settled incidents yet');
    expect(html).toContain('No open improvements');
    expect(html).toContain('Nothing yet. The second brain learns');
  });

  it('says so for the one panel whose source failed, and still draws the others', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: ['improvements'],
        incidents: [{ id: 'i1', title: 'Checkout errors', status: 'investigating', severity: 'SEV-1', createdAt: new Date().toISOString() }],
        improvements: null,
        memory: [],
      });
    });
    expect(html).toContain('Could not load improvements.');
    expect(html).toContain('Checkout errors');
    expect(html).not.toContain('Could not load incidents.');
  });
});
