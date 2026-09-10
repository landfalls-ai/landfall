// vendor-status-source.spec.ts — specs/20260825-vendor-status-watch (senior design review S3,
// T044). Mirrors remote-source.spec.ts's resolve()-level coverage: `vendor-status` resolves to a
// working registry when entitled, and refuses `not-entitled` — GENERICALLY, via
// `factory.entitlementFlag`, never a `source === 'vendor-status'` branch (source-factories.spec.ts
// asserts the resolver names no source) — when it is not, even when called directly (bypassing
// `listFor`'s catalog enumeration, per S3's own rationale).
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver } from './tenant-credential-resolver';

const TENANT = '88888888-8888-4888-8888-888888888888';

function vendorStatusRow(overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'vendor-status',
    connectionId: 'default',
    configured: true,
    nonSecrets: {},
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

function fakeVendorStatusStore() {
  return { listWatchedProviders: async () => [], listOpenAdvisories: async () => [] };
}

function fakeEntitlement(entitled: boolean) {
  return { isEntitled: async () => entitled } as unknown as import('../vendor-status/vendor-status-entitlement.service').VendorStatusEntitlementService;
}

describe('TenantCredentialResolver, vendor-status source (senior design review S3)', () => {
  it('resolves a configured, entitled tenant to a working registry with zero credential', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, vendorStatusRow());
    const resolver = new TenantCredentialResolver(
      store,
      new AwsIntegrationAdapter(),
      Date.now,
      undefined,
      'test',
      undefined,
      undefined,
      fakeEntitlement(true),
      fakeVendorStatusStore(),
    );

    const resolution = await resolver.resolve(TENANT, 'vendor-status');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    expect(resolution.registry.list()[0].source).toBe('vendor-status');
  });

  it('S3 REGRESSION: refuses not-entitled GENERICALLY (via factory.entitlementFlag), even though the connection is configured', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, vendorStatusRow());
    const resolver = new TenantCredentialResolver(
      store,
      new AwsIntegrationAdapter(),
      Date.now,
      undefined,
      'test',
      undefined,
      undefined,
      fakeEntitlement(false),
      fakeVendorStatusStore(),
    );

    const resolution = await resolver.resolve(TENANT, 'vendor-status');
    expect(resolution.status).toBe('not-entitled');
  });

  it('a source with no entitlementFlag is never checked against the entitlement service at all', async () => {
    // Regression guard for the generic-check itself: an entitlement service that always refuses
    // must not affect an unrelated source (e.g. 'fake') that declares no entitlementFlag.
    const store = new InMemoryConfigStore();
    await store.save(TENANT, { integrationId: 'fake', connectionId: 'default', configured: true, nonSecrets: {}, secrets: {}, secretKeys: [], configuredAt: new Date().toISOString() });
    const resolver = new TenantCredentialResolver(
      store,
      new AwsIntegrationAdapter(),
      Date.now,
      undefined,
      'test',
      undefined,
      undefined,
      fakeEntitlement(false),
      fakeVendorStatusStore(),
    );

    const resolution = await resolver.resolve(TENANT, 'fake');
    expect(resolution.status).toBe('ok');
  });
});
