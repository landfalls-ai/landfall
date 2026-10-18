// OrgDashboardPage.settings.test.tsx: no Billing entry in the settings rail
// (operator decision 2026-10-06, plan language D4). The section offered a
// self-serve plan switch with no price behind it. What it pins: an admin's
// settings rail has no Billing button, an address that still names
// `section=billing` lands on General, and the other sections are untouched.
//
// Server-rendered with the query cache seeded, the same way
// `apps/edge/test/org-pages.spec.tsx` renders this page: no network, no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { OrgDashboardPage } from './OrgDashboardPage';
import { setSection } from '../host';

const SLUG = 'acme';

function seeded(role: string): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme', role }]);
  client.setQueryData(['demo-status', SLUG], null);
  return client;
}

function renderSettings(role = 'owner'): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={seeded(role)}>
      <OrgDashboardPage slug={SLUG} tab="settings" />
    </QueryClientProvider>,
  );
}

/** The labels of the settings rail's buttons, in order. */
function railLabels(html: string): string[] {
  const nav = /<nav class="od-tabs[^"]*"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  return [...nav.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
}

afterEach(() => {
  setSection(undefined);
});

describe('OrgDashboardPage settings: no Billing entry (plan language D4)', () => {
  it('lists every admin section except Billing', () => {
    const labels = railLabels(renderSettings());
    expect(labels).not.toContain('Billing');
    expect(labels).toEqual(
      expect.arrayContaining(['General', 'Members', 'Security & SSO', 'Governance', 'Workflows', 'Beacon', 'Audit log']),
    );
  });

  it('lands an address that still names section=billing on General', () => {
    setSection('billing');
    const html = renderSettings();
    expect(html).toMatch(/od-tab od-tab--active[^>]*>General</);
    expect(html).not.toContain('Billing &amp; plan');
    expect(html).not.toContain('Available plans');
  });

  it('still opens a section that exists from the address', () => {
    setSection('audit');
    expect(renderSettings()).toMatch(/od-tab od-tab--active[^>]*>Audit log</);
  });
});
