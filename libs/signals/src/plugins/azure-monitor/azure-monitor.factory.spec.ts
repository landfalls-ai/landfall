// azure-monitor.factory.spec.ts, epic #275 (story #278): AzureMonitorSourceFactory's
// buildFrom() token exchange, via injected fetch. No real Azure AD tenant is contacted.
import { SourceConfigError } from '../factory';
import { AzureMonitorSourceFactory } from './factory';
import { AzureMonitorPlugin } from './azure-monitor.plugin';
import { createDefaultSourceFactoryRegistry } from '../../registry/default-factories';
import { AzureIntegrationAdapter } from '@landfall/integrations';

function seqFetch(steps: Array<{ ok: boolean; status: number; json?: unknown }>): typeof fetch {
  let i = 0;
  return (async () => {
    const s = steps[Math.min(i, steps.length - 1)];
    i += 1;
    return { ok: s.ok, status: s.status, json: async () => s.json ?? {} } as Response;
  }) as unknown as typeof fetch;
}

const CONFIG = { tenantId: 't-123', clientId: 'c-123', clientSecret: 'sek' };

describe('AzureMonitorSourceFactory (senior design review M1: ONE token exchange, ARM scope only)', () => {
  it('sourceId/integrationId/proxyKey (research.md R0/S1: sourceId ≠ integrationId)', () => {
    const f = new AzureMonitorSourceFactory();
    expect(f.sourceId).toBe('azure-monitor');
    expect(f.integrationId).toBe('azure');
    expect(f.proxyKey).toBe('azure');
  });

  it('buildFrom exchanges one ARM-scoped token and constructs the plugin', async () => {
    const f = new AzureMonitorSourceFactory();
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'arm-tok' } }]);
    const plugin = await f.buildFrom(CONFIG, {}, { fetchImpl });
    expect(plugin).toBeInstanceOf(AzureMonitorPlugin);
    expect(plugin.source).toBe('azure-monitor');
  });

  it('the token request scope is ARM only — never api.loganalytics.io (senior design review M1)', async () => {
    const f = new AzureMonitorSourceFactory();
    let sentBody = '';
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      sentBody = String(init?.body ?? '');
      return { ok: true, status: 200, json: async () => ({ access_token: 'arm-tok' }) } as Response;
    }) as unknown as typeof fetch;
    await f.buildFrom(CONFIG, {}, { fetchImpl });
    const params = new URLSearchParams(sentBody);
    expect(params.get('scope')).toBe('https://management.azure.com/.default');
  });

  it('refuses invalid config (SourceConfigError, fail closed)', async () => {
    const f = new AzureMonitorSourceFactory();
    await expect(f.buildFrom({ tenantId: '', clientId: '', clientSecret: '' }, {}, {})).rejects.toBeInstanceOf(SourceConfigError);
  });

  it('refuses a non-2xx token exchange', async () => {
    const f = new AzureMonitorSourceFactory();
    const fetchImpl = seqFetch([{ ok: false, status: 401, json: { error: 'invalid_client', error_description: 'revoked secret' } }]);
    await expect(f.buildFrom(CONFIG, {}, { fetchImpl })).rejects.toThrow(/azure token exchange HTTP 401/);
  });

  it('refuses a response missing access_token', async () => {
    const f = new AzureMonitorSourceFactory();
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: {} }]);
    await expect(f.buildFrom(CONFIG, {}, { fetchImpl })).rejects.toThrow(/no access_token/);
  });

  // research.md R6/R10: this feature's own local, self-contained FR-016 assertion — story
  // #276's cross-provider standing check has not shipped yet (0/12 sub-issues).
  it('FR-016: telemetry capability and readability agree (local assertion, story #276 not yet live)', () => {
    expect(new AzureIntegrationAdapter().capabilities).toContain('telemetry');
    expect(createDefaultSourceFactoryRegistry().has('azure-monitor')).toBe(true);
  });
});
