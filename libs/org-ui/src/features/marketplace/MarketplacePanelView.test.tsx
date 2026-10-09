// MarketplacePanelView.test.tsx — 20260906-204144-data-source-sdk, US5 (T068).
// react-dom/server, no jsdom, matching BuzzConnectionView.test.tsx. The API
// barrel is mocked because the real client uses `import.meta`; the view only
// needs `DOCS_BASE` from it. The wiring component (`MarketplacePanel`) is not
// rendered here for the same reason.
import { renderToStaticMarkup } from 'react-dom/server';
import type { MarketplaceListing } from '@landfall/contracts';
import { MarketplacePanelView, type MarketplacePanelViewProps } from './MarketplacePanelView';
import { groupListings } from './marketplaceGroups';

// The docs origin comes from the host now (P3a): `warRoomHost().docsBase`.
import { configureWarRoomUi, warRoomHost } from '@landfall/warroom-ui';
configureWarRoomUi({ ...warRoomHost(), docsBase: 'https://docs.example' });

const noop = () => undefined;

const datadog: MarketplaceListing = {
  id: 'datadog',
  name: 'Datadog',
  kinds: ['metrics', 'logs'],
  transport: 'bundled',
  docsPath: 'integrations/datadog',
  installed: true,
  connectionCount: 2,
};
const remote: MarketplaceListing = {
  id: 'remote-source',
  name: 'Your own source',
  kinds: ['changes'],
  transport: 'hosted',
  installed: false,
  connectionCount: 0,
  changedAt: '2026-09-06T10:00:00Z',
  changedBy: 'ada',
};

const base: MarketplacePanelViewProps = {
  listings: [datadog, remote],
  isLoading: false,
  error: null,
  isAdmin: true,
  busyId: null,
  notices: {},
  onInstall: noop,
  onUninstall: noop,
};

const render = (props: Partial<MarketplacePanelViewProps>) =>
  renderToStaticMarkup(<MarketplacePanelView {...base} {...props} />);

describe('groupListings', () => {
  it('buckets by kind in a fixed order, once per kind, omitting empty kinds', () => {
    const groups = groupListings([remote, datadog]);
    expect(groups.map((g) => g.kind)).toEqual(['metrics', 'logs', 'changes']);
    expect(groups[0].listings.map((l) => l.id)).toEqual(['datadog']);
    expect(groups[2].listings.map((l) => l.id)).toEqual(['remote-source']);
  });
});

describe('MarketplacePanelView', () => {
  it('groups cards by kind and shows the transport badge, docs link and connection count', () => {
    const html = render({});
    expect(html).toContain('>Metrics<');
    expect(html).toContain('>Logs<');
    expect(html).toContain('>Changes<');
    expect(html).toContain('>Bundled<');
    expect(html).toContain('>Hosted by you<');
    expect(html).toContain('https://docs.example/integrations/datadog');
    expect(html).toContain('2 connections');
    expect(html).toContain('No connections');
    expect(html).toContain('<b>1 installed</b>');
  });

  it('offers Uninstall for an installed source and Install for an uninstalled one to admins', () => {
    const html = render({});
    expect(html).toContain('>Uninstall<');
    expect(html).toContain('>Install<');
  });

  it('is view-only for members: no buttons, and says who can change it', () => {
    const html = render({ isAdmin: false });
    expect(html).not.toContain('>Uninstall<');
    expect(html).not.toContain('>Install<');
    expect(html).toContain('Only organization admins can install or uninstall.');
  });

  it('shows a refused uninstall inline on that card only', () => {
    const html = render({ notices: { datadog: 'Remove its 2 connections first, then uninstall.' } });
    expect(html).toContain('Remove its 2 connections first, then uninstall.');
    // Datadog sits in two kind groups (metrics, logs), so its card renders
    // twice and carries the notice both times; the remote card never does.
    expect(html.match(/mkt-notice/g)).toHaveLength(datadog.kinds.length);
    const remoteCard = html.slice(html.indexOf('data-source-id="remote-source"'));
    expect(remoteCard).not.toContain('mkt-notice');
  });

  it('records who last changed it', () => {
    const html = render({});
    expect(html).toContain('Uninstalled');
    expect(html).toContain('by ada');
  });

  it('renders the loading, empty and error states', () => {
    expect(render({ isLoading: true, listings: [] })).toContain('aria-hidden');
    expect(render({ listings: [] })).toContain('No data sources are available yet.');
    expect(render({ error: new Error('boom') })).toContain('Could not load the marketplace.');
  });
});
