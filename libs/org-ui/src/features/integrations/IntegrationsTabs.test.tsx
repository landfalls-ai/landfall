// IntegrationsTabs.test.tsx: specs/20261018-ui-overhaul (T055, FR-023). Old links
// land on the one catalog: `section=marketplace` opens it unfiltered and
// `section=vendor-status` opens it with that provider selected. There is no tab
// row any more. The host's query map is jest.setup.ts's in-memory one.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { orgHost, setSection } from '../../host';
import {
  IntegrationsTabs,
  VENDOR_STATUS_PROVIDER_ID,
  initialProviderFor,
  providerForSection,
  readIntegrationsProvider,
  readIntegrationsSection,
} from './IntegrationsTabs';

const SLUG = 'acme';

function render(): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['integrations', SLUG], [
    { id: 'datadog', name: 'Datadog', capabilities: ['telemetry'], configSchema: { fields: [] }, configured: true },
    { id: 'vendor-status', name: 'Vendor Status Watch', capabilities: ['telemetry'], configSchema: { fields: [] }, configured: false },
  ]);
  client.setQueryData(['marketplace', SLUG], []);
  client.setQueryData(['vendor-status-providers', SLUG], []);
  client.setQueryData(['vendor-status-matches', SLUG], []);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <IntegrationsTabs slug={SLUG} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  setSection(undefined);
  orgHost().writeQuery({ provider: undefined });
});

describe('readIntegrationsSection and providerForSection', () => {
  it('reads the three section values and falls back to the catalog', () => {
    expect(readIntegrationsSection('section=marketplace')).toBe('marketplace');
    expect(readIntegrationsSection('tab=integrations&section=vendor-status')).toBe('vendor-status');
    expect(readIntegrationsSection('section=whatever')).toBe('catalog');
    expect(readIntegrationsSection('')).toBe('catalog');
  });

  it('opens a provider only for vendor-status', () => {
    expect(providerForSection('vendor-status')).toBe(VENDOR_STATUS_PROVIDER_ID);
    expect(providerForSection('marketplace')).toBeNull();
    expect(providerForSection('catalog')).toBeNull();
  });
});

describe('the provider in the address', () => {
  it('reads provider=<id>, and it wins over a section', () => {
    expect(readIntegrationsProvider('tab=integrations&provider=datadog')).toBe('datadog');
    expect(readIntegrationsProvider('provider=')).toBeNull();
    expect(readIntegrationsProvider('')).toBeNull();
    expect(initialProviderFor('provider=datadog&section=vendor-status')).toBe('datadog');
    expect(initialProviderFor('section=vendor-status')).toBe(VENDOR_STATUS_PROVIDER_ID);
    expect(initialProviderFor('section=marketplace')).toBeNull();
    expect(initialProviderFor('')).toBeNull();
  });

  it('opens the named provider on load, and an unknown one opens nothing', () => {
    orgHost().writeQuery({ provider: 'datadog' });
    const html = render();
    expect(html).toContain('data-testid="integ-dock"');
    expect(html).toContain('aria-label="Datadog settings"');
    orgHost().writeQuery({ provider: 'not-a-provider' });
    expect(render()).not.toContain('data-testid="integ-dock"');
  });
});

describe('IntegrationsTabs', () => {
  it('opens the catalog with nothing selected and no tab row', () => {
    const html = render();
    expect(html).toContain('aria-label="Search integrations"');
    expect(html).not.toContain('Integrations sections');
    expect(html).not.toContain('role="tab" aria-selected="true">Integrations');
    expect(html).not.toContain('integ-dock');
  });

  it('opens the unfiltered catalog for section=marketplace', () => {
    setSection('marketplace');
    const html = render();
    expect(html).not.toContain('integ-dock');
    expect(html).not.toContain('Marketplace');
    expect(html).toContain('class="integ-name">Datadog<');
  });

  it('opens the catalog with Vendor Status Watch selected for section=vendor-status', () => {
    setSection('vendor-status');
    const html = render();
    expect(html).toContain('data-testid="integ-dock"');
    expect(html).toContain('data-testid="vendor-status-detail"');
    expect(html).toContain('class="integ-name">Datadog<');
    expect(html).not.toContain('Vendor Status Watch is not turned on');
  });
});
