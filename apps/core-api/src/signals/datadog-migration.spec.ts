// datadog-migration.spec.ts — feature 046, FR-009/SC-012.
//
// "Existing Datadog configurations MUST survive — no re-entry of API keys, no
// migration of the values themselves."
//
// The mechanism is that migration 0022 backfills every pre-046 row to
// `connection_id='default'`, whose computed secret path is byte-identical to the
// legacy one; and that `apiBase` is DERIVED from the wizard's existing `site`
// field rather than added as a new one an administrator would have to fill in.
import {
  AwsIntegrationAdapter,
  InMemoryConfigStore,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import { datadogApiBase, TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const ORG = '11111111-1111-4111-8111-111111111111';

/** Exactly the shape a row written before feature 046 has after migration 0022:
 * `connection_id='default'`, no `apiBase`, and — for the oldest rows — no
 * `site` either, since it has always been optional. */
const PRE_046_ROW: StoredIntegrationWithSecrets = {
  integrationId: 'datadog',
  connectionId: 'default',
  configured: true,
  nonSecrets: {},
  secretKeys: ['apiKey', 'appKey'],
  secrets: { apiKey: 'dd-existing-key', appKey: 'dd-existing-app-key' },
  configuredAt: '2026-07-01T00:00:00.000Z',
};

function build() {
  const store = new InMemoryConfigStore();
  const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
  return { store, resolver, registry: new TenantPluginRegistry(resolver, store) };
}

describe('datadogApiBase — derived, never a new field to fill in (FR-009)', () => {
  it('falls back to the adapter\'s own default site, so a row with no `site` resolves', () => {
    expect(datadogApiBase({})).toBe('https://api.datadoghq.com');
  });

  it('derives the base from the site the wizard already collected', () => {
    expect(datadogApiBase({ site: 'datadoghq.eu' })).toBe('https://api.datadoghq.eu');
  });

  it('an explicit override wins — where the simulation harness points at its mock, now that DATADOG_API_BASE is gone', () => {
    expect(datadogApiBase({ site: 'datadoghq.eu', apiBase: 'http://localhost:8083' })).toBe('http://localhost:8083');
  });
});

describe('SC-012 — a Datadog configuration written before this feature keeps working', () => {
  it('resolves with no administrator action and no key re-entry', async () => {
    const { store, resolver } = build();
    await store.save(ORG, PRE_046_ROW);

    const resolved = await resolver.resolve(ORG, 'datadog');
    expect(resolved.status).toBe('ok');
    expect(resolved).toMatchObject({ connectionId: 'default', integrationId: 'datadog' });
  });

  it('is offered as a capability, exactly as it was before', async () => {
    const { store, registry } = build();
    await store.save(ORG, PRE_046_ROW);
    expect((await registry.listFor(ORG)).map((p) => p.source)).toEqual(['datadog']);
  });

  it('a partially configured organization does not lose the source it DOES have (spec Edge Cases)', async () => {
    const { store, registry } = build();
    await store.save(ORG, PRE_046_ROW); // Datadog only — no AWS at all.

    const sources = (await registry.listFor(ORG)).map((p) => p.source);
    expect(sources).toEqual(['datadog']);

    // And the unconfigured one refuses honestly rather than breaking the read
    // for the source that IS configured.
    const aws = await registry.invoke('cloudwatch', 'describeLogGroups', {}, { tenantId: ORG, actorId: 'a' });
    expect(aws.error).toContain('not-configured');
  });
});
