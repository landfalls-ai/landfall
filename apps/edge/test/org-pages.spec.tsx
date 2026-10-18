// org-pages.spec.tsx — the organization's pages inside Edge
// (specs/20260914-090029-edge-desktop-parity, T079; spec US5).
//
// The SAME components the web renders (`@landfall/org-ui`), server-rendered
// through the Edge org host with the query cache seeded — no daemon, no
// network. What is asserted is that each destination renders its page, that
// a non-admin gets the managed-by-admins text on Settings, and that the
// Incidents list is one page with "Load more".
// specs/20261018-ui-overhaul (T051, T052): Home leads with Open, MTTR and MTTA
// (no Resolved tile); the Incidents list is a table whose title links into the
// in-app incident destination, keyed by its view (`open`, no search).
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { configureWarRoomUi } from '../../../libs/warroom-ui/src/host';
import { OrgDashboardPage, YourSettingsPage } from '@landfall/org-ui';
import { installEdgeOrgHost, orgHostBindings } from '../src/panel/ui/org-host';
import { destinationFromRoute, routeFor } from '../src/panel/ui/navigation';
import { EDGE_SENTINEL_ORIGIN } from '../src/panel/ui/transport';

configureWarRoomUi({
  apiBase: EDGE_SENTINEL_ORIGIN,
  getAccessToken: () => null,
  href: {
    org: () => routeFor({ page: 'home' }),
    warroom: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'canvas' }),
    postmortem: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'postmortem' }),
    comms: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms' }),
    // The retired Status tab: Comms on its Sent view (specs/20261018-ui-overhaul, T044).
    status: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms', query: { view: 'sent' } }),
    context: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'context' }),
  },
  transport: {
    request: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    realtime: () => ({ on: () => undefined, emit: () => undefined, close: () => undefined }),
  },
});
installEdgeOrgHost();

const SLUG = 'acme';

function seeded(role: string, incidents = 0): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['me'], { displayName: 'Ada', email: 'ada@example.test', sessionOrganization: { slug: SLUG, name: 'Acme' } });
  client.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme', role }]);
  // The Overview home draws its stats and panels from one read (phase 5 of
  // specs/20261017-request-load-and-caching).
  client.setQueryData(['org-overview', SLUG], {
    metrics: {
      mttrMs: 1000,
      mttaMs: 500,
      openIncidents: 1,
      resolvedIncidents: 3,
      totalIncidents: 4,
      excludedIncidentCount: 0,
      bySeverity: { sev2: 1 },
      byStatus: { open: 1 },
    },
    incidents: [],
    improvements: [],
    memory: [],
    unavailable: [],
  });
  // The list's key carries its view (Open by default, no search): `['org-incidents', slug, filter, q]`.
  client.setQueryData(['org-incidents', SLUG, 'open', ''], {
    pages: [
      {
        items: Array.from({ length: incidents }, (_, i) => ({
          id: `inc-${i}`,
          createdAt: '2026-09-14T10:00:00.000Z',
          number: i + 1,
          displayId: `Acme ${i + 1}`,
          title: `Incident ${i + 1}`,
          status: 'open',
          severity: 'sev2',
        })),
        nextCursor: 'more',
      },
    ],
    pageParams: [undefined],
  });
  client.setQueryData(['demo-status', SLUG], null);
  return client;
}

function render(node: React.ReactElement, client: QueryClient): string {
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  orgHostBindings.signedIn = true;
  orgHostBindings.webBase = 'https://app.landfalls.ai';
  orgHostBindings.destination = { page: 'home' };
});

describe('the organization pages inside Edge (US5)', () => {
  it('Home renders the overview (stats) — the same component as the web', () => {
    const html = render(<OrgDashboardPage slug={SLUG} tab="overview" />, seeded('member'));
    expect(html).toContain('od-root');
    expect(html).toContain('MTTR');
    expect(html).toContain('MTTA');
    expect(html).toContain('>Open<');
    // The Resolved and Total tiles and the breakdowns are gone from Home.
    expect(html).not.toContain('>Resolved<');
    expect(html).not.toContain('>Total<');
  });

  it('Incidents renders one page of rows and "Load more", never more than one page', () => {
    const html = render(<OrgDashboardPage slug={SLUG} tab="incidents" />, seeded('member', 3));
    expect((html.match(/<tr class="ds-table-row/g) ?? []).length).toBe(3);
    expect(html).toContain('Load more');
    // Rows link to in-app incident destinations, never a real URL.
    const link = /class="od-inc-link" href="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&');
    expect(link).toBeDefined();
    expect(destinationFromRoute(link!)).toEqual({ page: 'incident', slug: SLUG, incidentId: 'inc-0', tab: 'canvas' });
  });

  it('Settings for a non-admin renders the managed-by-admins text; an admin gets the sections', () => {
    const member = render(<OrgDashboardPage slug={SLUG} tab="settings" />, seeded('member'));
    expect(member).toContain('data-testid="settings-managed-by-admins"');
    expect(member).not.toContain('od-tabs');
    expect(member).not.toContain('Audit log');
    // "Your settings" links to an in-app destination.
    expect(member).toContain(`href="${routeFor({ page: 'me' })}"`);
    const admin = render(<OrgDashboardPage slug={SLUG} tab="settings" />, seeded('admin'));
    expect(admin).toContain('Audit log');
    expect(admin).toContain('Members');
  });

  it('an admin gets the grouped settings navigation, whose links are in-app destinations (specs/20261018-ui-overhaul T060)', () => {
    const admin = render(<OrgDashboardPage slug={SLUG} tab="settings" />, seeded('admin'));
    expect(admin).toContain('aria-label="Settings sections"');
    expect(admin).not.toContain('od-tabs');
    for (const group of ['People and access', 'Incidents', 'Agents', 'Records']) expect(admin).toContain(group);
    // No section in the destination opens Members.
    expect(admin).toMatch(/<a class="sl-item sl-item--active"[^>]*aria-current="page"[^>]*>Members<\/a>/);
    const hrefs = [...admin.matchAll(/<a class="sl-item[^"]*" href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    expect(hrefs).toHaveLength(7);
    expect(hrefs.map((h) => (destinationFromRoute(h) as { query?: { section?: string } }).query?.section)).toEqual([
      'members',
      'security',
      'workflows',
      'maintenance-windows',
      'governance',
      'agent',
      'audit',
    ]);
  });

  it('the settings section comes from the destination query (the host seam), not the URL', () => {
    orgHostBindings.destination = { page: 'settings', query: { section: 'audit' } };
    const html = render(<OrgDashboardPage slug={SLUG} tab="settings" />, seeded('admin'));
    expect(html).toMatch(/<a class="sl-item sl-item--active"[^>]*aria-current="page"[^>]*>Audit log<\/a>/);
  });

  it('an old settings section name in the destination lands on its new home', () => {
    orgHostBindings.destination = { page: 'settings', query: { section: 'general' } };
    const html = render(<OrgDashboardPage slug={SLUG} tab="settings" />, seeded('admin'));
    expect(html).toMatch(/<a class="sl-item sl-item--active"[^>]*aria-current="page"[^>]*>Sign-in and SSO<\/a>/);
  });

  it('Integrations, Grandbo and Architecture render their tab', () => {
    for (const tab of ['integrations', 'grandbo', 'architecture'] as const) {
      const html = render(<OrgDashboardPage slug={SLUG} tab={tab} />, seeded('admin'));
      expect(html).toContain('od-root');
      // The Integrations tab is the one catalog now (no tab row), so it is found by its search box.
      expect(html).toContain(tab === 'integrations' ? 'Search integrations' : tab === 'grandbo' ? 'Company second brain' : 'Architecture');
    }
  });

  it('Your settings renders with its tabs and the profile', () => {
    const html = render(<YourSettingsPage slug={SLUG} tab="profile" />, seeded('member'));
    // The tab row moved from the dashboard's own `od-tab` to the design system's `ds-tab`
    // (specs/20261018-ui-overhaul); either marks the open tab, and the page still links its tabs in-app.
    expect(html).toMatch(/\b(?:od-tab|ds-tab)--active\b/);
    expect(html).toContain(`href="${routeFor({ page: 'me', query: { tab: 'contact' } })}"`);
    expect(html).toContain('ada@example.test');
  });

  it('every in-app route the host builds parses back to a destination', () => {
    const { orgHost } = jest.requireActual<typeof import('@landfall/org-ui')>('@landfall/org-ui');
    const h = orgHost().href;
    for (const route of [h.org(SLUG), h.incidents(SLUG), h.integrations(SLUG, 'marketplace'), h.grandbo(SLUG), h.architecture(SLUG), h.settings(SLUG, 'audit'), h.me(SLUG, 'api-keys'), h.me(SLUG, 'contact')]) {
      expect(destinationFromRoute(route)).toBeDefined();
    }
    expect(destinationFromRoute(h.settings(SLUG, 'audit'))).toEqual({ page: 'settings', query: { section: 'audit' } });
    expect(destinationFromRoute(h.me(SLUG, 'api-keys'))).toEqual({ page: 'me', query: { tab: 'api-keys' } });
    // specs/20261017-oncall-contact-details (S2): the Contact tab.
    expect(destinationFromRoute(h.me(SLUG, 'contact'))).toEqual({ page: 'me', query: { tab: 'contact' } });
  });

  // specs/20261018-ui-overhaul (T044): the Status tab merged into Comms. The host contract keeps
  // `href.status` for one release, and a stored or pasted `status` route still parses, both landing
  // on Comms' Sent view.
  it('the retired Status route lands on Comms, on its Sent view', () => {
    const { orgHost } = jest.requireActual<typeof import('@landfall/org-ui')>('@landfall/org-ui');
    const sent = { page: 'incident', slug: SLUG, incidentId: 'inc-1', tab: 'comms', query: { view: 'sent' } };
    expect(destinationFromRoute(orgHost().href.status(SLUG, 'inc-1'))).toEqual(sent);
    expect(destinationFromRoute(routeFor({ page: 'incident', slug: SLUG, incidentId: 'inc-1', tab: 'status' }))).toEqual(sent);
    // Comms itself opens on the Draft view, and an explicit view is kept.
    expect(destinationFromRoute(orgHost().href.comms(SLUG, 'inc-1'))).toEqual({ page: 'incident', slug: SLUG, incidentId: 'inc-1', tab: 'comms' });
    expect(destinationFromRoute(routeFor({ page: 'incident', slug: SLUG, incidentId: 'inc-1', tab: 'status', query: { view: 'draft' } }))).toEqual({
      page: 'incident',
      slug: SLUG,
      incidentId: 'inc-1',
      tab: 'comms',
      query: { view: 'draft' },
    });
  });
});
