// integrations.service.spec.ts — specs/106-url-ssrf-boundary (epic #331). NEW
// FILE (senior design review S8 note: earlier plan drafts wrongly listed this
// as an existing file to CHANGE). Covers the address/scheme SSRF boundary:
// `checkUrlFields` itself (the per-provider-class AddressPolicy tier, E1),
// and its wiring into `configure`, `healthCheck`, and `patchConfig` (M1 —
// this route used to bypass the check entirely).
//
// Uses the SERVICE's own real internal registry (never injectable — built in
// the constructor) so these tests exercise the REAL `aws`/`buzz`/`prometheus`/
// `mock` adapter schemas, not synthetic fixtures. `checkUrlFields` never calls
// `adapter.verify()`, so none of these tests touch the network — every
// address used is an IP literal (no DNS resolution needed) or is refused at
// the pre-resolution hostname/scheme stage.
import { BadRequestException } from '@nestjs/common';
import { AwsIntegrationAdapter } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

// specs/335-mock-adapter-registry-decision: `mock` is registered only under an
// explicit opt-in flag now — this suite deliberately exercises the REAL `mock`
// adapter (see the header above), so it opts in exactly the way
// `marketplace.integration-spec.ts` already does for `LANDFALL_FAKE_SOURCE`.
const previousMockFlag = process.env.LANDFALL_MOCK_PROVIDER;
beforeAll(() => {
  process.env.LANDFALL_MOCK_PROVIDER = '1';
});
afterAll(() => {
  if (previousMockFlag === undefined) delete process.env.LANDFALL_MOCK_PROVIDER;
  else process.env.LANDFALL_MOCK_PROVIDER = previousMockFlag;
});

function build(opts: { allowInsecureUrls?: boolean } = {}) {
  const saved: unknown[] = [];
  const stored = new Map<string, Record<string, unknown>>();
  const key = (tenantId: string, id: string, connectionId: string) => `${tenantId}:${id}:${connectionId}`;
  const store = {
    list: async (tenantId: string) => [...stored.values()].filter((r) => (r as { tenantId?: string }).tenantId === tenantId || true),
    save: async (tenantId: string, row: Record<string, unknown>) => {
      saved.push({ tenantId, row });
      stored.set(key(tenantId, row.integrationId as string, row.connectionId as string), { ...row, tenantId });
    },
    get: async (tenantId: string, id: string, connectionId: string) => stored.get(key(tenantId, id, connectionId)),
    remove: async () => undefined,
    recordHealth: async () => undefined,
  };
  const prisma = { $queryRaw: async () => [{ id: 'tenant-1' }] };
  const mailer = {};
  const config = { integrations: { allowInsecureUrls: Boolean(opts.allowInsecureUrls) } };
  // The REAL AWS adapter (its `configSchema` is what `checkUrlFields('aws', ...)`
  // must see, including the real `endpoint` url field) — safe here because
  // `checkUrlFields` never calls `adapter.verify()`, so no real STS call happens.
  const awsAdapter = new AwsIntegrationAdapter();
  const githubAdapter = { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } };
  const githubAppAuth = {};
  const analytics = { capture: () => undefined };
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    mailer as never,
    config as never,
    awsAdapter as never,
    githubAdapter as never,
    githubAppAuth as never,
    analytics as never,
  );
  return { service, saved, stored };
}

async function refusal(fn: () => Promise<unknown>): Promise<{ error: string; field: string; reason: string } | undefined> {
  try {
    await fn();
    return undefined;
  } catch (e) {
    if (e instanceof BadRequestException) return e.getResponse() as { error: string; field: string; reason: string };
    throw e;
  }
}

describe('IntegrationsService.checkUrlFields — per-provider-class AddressPolicy (E1)', () => {
  it('refuses a private-network address for a STRICT provider (AWS endpoint, public-only tier)', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('aws', { endpoint: 'https://10.0.0.5/' });
    expect(r).toEqual({ error: 'url_refused', field: 'endpoint', reason: 'private' });
  });

  it('refuses cloud metadata for AWS regardless of tier', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('aws', { endpoint: 'https://169.254.169.254/' });
    expect(r).toEqual({ error: 'url_refused', field: 'endpoint', reason: 'link-local' });
  });

  it('ALLOWS the same private-network address for a LAX provider (Prometheus baseUrl, allow-private tier)', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('prometheus', { baseUrl: 'https://10.0.0.5:9090' });
    expect(r).toBeUndefined();
  });

  it('ALLOWS a private-network address for Loki/Grafana/remote-source too', async () => {
    const { service } = build();
    expect(await service.checkUrlFields('loki', { baseUrl: 'https://10.0.0.5:3100' })).toBeUndefined();
    expect(await service.checkUrlFields('grafana', { baseUrl: 'https://10.0.0.5:3000', serviceAccountToken: 'x' })).toBeUndefined();
    expect(
      await service.checkUrlFields('remote-source', { baseUrl: 'https://10.0.0.5:8443', transport: 'http' }),
    ).toBeUndefined();
  });

  it('still refuses cloud metadata for a LAX provider — the tier never widens link-local', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('prometheus', { baseUrl: 'https://169.254.169.254/' });
    expect(r).toEqual({ error: 'url_refused', field: 'baseUrl', reason: 'link-local' });
  });

  it('refuses a private-network Buzz relay URL — Buzz keeps the strict tier even though it is a chat provider', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('buzz', { relayUrl: 'https://10.0.0.5/', channelId: 'x' });
    expect(r).toEqual({ error: 'url_refused', field: 'relayUrl', reason: 'private' });
  });

  it('refuses a forbidden address for the mock adapter (arbitrary admin-typed baseUrl, strict tier)', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('mock', { apiKey: 'k', baseUrl: 'https://169.254.169.254/' });
    expect(r).toEqual({ error: 'url_refused', field: 'baseUrl', reason: 'link-local' });
  });

  it('refuses an unparseable URL as reason "unparseable"', async () => {
    const { service } = build();
    const r = await service.checkUrlFields('aws', { endpoint: 'not a url at all' });
    expect(r).toEqual({ error: 'url_refused', field: 'endpoint', reason: 'unparseable' });
  });

  it('skips an absent optional field without refusing', async () => {
    const { service } = build();
    expect(await service.checkUrlFields('aws', { region: 'us-east-1' })).toBeUndefined();
    expect(await service.checkUrlFields('mock', { apiKey: 'k' })).toBeUndefined();
  });

  it('refuses http:// by default, even for a lax-tier provider, unless allowInsecureUrls is set', async () => {
    const { service } = build({ allowInsecureUrls: false });
    const r = await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.0.5:9090' });
    expect(r).toEqual({ error: 'url_refused', field: 'baseUrl', reason: 'scheme_not_https' });
  });

  it('composes allowInsecureUrls (dev exemption) with the address-policy tier for http://', async () => {
    const { service } = build({ allowInsecureUrls: true });
    expect(await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.0.5:9090' })).toBeUndefined();
    // A strict-tier provider still gets the dev-exemption widening for private
    // addresses (that part is orthogonal to the E1 tier), but link-local NEVER
    // widens, dev exemption or not.
    expect(await service.checkUrlFields('aws', { endpoint: 'http://10.0.0.5/' })).toBeUndefined();
    expect(await service.checkUrlFields('aws', { endpoint: 'http://169.254.169.254/' })).toEqual({
      error: 'url_refused',
      field: 'endpoint',
      reason: 'link-local',
    });
  });

  it('returns undefined for an unknown provider id (refused elsewhere, with its own message)', async () => {
    const { service } = build();
    expect(await service.checkUrlFields('not-a-real-provider', { anything: 'https://169.254.169.254/' })).toBeUndefined();
  });
});

describe('IntegrationsService.configure — wires checkUrlFields in before verify/store.save (US1)', () => {
  it('refuses a forbidden mock baseUrl and never calls store.save', async () => {
    const { service, saved } = build();
    await expect(
      service.configure('landfall', 'mock', { apiKey: 'k', baseUrl: 'https://169.254.169.254/' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saved).toHaveLength(0);
  });

  it('proceeds to save when the url field is absent (mock has no baseUrl)', async () => {
    const { service, saved } = build();
    await service.configure('landfall', 'mock', { apiKey: 'k' });
    expect(saved).toHaveLength(1);
  });
});

describe('IntegrationsService.healthCheck — the SAME check applies to the pre-save probe (US2)', () => {
  it('refuses a health-check whose wizard-supplied config names a forbidden address, with no prior connection', async () => {
    const { service } = build();
    await expect(
      service.healthCheck('landfall', 'mock', { apiKey: 'k', baseUrl: 'https://169.254.169.254/' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a health-check against a STORED connection whose url field is forbidden ("test what\'s stored" path)', async () => {
    const { service } = build();
    // Bypass configure()'s own guard to plant a row store.save alone would
    // reject today — simulating a row that predates this feature.
    await (service as unknown as { store: { save: (t: string, r: unknown) => Promise<void> } }).store.save('tenant-1', {
      integrationId: 'mock',
      connectionId: 'default',
      configured: true,
      nonSecrets: { baseUrl: 'https://169.254.169.254/' },
      secretKeys: ['apiKey'],
      secrets: { apiKey: 'k' },
      configuredAt: new Date().toISOString(),
    });
    await expect(service.healthCheck('landfall', 'mock', {})).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('IntegrationsService.patchConfig — M1 fix: this route used to bypass the check entirely', () => {
  it('refuses a merge-patch that would persist a forbidden address', async () => {
    const { service } = build();
    await service.configure('landfall', 'mock', { apiKey: 'k' });
    const refused = await refusal(() => service.patchConfig('landfall', 'mock', 'default', { baseUrl: 'https://169.254.169.254/' }));
    expect(refused).toEqual({ error: 'url_refused', field: 'baseUrl', reason: 'link-local' });
  });

  it('still allows an ordinary non-url patch through unchanged', async () => {
    const { service } = build();
    await service.configure('landfall', 'mock', { apiKey: 'k' });
    const view = await service.patchConfig('landfall', 'mock', 'default', { someExtraField: 'x' });
    expect(view.nonSecrets).toMatchObject({ someExtraField: 'x' });
  });
});
