// IntegrationsPanel.test.tsx: specs/20261018-ui-overhaul (T055 to T058, FR-023).
// One catalog: no tab row, nothing open on load, compact cards, one count, the
// marketplace switch and Vendor Status Watch inside the provider's detail.
// Server-rendered with the query cache seeded, the way
// `apps/edge/test/org-pages.spec.tsx` renders the dashboard: no network, no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MarketplaceListing, Provider, VendorStatusMatchView, VendorStatusProviderView } from '../../api';
import { IntegrationsPanel, CHAT_TIP, CREDENTIAL_WALL_TIP } from './IntegrationsPanel';
import { MEMBER_DETAIL_NOTE } from './MemberProviderDetail';

const SLUG = 'acme';

const provider = (id: string, name: string, capabilities: string[], extra: Partial<Provider> = {}): Provider => ({
  id,
  name,
  capabilities,
  configSchema: { fields: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true, help: 'Provider API key' }] },
  ...extra,
});

const providers: Provider[] = [
  provider('datadog', 'Datadog', ['telemetry'], { configured: true, lastHealthStatus: 'connected', docsPath: 'integrations/datadog' }),
  provider('sentry', 'Sentry', ['telemetry'], { configured: false }),
  provider('slack', 'Slack', ['chat'], { configured: true, lastHealthStatus: 'failed' }),
  provider('pagerduty', 'PagerDuty', ['paging'], { configured: true }),
  provider('vendor-status', 'Vendor Status Watch', ['telemetry'], { configured: false, docsPath: 'integrations/vendor-status' }),
];

const listing = (id: string, name: string, extra: Partial<MarketplaceListing> = {}): MarketplaceListing => ({
  id,
  name,
  kinds: ['metrics'],
  transport: 'bundled',
  installed: true,
  connectionCount: 0,
  ...extra,
});

const watchView = (provider: VendorStatusProviderView['provider'], extra: Partial<VendorStatusProviderView> = {}): VendorStatusProviderView => ({
  provider,
  displayName: provider === 'stripe' ? 'Stripe' : 'Cloudflare',
  entitled: true,
  subscription: null,
  health: { lastSuccessAt: '2026-10-17T12:00:00Z', blindSince: null, consecutiveFailures: 0 },
  ...extra,
});

const match = (id: string): VendorStatusMatchView => ({
  id,
  provider: 'stripe',
  advisoryTitle: 'Elevated API errors',
  advisoryUrl: 'https://status.stripe.test/1',
  impact: 'major',
  matchedElementTitle: 'Checkout payments',
  elementConfidence: 'unconfirmed',
  matchReasoning: 'Checkout calls Stripe.',
  outcome: 'notified',
  incidentId: null,
  createdAt: '2026-10-17T12:00:00Z',
});

function seeded(opts: {
  role?: string | null;
  listings?: MarketplaceListing[];
  watch?: VendorStatusProviderView[];
  matches?: VendorStatusMatchView[];
  /** The provider list; `null` leaves it unread (a member never asks for it). */
  rows?: Provider[] | null;
  /** The provider list read was refused (an administrator-only route answered 403). */
  refused?: boolean;
} = {}): QueryClient {
  // `retryOnMount: false` keeps a seeded error as an error under string rendering.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  if (opts.refused) {
    client.getQueryCache().build(client, { queryKey: ['integrations', SLUG], queryFn: () => Promise.reject(new Error('Insufficient permission')) }).setState({
      data: undefined,
      dataUpdateCount: 0,
      dataUpdatedAt: 0,
      error: new Error('Insufficient permission'),
      errorUpdateCount: 1,
      errorUpdatedAt: Date.now(),
      fetchFailureCount: 1,
      fetchFailureReason: new Error('Insufficient permission'),
      fetchMeta: null,
      isInvalidated: false,
      status: 'error',
      fetchStatus: 'idle',
    });
  } else if (opts.rows !== null) {
    client.setQueryData(['integrations', SLUG], opts.rows ?? providers);
  }
  client.setQueryData(['marketplace', SLUG], opts.listings ?? [listing('datadog', 'Datadog'), listing('vendor-status', 'Vendor Status Watch', { kinds: [] })]);
  client.setQueryData(['me'], { displayName: 'Ada', email: 'ada@example.test', analyticsId: null });
  client.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme', role: opts.role === undefined ? 'owner' : opts.role }]);
  client.setQueryData(['vendor-status-providers', SLUG], opts.watch ?? [watchView('stripe'), watchView('cloudflare')]);
  client.setQueryData(['vendor-status-matches', SLUG], opts.matches ?? []);
  return client;
}

function render(props: Partial<React.ComponentProps<typeof IntegrationsPanel>> = {}, client = seeded()): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <IntegrationsPanel slug={SLUG} {...props} />
    </QueryClientProvider>,
  );
}

describe('IntegrationsPanel: the one catalog', () => {
  it('has no tab row and no intro paragraph', () => {
    const html = render();
    expect(html).not.toContain('Integrations sections');
    expect(html).not.toContain('od-tabs');
    expect(html).not.toContain('Marketplace');
    expect(html).not.toContain('Connect the systems your agents investigate with');
  });

  it('has a search box, a Status segment, a Type menu and one count with its tip', () => {
    const html = render();
    expect(html).toContain('aria-label="Search integrations"');
    expect(html).toMatch(/aria-label="Status"[^>]*>/);
    for (const label of ['All', 'Connected', 'Not connected']) expect(html).toContain(`>${label}<`);
    expect(html).toContain('Type: All');
    expect(html).toContain('<b>3 connected</b>');
    expect(html.match(/ connected<\/b>/g)).toHaveLength(1);
    expect(html).toContain('aria-label="About integrations"');
    // The old second counter is gone.
    expect(html).not.toContain('available');
    expect(html).not.toContain('installed');
  });

  it('keeps the two tips short, plain and free of em dashes', () => {
    expect(CREDENTIAL_WALL_TIP).toBe('Reads use the credential wall. Landfall never changes your systems.');
    expect(CHAT_TIP).toBe("Nothing is sent without a person's approval.");
    expect(CREDENTIAL_WALL_TIP + CHAT_TIP).not.toMatch(/[–—]/);
    expect(render()).toContain('aria-label="About chat integrations"');
  });

  it('shows every provider once, as a compact card with a state the dot carries', () => {
    const html = render();
    for (const name of ['Datadog', 'Sentry', 'Slack', 'PagerDuty', 'Vendor Status Watch']) {
      expect(html.match(new RegExp(`class="integ-name">${name}<`, 'g'))).toHaveLength(1);
    }
    // The words Configured and Not configured are gone from the cards.
    expect(html).not.toContain('Configured');
    expect(html).not.toContain('Not configured');
    // Accessible state text, and the failing state stays visible.
    expect(html).toContain('>Connected</span>');
    expect(html).toContain('>Not connected</span>');
    expect(html).toContain('>Failing</span>');
    expect(html).not.toContain('healthy');
    // No kind line and no second button on a card.
    expect(html).not.toContain('integ-kind');
    expect(html).not.toContain('Setup guide');
  });

  it('opens nothing on load', () => {
    const html = render();
    expect(html).not.toContain('integ-dock');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('Connect Datadog');
    expect(html).not.toContain('aria-pressed="true"');
  });

  it('says so when no integrations are available', () => {
    const empty = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    empty.setQueryData(['integrations', SLUG], []);
    expect(render({}, empty)).toContain('No integrations available');
  });
});

describe('IntegrationsPanel: a provider open (docked, as in string rendering)', () => {
  it('docks the detail with Use in investigations, a vault line and no scope chips or footer', () => {
    const html = render({ initialSelectedId: 'datadog' });
    expect(html).toContain('data-testid="integ-dock"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Use in investigations');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Stored in the vault. Never shown again.');
    expect(html).toContain('aria-label="About API key"');
    expect(html).not.toContain('Scopes / capabilities');
    expect(html).not.toContain('Test validates live');
    expect(html).not.toContain('placeholder="Provider API key"');
  });

  it('lets an administrator change the switch and disables it for everyone else', () => {
    const admin = render({ initialSelectedId: 'datadog' });
    const section = (html: string): string => html.slice(html.indexOf('data-testid="use-in-investigations"'), html.indexOf('data-testid="use-in-investigations"') + 900);
    expect(section(admin)).not.toContain('disabled=""');
    const member = render({ initialSelectedId: 'datadog' }, seeded({ role: 'responder' }));
    expect(section(member)).toContain('disabled=""');
  });

  it('shows no switch for a provider with no marketplace listing', () => {
    expect(render({ initialSelectedId: 'slack' })).not.toContain('Use in investigations');
  });

  it('opens Vendor Status Watch as that provider, with the not-on banner once and no address', () => {
    const client = seeded({ watch: [watchView('stripe', { entitled: false }), watchView('cloudflare', { entitled: false })] });
    const html = render({ initialSelectedId: 'vendor-status' }, client);
    expect(html).toContain('data-testid="vendor-status-detail"');
    expect(html.match(/Not turned on for your organization\./g)).toHaveLength(1);
    expect(html).not.toMatch(/@landfalls/);
    expect(html).toContain('Stripe');
    expect(html).toContain('Cloudflare');
    // Nothing needs attention, so no list and no "none" line.
    expect(html).not.toContain('Needs attention');
    expect(html).not.toContain('No unresolved');
  });

  it('counts unresolved notifications on the card and lists them first in the detail', () => {
    const client = seeded({ matches: [match('m1'), match('m2')] });
    const closed = render({}, client);
    expect(closed).toMatch(/<span class="ds-badge ds-badge--warning ds-badge--sm"[^>]*title="2 need attention">2<\/span>/);
    // The number is hidden from a screen reader in favour of its meaning, which is said in words.
    expect(closed).toContain('<span aria-hidden="true"><span class="ds-badge');
    expect(closed).toContain('<span class="integ-sr">2 need attention</span>');
    const open = render({ initialSelectedId: 'vendor-status' }, client);
    expect(open).toContain('Needs attention');
    expect(open.match(/>Declare incident</g)).toHaveLength(2);
    expect(open).toContain('Inferred dependency');
    expect(open.indexOf('Needs attention')).toBeLessThan(open.indexOf('Watched vendors'));
  });
});

describe('IntegrationsPanel: a source turned off', () => {
  const listings = [listing('datadog', 'Datadog'), listing('loki', 'Loki', { installed: false, docsPath: 'integrations/loki' })];

  it('keeps a card for it, so the switch can turn it back on', () => {
    const html = render({}, seeded({ listings }));
    expect(html).toContain('class="integ-name">Loki<');
    expect(html).toContain('integ-card--off');
    expect(html).toContain('Hidden from investigations');
  });

  it('opens it with the switch off and a way back', () => {
    const html = render({ initialSelectedId: 'loki' }, seeded({ listings }));
    expect(html).toContain('data-testid="hidden-source-detail"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Turn it on above to connect it.');
    expect(html).not.toContain('Test connection');
  });

  it('carries the setup docs link its listing knows, so the detail is not a dead end', () => {
    const html = render({ initialSelectedId: 'loki' }, seeded({ listings }));
    expect(html).toContain('Setup docs');
    expect(html).toContain('/integrations/loki');
  });

  it('does not duplicate a card when the provider row is still there', () => {
    const html = render({}, seeded({ listings: [listing('datadog', 'Datadog', { installed: false })] }));
    expect(html.match(/class="integ-name">Datadog</g)).toHaveLength(1);
    expect(html).not.toContain('integ-card--off');
  });
});

describe('IntegrationsPanel: a member (the provider list is an administrator read)', () => {
  const memberListings = [
    listing('datadog', 'Datadog', { connectionCount: 1, docsPath: 'integrations/datadog' }),
    listing('sentry', 'Sentry'),
    listing('vendor-status', 'Vendor Status Watch', { kinds: [], docsPath: 'integrations/vendor-status' }),
    listing('loki', 'Loki', { installed: false }),
  ];
  const asMember = (extra: Parameters<typeof seeded>[0] = {}): QueryClient =>
    seeded({ role: 'responder', rows: null, listings: memberListings, ...extra });

  it('renders the catalog from the marketplace listings instead of an error', () => {
    const html = render({}, asMember());
    expect(html).not.toContain('Could not load your integrations');
    expect(html).not.toContain('You do not have access');
    for (const name of ['Datadog', 'Sentry', 'Vendor Status Watch', 'Loki']) {
      expect(html.match(new RegExp(`class="integ-name">${name}<`, 'g'))).toHaveLength(1);
    }
    // Connected means the organization has a connection; Loki is turned off.
    expect(html).toContain('<b>1 connected</b>');
    expect(html).toContain('integ-card--off');
    // Nothing open on load, no admin-only providers (the listing is telemetry sources only).
    expect(html).not.toContain('integ-dock');
    expect(html).not.toContain('>Slack<');
  });

  it('opens Vendor Status Watch with the inbox and Declare incident, for section=vendor-status', () => {
    const html = render({ initialSelectedId: 'vendor-status' }, asMember({ matches: [match('m1')] }));
    expect(html).toContain('data-testid="vendor-status-detail"');
    expect(html).toContain('Needs attention');
    expect(html.match(/>Declare incident</g)).toHaveLength(1);
    // The unresolved count is the card's badge here too.
    expect(html).toMatch(/title="1 need attention">1<\/span>/);
    // The watch switches are locked for a member, behind the Admins only tip.
    expect(html).toContain('aria-label="Watch Stripe"');
    expect(html).toMatch(/aria-label="Watch Stripe"[^>]*disabled=""/);
  });

  it('opens Vendor Status Watch even when the listings have not answered', () => {
    const client = seeded({ role: 'responder', rows: null, listings: [], matches: [match('m1')] });
    const html = render({ initialSelectedId: 'vendor-status' }, client);
    expect(html).toContain('data-testid="vendor-status-detail"');
    expect(html.match(/>Declare incident</g)).toHaveLength(1);
    expect(html.match(/class="integ-name">Vendor Status Watch</g)).toHaveLength(1);
  });

  it('opens a source read-only: its state, the locked switch and who to ask, with no form', () => {
    const html = render({ initialSelectedId: 'datadog' }, asMember());
    expect(html).toContain('data-testid="member-provider-detail"');
    expect(html).toContain(MEMBER_DETAIL_NOTE);
    expect(html).toContain('>Connected</span>');
    expect(html).toContain('Use in investigations');
    const at = html.indexOf('data-testid="use-in-investigations"');
    expect(html.slice(at, at + 900)).toContain('disabled=""');
    for (const absent of ['Test connection', 'Save integration', 'Connect Datadog', 'type="password"']) {
      expect(html).not.toContain(absent);
    }
  });

  it('opens a source an administrator turned off with a way to ask, not a switch to flip', () => {
    const html = render({ initialSelectedId: 'loki' }, asMember());
    expect(html).toContain('data-testid="hidden-source-detail"');
    expect(html).toContain('An administrator can turn it on.');
    expect(html).not.toContain('Turn it on above');
  });

  it('treats a refused provider list as the member catalog when the role could not be read', () => {
    // No role on the membership: the 403 itself says the person is not an administrator.
    const client = seeded({ role: null, refused: true, listings: memberListings, matches: [match('m1')] });
    const html = render({ initialSelectedId: 'vendor-status' }, client);
    expect(html).not.toContain('Could not load your integrations');
    expect(html).not.toContain('You do not have access');
    expect(html).toContain('data-testid="vendor-status-detail"');
    expect(html).toContain('Needs attention');
    expect(html.match(/class="integ-name">Datadog</g)).toHaveLength(1);
  });

  it('still reports a failed read to an administrator', () => {
    const html = render({}, seeded({ role: 'admin', refused: true }));
    expect(html).toContain('class="ds-error"');
    expect(html).toContain('Insufficient permission');
    expect(html).not.toContain('class="integ-name"');
  });
});
