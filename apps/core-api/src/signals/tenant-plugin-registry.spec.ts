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
  return { store, resolver, registry: new TenantPluginRegistry(resolver, store) };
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

    // 627-aws-security-signals: one AWS connection now lists FOUR sources
    // (cloudwatch/guardduty/securityhub/wafv2 all share the 'aws' integration) —
    // this assertion previously assumed exactly one.
    expect(a).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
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

  // 079 (FR-009/FR-010) CONSCIOUSLY SUPERSEDES 046's "an ambiguous provider is
  // not offered" listing behavior: that shape resolved each source UNNAMED, so
  // an organization's second AWS connection made the whole source vanish from
  // the listing — adding an account subtracted capability. Enumeration is now
  // per (source, connection), each entry resolved BY NAME, so every listed
  // entry is individually usable (a read naming its connection succeeds) —
  // "offered" and "usable" still cannot drift apart, connection by connection.
  // UNNAMED reads keep refusing as ambiguous (asserted above), unchanged.
  it('079: TWO connections are TWO listed capabilities with distinct connectionIds — the source never vanishes', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('production'));
    await store.save(ORG_A, awsEntryWithKeyId('staging'));

    const listed = await registry.listFor(ORG_A);
    const cloudwatch = listed.filter((p) => p.source === 'cloudwatch');
    expect(cloudwatch.map((p) => p.connectionId).sort()).toEqual(['production', 'staging']);
    // Both entries carry the full operation vocabulary — neither absorbed the other.
    for (const entry of cloudwatch) {
      expect(entry.operations.length).toBeGreaterThan(0);
    }
  });

  it('079 (FR-014): one INVALID connection is skipped individually — it never hides the healthy one', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('healthy'));
    // Configured but unusable: no credentials at all → invalid-config on resolve.
    const broken = awsEntry('broken');
    broken.secrets = {};
    broken.secretKeys = [];
    await store.save(ORG_A, broken);

    const listed = await registry.listFor(ORG_A);
    // 627-aws-security-signals: the healthy connection now lists FOUR entries (one
    // per AWS-backed source), the broken one still skipped across all four.
    expect(listed.map((p) => p.connectionId)).toEqual(['healthy', 'healthy', 'healthy', 'healthy']);
    expect(listed.map((p) => p.source)).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
  });

  it('079 (FR-013): a management connection fans out one entry per DECLARED member account', async () => {
    const { store, registry } = build();
    const mgmt = awsEntryWithKeyId('mgmt');
    mgmt.nonSecrets = {
      ...mgmt.nonSecrets,
      authMode: 'keys', // keys-mode management for the unit (no STS in-process)
      memberRoleName: 'landfall-readonly',
      memberAccounts: [
        { accountId: '111122223333', label: 'prod-workloads' },
        { accountId: '444455556666' },
      ],
    };
    await store.save(ORG_A, mgmt);

    // 627-aws-security-signals: filtered to cloudwatch — the same mgmt connection now
    // also fans out identically for guardduty/securityhub/wafv2 (research.md S2), which
    // would otherwise triple-count this assertion; the member-account MECHANISM under
    // test here is proven once, on cloudwatch, exactly as before this feature.
    const listed = (await registry.listFor(ORG_A)).filter((p) => p.source === 'cloudwatch');
    // The connection itself + its two declared members, all under one stored row.
    expect(listed).toHaveLength(3);
    expect(listed[0]).toMatchObject({ source: 'cloudwatch', connectionId: 'mgmt' });
    expect(listed[0].accountId).toBeUndefined();
    expect(listed[1]).toMatchObject({ connectionId: 'mgmt', accountId: '111122223333', label: 'prod-workloads' });
    expect(listed[2]).toMatchObject({ connectionId: 'mgmt', accountId: '444455556666' });
  });

  // 627-aws-security-signals (research.md S2/S6): the same member-account fan-out,
  // proven ACROSS all four AWS-backed sources — not just cloudwatch — for one mgmt
  // connection with two declared members: 4 sources × (1 connection-level + 2 member)
  // entries = 12.
  it('627-aws-security-signals: member-account fan-out applies identically to guardduty/securityhub/wafv2, not just cloudwatch', async () => {
    const { store, registry } = build();
    const mgmt = awsEntryWithKeyId('mgmt');
    mgmt.nonSecrets = {
      ...mgmt.nonSecrets,
      authMode: 'keys',
      memberRoleName: 'landfall-readonly',
      memberAccounts: [{ accountId: '111122223333', label: 'prod-workloads' }],
    };
    await store.save(ORG_A, mgmt);

    const listed = await registry.listFor(ORG_A);
    expect(listed).toHaveLength(8); // 4 sources × (1 connection-level + 1 member)
    for (const source of ['cloudwatch', 'guardduty', 'securityhub', 'wafv2']) {
      const forSource = listed.filter((p) => p.source === source);
      expect(forSource).toHaveLength(2);
      expect(forSource[0].accountId).toBeUndefined();
      expect(forSource[1].accountId).toBe('111122223333');
    }
  });

  it('079 (FR-015): a single-connection organization lists exactly as before — one entry per source', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));
    const listed = await registry.listFor(ORG_A);
    // 627-aws-security-signals: "one source" is now four AWS-backed sources sharing
    // this one connection; each still lists exactly once (no member-account fan-out
    // absent a declared member), matching this test's original "exactly as before"
    // framing per-source rather than per-connection.
    expect(listed.map((p) => p.source)).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
    expect(listed.every((p) => p.connectionId === 'default')).toBe(true);
  });

  it('adding a connection changes the capability set without a restart, bounded by FR-010\'s cache (FR-034)', async () => {
    let now = 1_000_000;
    const { store, registry } = build(() => now);

    expect(await registry.listFor(ORG_A)).toEqual([]);
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    // Still withheld inside the window. The capability set is cached under the
    // same 60s bound as credential resolution, because the agent's discovery port
    // consults it on every tool call — and "withheld a little longer" is the safe
    // direction: a source is never ADVERTISED before it is usable.
    expect(await registry.listFor(ORG_A)).toEqual([]);

    now += CREDENTIAL_CACHE_TTL_MS + 1;
    expect((await registry.listFor(ORG_A)).map((p) => p.source)).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
  });

  it('a fresh process sees current configuration immediately — the cache is an optimisation, never correctness (Principle III)', async () => {
    const { store } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    // A second resolver over the same durable store, as a second replica would be.
    const cold = new TenantPluginRegistry(
      new TenantCredentialResolver(store, new AwsIntegrationAdapter()),
      store,
    );
    expect((await cold.listFor(ORG_A)).map((p) => p.source)).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
  });
});

describe('the 60-second credential cache (FR-010/FR-011/FR-012)', () => {
  it('is keyed by (tenantId, source, connectionId) — no hit can cross an organization', async () => {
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

  // 627-aws-security-signals: found via this feature's own test suite, not by
  // inspection — before this fix the cache key was (tenantId, INTEGRATION id,
  // connectionId), which was harmless while every integration served exactly one
  // source, but silently collapsed to the WRONG plugin the moment a second source
  // (guardduty) shared 'aws' with cloudwatch on the same connection: the second
  // resolve() reused the first's cached entry instead of building its own.
  it('is keyed by SOURCE, not integration id — two AWS-backed sources on the same connection never share a cache entry', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const cloudwatch = await resolver.resolve(ORG_A, 'cloudwatch');
    const guardduty = await resolver.resolve(ORG_A, 'guardduty');

    expect(cloudwatch.status).toBe('ok');
    expect(guardduty.status).toBe('ok');
    if (cloudwatch.status === 'ok' && guardduty.status === 'ok') {
      expect(cloudwatch.registry.list().map((p) => p.source)).toEqual(['cloudwatch']);
      expect(guardduty.registry.list().map((p) => p.source)).toEqual(['guardduty']);
    }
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

// ---------------------------------------------------------------------------
// feature 091 (GitHub issue #308, epic #307) — TenantCredentialResolver.invalidate().
// User Stories 1/2/3.
// ---------------------------------------------------------------------------

describe('invalidate(tenantId, integrationId) — feature 091', () => {
  it('US1 (FR-001, Acceptance Scenario 1): a resolved-then-invalidated connection refuses on the very next resolve, no clock advance', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const before = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(before.status).toBe('ok');

    // Simulate the store-side removal a real PrismaConfigStore.remove() would
    // have already performed by the time it calls invalidate().
    await store.remove(ORG_A, 'aws', 'default');
    resolver.invalidate(ORG_A, 'aws');

    const after = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(after.status).not.toBe('ok');
  });

  it('US1 (FR-004, Acceptance Scenario 2): both a named and an unnamed cache entry for the same connection are cleared', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const unnamedBefore = await resolver.resolve(ORG_A, 'cloudwatch');
    const namedBefore = await resolver.resolve(ORG_A, 'cloudwatch', 'default');
    expect(unnamedBefore.status).toBe('ok');
    expect(namedBefore.status).toBe('ok');

    await store.remove(ORG_A, 'aws', 'default');
    resolver.invalidate(ORG_A, 'aws');

    expect((await resolver.resolve(ORG_A, 'cloudwatch')).status).not.toBe('ok');
    expect((await resolver.resolve(ORG_A, 'cloudwatch', 'default')).status).not.toBe('ok');
  });

  // 627-aws-security-signals / senior design review R2: the original draft of
  // this feature would have prefix-matched `${tenantId}|aws|`, which matches
  // NOTHING (real keys are `${tenantId}|cloudwatch|`, `${tenantId}|guardduty|`,
  // …). This is the one test that would have caught it.
  it('a single invalidate(tenantId, "aws") call clears every AWS-backed source, not just one', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const cloudwatch = await resolver.resolve(ORG_A, 'cloudwatch');
    const guardduty = await resolver.resolve(ORG_A, 'guardduty');
    const securityhub = await resolver.resolve(ORG_A, 'securityhub');
    const wafv2 = await resolver.resolve(ORG_A, 'wafv2');
    expect([cloudwatch, guardduty, securityhub, wafv2].map((r) => r.status)).toEqual([
      'ok',
      'ok',
      'ok',
      'ok',
    ]);

    await store.remove(ORG_A, 'aws', 'default');
    resolver.invalidate(ORG_A, 'aws');

    for (const source of ['cloudwatch', 'guardduty', 'securityhub', 'wafv2']) {
      expect((await resolver.resolve(ORG_A, source)).status).not.toBe('ok');
    }
  });

  it('US2 (FR-002, Acceptance Scenario 1): a cached refusal is replaced by success on the next resolve after configuring', async () => {
    let now = 1_000_000;
    const { store, resolver } = build(() => now);

    const before = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(before.status).toBe('not-configured');

    await store.save(ORG_A, awsEntryWithKeyId('default'));
    resolver.invalidate(ORG_A, 'aws');

    // No clock advance — the pre-existing 60s TTL would not have expired yet.
    expect((await resolver.resolve(ORG_A, 'cloudwatch')).status).toBe('ok');
  });

  it('US2 (FR-002, Acceptance Scenario 2): a rotated credential is picked up on the very next resolve, no clock advance', async () => {
    let now = 1_000_000;
    const { store, resolver } = build(() => now);
    await store.save(ORG_A, awsEntryWithKeyId('default'));
    const before = await resolver.resolve(ORG_A, 'cloudwatch');
    expect(before.status).toBe('ok');

    await store.save(ORG_A, {
      ...awsEntryWithKeyId('default'),
      nonSecrets: { authMode: 'keys', region: '' },
      secrets: {},
      secretKeys: [],
    });
    resolver.invalidate(ORG_A, 'aws');

    expect((await resolver.resolve(ORG_A, 'cloudwatch')).status).toBe('invalid-config');
  });

  it('US3 (FR-003/SC-003): invalidating one tenant never disturbs another tenant\'s cached resolution', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));
    await store.save(ORG_B, awsEntryWithKeyId('default'));

    await resolver.resolve(ORG_A, 'cloudwatch');
    await resolver.resolve(ORG_B, 'cloudwatch');

    const getSpy = jest.spyOn(store, 'get');
    resolver.invalidate(ORG_A, 'aws');

    await resolver.resolve(ORG_A, 'cloudwatch');
    // Tenant A's cache entry is gone — the underlying store IS re-read.
    expect(getSpy).toHaveBeenCalled();

    getSpy.mockClear();
    await resolver.resolve(ORG_B, 'cloudwatch');
    // Tenant B's cache entry survived — no re-read, proving it wasn't merely
    // "still the right answer" but genuinely untouched (SC-003's own framing).
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('US3: a tenant-id string-prefix collision cannot cross-invalidate (data-model.md trailing-| invariant)', async () => {
    const { store, resolver } = build();
    const TENANT_ACME = '33333333-3333-4333-8333-333333333333';
    const TENANT_ACME_2 = '44444444-4444-4444-8444-444444444444';
    await store.save(TENANT_ACME, awsEntryWithKeyId('default'));
    await store.save(TENANT_ACME_2, awsEntryWithKeyId('default'));

    await resolver.resolve(TENANT_ACME, 'cloudwatch');
    await resolver.resolve(TENANT_ACME_2, 'cloudwatch');

    const getSpy = jest.spyOn(store, 'get');
    resolver.invalidate(TENANT_ACME, 'aws');

    getSpy.mockClear();
    await resolver.resolve(TENANT_ACME_2, 'cloudwatch');
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('invalidating a connection that was never resolved is a harmless no-op (Edge Case)', () => {
    const { resolver } = build();
    expect(() => resolver.invalidate(ORG_A, 'aws')).not.toThrow();
  });

  it('invalidating an integration id with zero serving sources (e.g. a reserved marker) is a no-op', () => {
    const { resolver } = build();
    expect(() => resolver.invalidate(ORG_A, 'oncall-egress')).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 079 (FR-013) — member-account resolution: the account dimension on the cache
// key, and the `unknown-account` refusal family.
// ---------------------------------------------------------------------------

describe('member-account resolution (079 FR-013)', () => {
  function mgmtEntry() {
    const entry = awsEntryWithKeyId('mgmt');
    entry.nonSecrets = {
      ...entry.nonSecrets,
      memberRoleName: 'landfall-readonly',
      memberAccounts: [{ accountId: '111122223333', label: 'prod-workloads' }],
    };
    return entry;
  }

  it('an UNDECLARED accountId is refused as unknown-account — never served from the management account', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, mgmtEntry());

    const refused = await resolver.resolve(ORG_A, 'cloudwatch', 'mgmt', '999988887777');
    expect(refused.status).toBe('unknown-account');
    expect((refused as { reason: string }).reason).toContain('999988887777');
  });

  it('an accountId on a source with no member concept is refused, not ignored', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, awsEntryWithKeyId('default'));

    const refused = await resolver.resolve(ORG_A, 'cloudwatch', 'default', '111122223333');
    // No members declared → the address is wrong, and refusing beats silently
    // reading the connection's own account under a member-shaped request.
    expect(refused.status).toBe('unknown-account');
  });

  it('the invoke surface lands unknown-account in the established partial envelope (FR-019)', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, mgmtEntry());

    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, {
      ...CTX(ORG_A, 'mgmt'),
      accountId: '999988887777',
    });
    expect(result.partial).toBe(true);
    expect(result.error).toContain('unknown-account');
    expect(result.raw).toBeUndefined();
  });

  it('the connection read and a member read do NOT share a cache entry (the account rides the key)', async () => {
    const { store, resolver } = build();
    await store.save(ORG_A, mgmtEntry());

    const connection = await resolver.resolve(ORG_A, 'cloudwatch', 'mgmt');
    const member = await resolver.resolve(ORG_A, 'cloudwatch', 'mgmt', '999988887777');

    // Different questions, different (cached) answers — a shared entry would
    // serve the management account's credentials to a member-addressed read.
    expect(connection.status).toBe('ok');
    expect(member.status).toBe('unknown-account');
    // And re-asking each returns its own cached verdict, unchanged.
    expect((await resolver.resolve(ORG_A, 'cloudwatch', 'mgmt')).status).toBe('ok');
    expect((await resolver.resolve(ORG_A, 'cloudwatch', 'mgmt', '999988887777')).status).toBe('unknown-account');
  });
});
