// coralogix-adapter.spec.ts — feature 018g: verify via GET /actions/actions/v2
// with Bearer auth against the region host (injected fetch; no real API call).
import { CoralogixIntegrationAdapter } from '../src';
function fetchReturning(ok: boolean, status: number): typeof fetch {
  return (async () => ({ ok, status, json: async () => ({}) } as Response)) as unknown as typeof fetch;
}
describe('Coralogix adapter (018g)', () => {
  const a = new CoralogixIntegrationAdapter();
  it('telemetry capability + secret apiKey + region-domain select', () => {
    expect(a.capabilities).toContain('telemetry');
    expect(a.configSchema.fields.find((f) => f.key === 'apiKey')?.type).toBe('secret');
    const dom = a.configSchema.fields.find((f) => f.key === 'domain');
    expect(dom?.type).toBe('select');
    expect(dom?.options).toContain('coralogix.com');
  });
  it('connected on 2xx; failed on 401/403, other non-2xx, missing key, or unknown domain', async () => {
    const ctx = (ok: boolean, status: number) => ({ tenantId: 't', fetchImpl: fetchReturning(ok, status) });
    expect((await a.verify({ apiKey: 'k', domain: 'coralogix.com' }, ctx(true, 200))).status).toBe('connected');
    expect((await a.verify({ apiKey: 'bad', domain: 'coralogix.com' }, ctx(false, 401))).status).toBe('failed');
    expect((await a.verify({ apiKey: 'x', domain: 'coralogix.com' }, ctx(false, 500))).status).toBe('failed');
    expect((await a.verify({ domain: 'coralogix.com' }, ctx(true, 200))).status).toBe('failed');
    expect((await a.verify({ apiKey: 'k', domain: 'evil.example.com' }, ctx(true, 200))).status).toBe('failed');
  });
});
