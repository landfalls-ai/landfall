// azure-adapter.spec.ts — feature 018h: two-legged client-credentials verify
// (token exchange → ARM probe), all via injected fetch (no real API call).
import { AzureIntegrationAdapter } from '../src';

// Sequenced fetch: first call = token endpoint, second = ARM probe.
function seqFetch(steps: Array<{ ok: boolean; status: number; json?: unknown }>): typeof fetch {
  let i = 0;
  return (async () => {
    const s = steps[Math.min(i, steps.length - 1)];
    i += 1;
    return { ok: s.ok, status: s.status, json: async () => s.json ?? {} } as Response;
  }) as unknown as typeof fetch;
}

describe('Azure adapter (018h)', () => {
  const a = new AzureIntegrationAdapter();
  const cfg = { tenantId: 't-123', clientId: 'c-123', clientSecret: 'sek' };

  it('cloud capability + tenant/client text + secret clientSecret', () => {
    expect(a.capabilities).toContain('cloud');
    expect(a.configSchema.fields.find((f) => f.key === 'clientSecret')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'tenantId')?.required).toBe(true);
  });

  // epic #275 (story #278, FR-015/FR-016): telemetry only claimed once genuinely readable —
  // AzureMonitorPlugin/AzureMonitorSourceFactory land in the same change.
  it('declares telemetry now that AzureMonitorPlugin backs it (research.md R6/R10)', () => {
    expect(a.capabilities).toContain('telemetry');
  });

  it('connected when token exchange + ARM probe both succeed', async () => {
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'tok' } }, { ok: true, status: 200, json: { value: [] } }]);
    expect((await a.verify(cfg, { tenantId: 't', fetchImpl })).status).toBe('connected');
  });

  it('failed when token exchange is rejected', async () => {
    const fetchImpl = seqFetch([{ ok: false, status: 401, json: { error: 'invalid_client' } }]);
    const r = await a.verify(cfg, { tenantId: 't', fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.detail).toContain('token exchange');
  });

  it('failed when ARM probe is forbidden (token valid but no role assignment)', async () => {
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'tok' } }, { ok: false, status: 403 }]);
    const r = await a.verify(cfg, { tenantId: 't', fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.detail).toContain('ARM access');
  });

  it('failed when required config is missing', async () => {
    expect((await a.verify({ tenantId: 't' }, { tenantId: 't' })).status).toBe('failed');
  });
});
