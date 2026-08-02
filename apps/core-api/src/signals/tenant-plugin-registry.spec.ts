// tenant-plugin-registry.spec.ts — feature 046, US1.
//
// Covers the substitution's behaviour: per-organization resolution, the 60-second
// cache and its key, the four refusal outcomes landing in the established
// `partial` envelope, and the per-organization capability set.
//
// The OUTBOUND-BOUNDARY proof that two organizations reach two different AWS
// endpoints lives in `tenant-isolation.spec.ts` — deliberately separate, because
// SC-001 requires it to be asserted at the request that actually left rather than
// by inspecting configuration.
import {
  AwsIntegrationAdapter,
  InMemoryConfigStore,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import { CREDENTIAL_CACHE_TTL_MS, TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

function awsEntry(connectionId: string, over: Record<string, unknown> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId,
    configured: true,
    nonSecrets: { authMode: 'keys', region: 'us-east-1', endpoint: `http://${connectionId}.test`, ...over },
    secretKeys: ['secretAccessKey'],
    secrets: { accessKeyId: `AKIA-${connectionId}`, secretAccessKey: `secret-${connectionId}` },
    configuredAt: '2026-08-02T00:00:00.000Z',
  };
}

/** `accessKeyId` is a non-secret field on the AWS schema, so it is supplied as
 * both here — the resolver merges nonSecrets + secrets before parsing. */
function awsEntryWithKeyId(connectionId: string): StoredIntegrationWithSecrets {
  const e = awsEntry(connectionId);
  return { ...e, nonSecrets: { ...e.nonSecrets, accessKeyId: `AKIA-${connectionId}` } };
}

function build(now: () => number = Date.now) {
  const store = new InMemoryConfigStore();
  const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), now);
  return { store, resolver, registry: new TenantPluginRegistry(resolver) };
}

const CTX = (tenantId: string, connectionId?: string) => ({
  tenantId,
  actorId: 'actor-1',
  ...(connectionId ? { connectionId } : {}),
});

describe('TenantPluginRegistry — the DI substitution', () => {
  it('list() and get() THROW: "what is this process connected to" no longer has an answer', () => {
    const { registry } = build();
    // Loud, not empty. An empty array is a plausible-looking answer ("this org
    // configured nothing") and would let a forgotten non-tenant caller silently
    // report an empty capability set forever.
    expect(() => registry.list()).toThrow(/per organization/);
    expect(() => registry.get('cloudwatch')).toThrow(/per organization/);
  });

  it('an organization with nothing configured is refused as not-configured, in the established partial envelope (FR-004/FR-019)', async () => {
    const { registry } = build();
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, CTX(ORG_A));
    expect(result.partial).toBe(true);
    expect(result.error).toContain('not-configured');
    // Distinguishable from a provider outage — that is the whole point of FR-004.
    expect(result.error).not.toContain('timeout');
    expect(result.raw).toBeUndefined();
  });

  it('never falls back to another organization when one is configured and the other is not (FR-004)', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('only'));
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, CTX(ORG_B));
    expect(result.error).toContain('not-configured');
  });

  it('two connections with none named is refused as AMBIGUOUS, never guessed (FR-023)', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('production'));
    await store.save(ORG_A, awsEntryWithKeyId('staging'));
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, CTX(ORG_A));
    expect(result.error).toContain('ambiguous');
    expect(result.error).toContain('production');
  });

  it('naming a connection that no longer exists is an error, NOT a fallback to the one that remains (FR-024/FR-039)', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('production'));
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, CTX(ORG_A, 'staging'));
    expect(result.error).toContain('unknown-connection');
  });

  it('an unknown source is refused rather than routed anywhere', async () => {
    const { registry } = build();
    const result = await registry.invoke('splunk', 'search', {}, CTX(ORG_A));
    expect(result.error).toContain('unknown-source');
  });
});

describe('capability set follows configuration (FR-033/FR-034)', () => {
  it('an organization is told about only the sources it has configured — SC-018/SC-019', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));
    await store.save(ORG_B, {
      integrationId: 'datadog',
      connectionId: 'default',
      configured: true,
      nonSecrets: { site: 'datadoghq.eu' },
      secretKeys: ['apiKey'],
      secrets: { apiKey: 'dd-key' },
      configuredAt: '2026-08-02T00:00:00.000Z',
    });

    const a = (await registry.listFor(ORG_A)).map((p) => p.source);
    const b = (await registry.listFor(ORG_B)).map((p) => p.source);

    expect(a).toEqual(['cloudwatch']);
    expect(b).toEqual(['datadog']);
    // Neither is told about a provider it has not configured. An agent told
    // CloudWatch exists WILL try to use it and then reason about the failure.
    expect(a).not.toContain('datadog');
    expect(b).not.toContain('cloudwatch');
  });

  it('an organization with nothing configured is offered nothing', async () => {
    const { registry } = build();
    expect(await registry.listFor(ORG_A)).toEqual([]);
  });

  it('an AMBIGUOUS provider is not offered — "offered" and "usable" must not drift apart', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('production'));
    await store.save(ORG_A, awsEntryWithKeyId('staging'));
    expect(await registry.listFor(ORG_A)).toEqual([]);
  });

  it('adding a connection changes the capability set without a restart (FR-034)', async () => {
    let now = 1_000_000;
    const { store, registry } = build(() => now);

    expect(await registry.listFor(ORG_A)).toEqual([]);
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    // No wait needed: the capability question ("which providers are configured?")
    // reads Postgres directly rather than the credential cache, because it is a
    // low-frequency admin/agent-planning call — unlike a telemetry read, which is
    // the hot path FR-010's cache exists for. Deliberate, and strictly tighter
    // than FR-034's bound requires.
    expect((await registry.listFor(ORG_A)).map((p) => p.source)).toEqual(['cloudwatch']);
  });

  it('a source whose credentials were resolved as unusable BEFORE configuration is withheld until the cache turns over — the bounded case FR-034 actually describes', async () => {
    let now = 1_000_000;
    const { store, registry } = build(() => now);

    // A read happened first and cached the refusal.
    expect((await registry.invoke('cloudwatch', 'describeLogGroups', {}, CTX(ORG_A))).error).toContain(
      'not-configured',
    );
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    // The provider row exists, but the cached refusal still governs, so the
    // capability is withheld rather than advertised-then-failing.
    expect(await registry.listFor(ORG_A)).toEqual([]);

    now += CREDENTIAL_CACHE_TTL_MS + 1;
    expect((await registry.listFor(ORG_A)).map((p) => p.source)).toEqual(['cloudwatch']);
  });
});

describe('the 60-second credential cache (FR-010/FR-011/FR-012)', () => {
  it('is keyed by (tenantId, integrationId, connectionId) — no hit can cross an organization', async () => {
    let now = 1_000_000;
    const { store, resolver } = build(() => now);
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const a = await resolver.resolve(ORG_A, 'cloudwatch');
    const b = await resolver.resolve(ORG_B, 'cloudwatch');

    expect(a.status).toBe('ok');
    // Org B has configured nothing. A cache keyed on anything less than the
    // tenant would have served it org A's registry.
    expect(b.status).toBe('not-configured');
  });

  it('reuses a resolution within the window and re-resolves after it', async () => {
    let now = 1_000_000;
    const { store, resolver } = build(() => now);
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const first = await resolver.resolve(ORG_A, 'cloudwatch');
    const cached = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(cached).toBe(first); // same object: no second store read, no second build

    now += CREDENTIAL_CACHE_TTL_MS + 1;
    const after = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(after).not.toBe(first);
  });

  it('a rotated credential takes effect within the stated bound (SC-004)', async () => {
    let now = 1_000_000;
    const { store, resolver } = build(() => now);
    await store.save(ORG_A, awsEntryWithKeyId('default'));
    const before = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(before.status).toBe('ok');

    // Rotate to a configuration that is no longer usable. The OLD resolution is
    // still served inside the window — the accepted cost, stated in FR-010.
    await store.save(ORG_A, {
      ...awsEntryWithKeyId('default'),
      nonSecrets: { authMode: 'keys', region: '' },
      secrets: {},
      secretKeys: [],
    });
    expect(await resolver.resolve(ORG_A, 'cloudwatch')).toBe(before);

    now += CREDENTIAL_CACHE_TTL_MS + 1;
    expect((await resolver.resolve(ORG_A, 'cloudwatch')).status).toBe('invalid-config');
  });

  it('a request naming a deleted connection and a request naming none do not share a cache entry', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('production'));

    const named = await resolver.resolve(ORG_A, 'cloudwatch', 'staging');
    const unnamed = await resolver.resolve(ORG_A, 'cloudwatch');

    // Sharing an entry here would be FR-024's silent repointing, via the cache.
    expect(named.status).toBe('unknown-connection');
    expect(unnamed.status).toBe('ok');
  });
});
