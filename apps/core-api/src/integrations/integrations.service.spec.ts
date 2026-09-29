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
import * as dns from 'node:dns';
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

function build(opts: { allowInsecureUrls?: boolean; privateHttp?: { orgIds: string[]; cidrs: string[] } } = {}) {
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
  const config = {
    integrations: { allowInsecureUrls: Boolean(opts.allowInsecureUrls) },
    ...(opts.privateHttp ? { integrationsPrivateHttp: opts.privateHttp } : {}),
  };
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

// Epic #640, senior design review M2/M3/M4 (research.md R0/R4): the new,
// generic `IntegrationAdapter.validateReferences` hook, wired into BOTH
// `configure`/`configureForTenant` and `patchConfig` (M3 — patchConfig used to
// bypass every adapter-specific check, the identical bug class #331's own
// senior review already caught once for `checkUrlFields`). Monkeypatches
// whichever adapter instance the SERVICE'S OWN internal registry already
// holds (reached via `(service as unknown as {...})`, the same idiom already
// used above for `store`) so these tests exercise the real wiring without a
// real PagerDuty network call.
type ValidateReferencesImpl = jest.Mock<Promise<string | undefined>, [Record<string, unknown>, { tenantId: string }]>;

function withFakeValidateReferences(service: ReturnType<typeof build>['service'], id: string, impl: ValidateReferencesImpl) {
  const adapter = (service as unknown as { registry: { get: (id: string) => { validateReferences?: ValidateReferencesImpl } | undefined } }).registry.get(id);
  if (!adapter) throw new Error(`test setup error: adapter "${id}" not registered`);
  adapter.validateReferences = impl;
}

describe('IntegrationsService — validateReferences wiring (senior design review M2/M3/M4)', () => {
  it('configureForTenant calls validateReferences AFTER checkUrlFields (S4), and rejects the save on a returned reason', async () => {
    const { service, saved } = build();
    const validateReferences = jest.fn().mockResolvedValue('categoryEscalationPolicies: PBAD does not resolve');
    withFakeValidateReferences(service, 'pagerduty', validateReferences);

    await expect(
      service.configure('landfall', 'pagerduty', { apiToken: 'tok', categoryEscalationPolicies: 'security=PBAD' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saved).toHaveLength(0);
    expect(validateReferences).toHaveBeenCalledWith(
      expect.objectContaining({ apiToken: 'tok', categoryEscalationPolicies: 'security=PBAD' }),
      expect.objectContaining({ tenantId: expect.any(String) }),
    );
  });

  it('configureForTenant proceeds to save when validateReferences resolves undefined', async () => {
    const { service, saved } = build();
    withFakeValidateReferences(service, 'pagerduty', jest.fn().mockResolvedValue(undefined));
    await service.configure('landfall', 'pagerduty', { apiToken: 'tok', categoryEscalationPolicies: 'security=PGOOD' });
    expect(saved).toHaveLength(1);
  });

  it('patchConfig ALSO calls validateReferences (M3) — a patch adding ONLY categoryEscalationPolicies, no secret resubmitted, still gets checked using the STORED token', async () => {
    const { service } = build();
    // First save WITHOUT categoryEscalationPolicies — a real apiToken is stored.
    withFakeValidateReferences(service, 'pagerduty', jest.fn().mockResolvedValue(undefined));
    await service.configure('landfall', 'pagerduty', { apiToken: 'real-secret-token' });

    const validateReferences = jest.fn().mockResolvedValue(undefined);
    withFakeValidateReferences(service, 'pagerduty', validateReferences);
    await service.patchConfig('landfall', 'pagerduty', 'default', { categoryEscalationPolicies: 'security=PSEC001' });

    expect(validateReferences).toHaveBeenCalledTimes(1);
    const [calledWithConfig] = validateReferences.mock.calls[0] as [Record<string, unknown>, unknown];
    // The merged, SECRET-COMPLETED config: the stored apiToken is present even
    // though `partial` (the patch body) never resubmitted it.
    expect(calledWithConfig).toMatchObject({ apiToken: 'real-secret-token', categoryEscalationPolicies: 'security=PSEC001' });
  });

  it('patchConfig rejects the merge when validateReferences returns a reason, and never persists it', async () => {
    const { service, stored } = build();
    withFakeValidateReferences(service, 'pagerduty', jest.fn().mockResolvedValue(undefined));
    await service.configure('landfall', 'pagerduty', { apiToken: 'tok' });

    withFakeValidateReferences(service, 'pagerduty', jest.fn().mockResolvedValue('categoryEscalationPolicies: PBAD does not resolve'));
    await expect(
      service.patchConfig('landfall', 'pagerduty', 'default', { categoryEscalationPolicies: 'security=PBAD' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const row = [...stored.values()].find((r) => r.integrationId === 'pagerduty') as { nonSecrets: Record<string, unknown> };
    expect(row.nonSecrets.categoryEscalationPolicies).toBeUndefined();
  });

  it('an adapter with no validateReferences member is unaffected by either call site', async () => {
    const { service, saved } = build();
    // The mock adapter has no validateReferences at all — must not throw on the `?.()` call.
    await service.configure('landfall', 'mock', { apiKey: 'k' });
    await service.patchConfig('landfall', 'mock', 'default', { someExtraField: 'y' });
    expect(saved).toHaveLength(2); // configure + patchConfig's save, neither refused
  });

  it('validateReferences runs AFTER checkUrlFields (S4) — a url refusal short-circuits before it is ever called', async () => {
    const { service } = build();
    const validateReferences = jest.fn().mockResolvedValue(undefined);
    withFakeValidateReferences(service, 'mock', validateReferences);
    await expect(
      service.configure('landfall', 'mock', { apiKey: 'k', baseUrl: 'https://169.254.169.254/' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(validateReferences).not.toHaveBeenCalled();
  });

  // spec.md Acceptance Scenario 1.4: "Given an org with a category-specific
  // mapping already configured, When an admin removes it, Then incidents of
  // that category revert to the org's default chain, same as if the mapping
  // had never existed."
  it('Acceptance Scenario 1.4: patchConfig with categoryEscalationPolicies cleared removes the mapping, default policy untouched', async () => {
    const { service } = build();
    withFakeValidateReferences(service, 'pagerduty', jest.fn().mockResolvedValue(undefined));
    await service.configure('landfall', 'pagerduty', {
      apiToken: 'tok',
      escalationPolicyIds: 'PDEFAULT',
      categoryEscalationPolicies: 'security=PSEC001',
    });

    const view = await service.patchConfig('landfall', 'pagerduty', 'default', { categoryEscalationPolicies: '' });
    expect(view.nonSecrets.categoryEscalationPolicies).toBe('');
    expect(view.nonSecrets.escalationPolicyIds).toBe('PDEFAULT'); // default policy: completely unaffected
  });
});

// The per-connection `allowPlainHttpPrivate` opt-in: production's only path to a
// plain-http self-hosted Prometheus/Loki/Grafana/remote source. `allowInsecureUrls`
// stays OFF in every case below, which is what production looks like. The prisma
// stand-in resolves every slug to tenant 'tenant-1'.
const TENANT = 'tenant-1';
const LISTED = { orgIds: [TENANT], cidrs: ['10.0.0.0/8', '192.168.0.0/16', '172.16.0.0/12', 'fd00::/8'] };

describe('IntegrationsService.checkUrlFields — allowPlainHttpPrivate is gated by the deployment', () => {
  it('refuses plain http to a private address by default, as today', async () => {
    const { service } = build();
    expect(await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.1.60:9090' }, TENANT)).toEqual({
      error: 'url_refused',
      field: 'baseUrl',
      reason: 'scheme_not_https',
    });
  });

  it('treats the opt-in as off when the deployment lists no organization (the default)', async () => {
    const { service } = build();
    expect(
      await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: true }, TENANT),
    ).toMatchObject({ reason: 'scheme_not_https' });
  });

  it('treats the opt-in as off for an organization the deployment does not list', async () => {
    const { service } = build({ privateHttp: { orgIds: ['some-other-tenant'], cidrs: LISTED.cidrs } });
    expect(
      await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: true }, TENANT),
    ).toMatchObject({ reason: 'scheme_not_https' });
  });

  it('treats the opt-in as off when no tenant is supplied (the Buzz call shape)', async () => {
    const { service } = build({ privateHttp: LISTED });
    expect(
      await service.checkUrlFields('prometheus', { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: true }),
    ).toMatchObject({ reason: 'scheme_not_https' });
  });

  it.each([
    ['prometheus', { baseUrl: 'http://10.0.1.60:9090' }],
    ['loki', { baseUrl: 'http://192.168.10.4:3100' }],
    ['grafana', { baseUrl: 'http://172.20.0.3:3000', serviceAccountToken: 'x' }],
    ['remote-source', { baseUrl: 'http://[fd00::60]:8080', transport: 'http' }],
  ])('allows %s for a listed organization, inside a listed CIDR (boolean or form string)', async (id, config) => {
    const { service } = build({ privateHttp: LISTED });
    expect(await service.checkUrlFields(id, { ...config, allowPlainHttpPrivate: true }, TENANT)).toBeUndefined();
    expect(await service.checkUrlFields(id, { ...config, allowPlainHttpPrivate: 'true' }, TENANT)).toBeUndefined();
    expect(await service.checkUrlFields(id, { ...config, allowPlainHttpPrivate: 'false' }, TENANT)).toMatchObject({
      reason: 'scheme_not_https',
    });
  });

  it('refuses a listed organization reaching a private address outside the listed CIDRs', async () => {
    const { service } = build({ privateHttp: { orgIds: [TENANT], cidrs: ['10.0.1.60/32'] } });
    expect(
      await service.checkUrlFields('loki', { baseUrl: 'http://10.0.1.60:3100', allowPlainHttpPrivate: true }, TENANT),
    ).toBeUndefined();
    expect(
      await service.checkUrlFields('loki', { baseUrl: 'http://10.0.9.9:3100', allowPlainHttpPrivate: true }, TENANT),
    ).toMatchObject({ reason: 'scheme_not_https' });
  });

  it.each([
    ['http://8.8.8.8:9090', 'scheme_not_https'],
    ['http://100.64.0.1:9090', 'scheme_not_https'],
    ['http://127.0.0.1:9090', 'loopback'],
    ['http://169.254.169.254/', 'link-local'],
  ])('still refuses %s even when the deployment lists a covering CIDR (reason %s)', async (baseUrl, reason) => {
    const { service } = build({
      privateHttp: { orgIds: [TENANT], cidrs: ['0.0.0.0/0', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10'] },
    });
    expect(await service.checkUrlFields('prometheus', { baseUrl, allowPlainHttpPrivate: true }, TENANT)).toEqual({
      error: 'url_refused',
      field: 'baseUrl',
      reason,
    });
  });

  it('has no effect on a strict-tier provider (AWS endpoint): no private address is reachable there at all', async () => {
    const { service } = build({ privateHttp: LISTED });
    expect(
      await service.checkUrlFields('aws', { endpoint: 'http://10.0.0.5/', allowPlainHttpPrivate: true }, TENANT),
    ).toMatchObject({ error: 'url_refused', field: 'endpoint' });
  });
});

describe('IntegrationsService — a request for the opt-in on an unlisted organization is refused clearly', () => {
  const NOT_ENABLED = 'plain http to a private address is not enabled for this organization on this deployment';

  it('configure refuses it and saves nothing', async () => {
    const { service, saved } = build();
    await expect(
      service.configure('landfall', 'prometheus', { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: true }),
    ).rejects.toThrow(NOT_ENABLED);
    expect(saved).toHaveLength(0);
  });

  it('a wizard Test connection refuses it', async () => {
    const { service } = build({ privateHttp: { orgIds: ['someone-else'], cidrs: ['10.0.0.0/8'] } });
    await expect(
      service.healthCheck('landfall', 'loki', { baseUrl: 'http://10.0.1.60:3100', allowPlainHttpPrivate: 'true' }),
    ).rejects.toThrow(NOT_ENABLED);
  });

  it('patchConfig refuses turning it on, but still lets an admin turn it off', async () => {
    const { service, stored } = build();
    stored.set('tenant-1:prometheus:default', {
      tenantId: TENANT,
      integrationId: 'prometheus',
      connectionId: 'default',
      configured: true,
      nonSecrets: { baseUrl: 'https://10.0.0.5:9090', allowPlainHttpPrivate: true },
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
    });
    await expect(
      service.patchConfig('landfall', 'prometheus', 'default', { allowPlainHttpPrivate: true }),
    ).rejects.toThrow(NOT_ENABLED);
    const view = await service.patchConfig('landfall', 'prometheus', 'default', { allowPlainHttpPrivate: false });
    expect(view.nonSecrets).toMatchObject({ allowPlainHttpPrivate: false });
  });

  it('patchConfig judges the stored opt-in and the patched URL together for a listed organization', async () => {
    const { service, stored } = build({ privateHttp: LISTED });
    stored.set('tenant-1:prometheus:default', {
      tenantId: TENANT,
      integrationId: 'prometheus',
      connectionId: 'default',
      configured: true,
      nonSecrets: { baseUrl: 'https://10.0.0.5:9090', allowPlainHttpPrivate: true },
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
    });
    const view = await service.patchConfig('landfall', 'prometheus', 'default', { baseUrl: 'http://10.0.1.60:9090' });
    expect(view.nonSecrets).toMatchObject({ baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: true });
    const refused = await refusal(() =>
      service.patchConfig('landfall', 'prometheus', 'default', { allowPlainHttpPrivate: false }),
    );
    expect(refused).toEqual({ error: 'url_refused', field: 'baseUrl', reason: 'scheme_not_https' });
  });
});

describe('IntegrationsService.listProviders — the checkbox is offered only where the deployment enables it', () => {
  const fieldKeys = async (service: IntegrationsService, id: string) =>
    (await service.listProviders('landfall')).providers.find((p) => p.id === id)!.configSchema.fields.map((f) => f.key);

  it('hides allowPlainHttpPrivate from an organization the deployment does not list', async () => {
    const { service } = build();
    for (const id of ['prometheus', 'loki', 'grafana', 'remote-source']) {
      expect(await fieldKeys(service, id)).not.toContain('allowPlainHttpPrivate');
    }
  });

  it('shows it to a listed organization', async () => {
    const { service } = build({ privateHttp: LISTED });
    for (const id of ['prometheus', 'loki', 'grafana', 'remote-source']) {
      expect(await fieldKeys(service, id)).toContain('allowPlainHttpPrivate');
    }
  });
});

describe('IntegrationsService — Test connection and save-time verify use the guarded fetch', () => {
  // DNS rebinding between checkUrlFields and the verify call: the first answer is a
  // permitted private address, the second is the cloud metadata service. An
  // unguarded verify (the global fetch) would follow it; the guarded one refuses
  // before connecting.
  const originalLookup = dns.promises.lookup;
  const originalFetch = globalThis.fetch;
  let globalFetch: jest.Mock;

  beforeEach(() => {
    let lookups = 0;
    (dns.promises as { lookup: unknown }).lookup = async () => {
      lookups += 1;
      return lookups === 1 ? [{ address: '10.0.1.60', family: 4 }] : [{ address: '169.254.169.254', family: 4 }];
    };
    globalFetch = jest.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = globalFetch as unknown as typeof fetch;
  });

  afterEach(() => {
    (dns.promises as { lookup: unknown }).lookup = originalLookup;
    globalThis.fetch = originalFetch;
  });

  it('a Test connection for prometheus is refused by the guard, never the global fetch', async () => {
    const { service } = build();
    const result = await service.healthCheck('landfall', 'prometheus', { baseUrl: 'https://prom.example.com:9090' });
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/forbidden address/);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('configure (verify before save) for grafana is refused by the guard and saves nothing', async () => {
    const { service, saved } = build();
    await expect(
      service.configure('landfall', 'grafana', { baseUrl: 'https://grafana.example.com', serviceAccountToken: 'glsa_x' }),
    ).rejects.toThrow(/forbidden address/);
    expect(globalFetch).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });
});
