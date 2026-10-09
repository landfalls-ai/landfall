// vendor-status.conformance.spec.ts — specs/20260825-vendor-status-watch. Mirrors
// github.conformance.spec.ts's shape: vendor-status is a `changes` source with no canonical
// capability object, so the metrics/logs blocks are no-ops. Fixtures exercise the fake
// `VendorStatusStorePort` in-memory rather than a network stub, since this plugin's dependency
// is a Postgres read port, not a vendor API call.
import type { VendorStatusProvider } from '@landfall/contracts';
import { VendorStatusSourcePlugin, type VendorStatusPluginConfig } from './vendor-status.plugin';
import type { VendorAdvisoryRow, VendorStatusStorePort } from './store-port';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const WATCHED = [{ provider: 'cloudflare' as VendorStatusProvider, responseLevel: 'notify' as const, enabled: true }];
const OPEN_ADVISORY: VendorAdvisoryRow = {
  provider: 'cloudflare',
  providerAdvisoryId: 'inc-1',
  title: 'Elevated error rates',
  impact: 'major',
  providerStatus: 'investigating',
  affectedComponents: [{ id: 'c1', name: 'CDN/Cache', status: 'degraded_performance' }],
  url: 'https://www.cloudflarestatus.com/incidents/inc-1',
  publishedAt: '2026-09-10T09:00:00.000Z',
  providerUpdatedAt: '2026-09-10T09:05:00.000Z',
  resolvedAt: null,
};

function fakeStore(): VendorStatusStorePort {
  return {
    listWatchedProviders: async () => WATCHED,
    listOpenAdvisories: async () => [OPEN_ADVISORY],
  };
}

function config(): VendorStatusPluginConfig {
  return { store: fakeStore() };
}

sourceConformance('vendor-status', () => new VendorStatusSourcePlugin(config()), {
  invoke: {
    listWatchedProviders: { params: {}, raw: WATCHED },
    getProviderStatus: { params: { provider: 'cloudflare' }, raw: [OPEN_ADVISORY] },
    listOpenAdvisories: { params: {}, raw: [OPEN_ADVISORY] },
  },
  ctx: CTX,
});

describe('VendorStatusSourcePlugin — not-watched refusal (research.md R3)', () => {
  it('refuses getProviderStatus for a provider with no enabled subscription, as a partial envelope', async () => {
    const plugin = new VendorStatusSourcePlugin({
      store: { listWatchedProviders: async () => [], listOpenAdvisories: async () => [] },
    });
    const result = await plugin.invoke('getProviderStatus', { provider: 'datadog' }, CTX);
    expect(result.partial).toBe(true);
    expect(result.error).toMatch(/not-watched/);
  });

  it('refuses getProviderStatus for an unrecognized provider id', async () => {
    const plugin = new VendorStatusSourcePlugin(config());
    const result = await plugin.invoke('getProviderStatus', { provider: 'aws' }, CTX);
    expect(result.partial).toBe(true);
    expect(result.error).toMatch(/not-watched/);
  });
});
