// datadog-adapter.spec.ts — feature 018e: verify via /api/v1/validate (injected fetch).
import { DatadogIntegrationAdapter } from '../src';
function fetchReturning(ok: boolean, status: number, json: unknown = {}): typeof fetch {
  return (async () => ({ ok, status, json: async () => json } as Response)) as unknown as typeof fetch;
}
describe('Datadog adapter (018e)', () => {
  const a = new DatadogIntegrationAdapter();
  it('telemetry capability + secret apiKey + site select', () => {
    expect(a.capabilities).toContain('telemetry');
    expect(a.configSchema.fields.find((f) => f.key === 'apiKey')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'site')?.type).toBe('select');
  });
  it('connected when validate returns {valid:true}; failed on {valid:false}/non-2xx/missing', async () => {
    expect((await a.verify({ apiKey: 'k' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, { valid: true }) })).status).toBe('connected');
    expect((await a.verify({ apiKey: 'bad' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, { valid: false }) })).status).toBe('failed');
    expect((await a.verify({ apiKey: 'x' }, { tenantId: 't', fetchImpl: fetchReturning(false, 403) })).status).toBe('failed');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed');
  });
});
