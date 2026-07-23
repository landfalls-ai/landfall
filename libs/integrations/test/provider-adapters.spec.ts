// provider-adapters.spec.ts — feature 018c: Slack + PagerDuty adapters call their
// REAL verify endpoint via an INJECTED fetch (fixture) — connected on success,
// failed on bad token / non-2xx / missing config. No real API call in the gate.
import { SlackIntegrationAdapter, PagerDutyIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number, json: unknown): typeof fetch {
  return (async (url: string) => {
    (fetchReturning as unknown as { lastUrl?: string }).lastUrl = url;
    return { ok, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
}

describe('SlackIntegrationAdapter (feature 018c)', () => {
  const a = new SlackIntegrationAdapter();
  it('declares a secret bot-token field + chat capability', () => {
    expect(a.capabilities).toContain('chat');
    expect(a.configSchema.fields.find((f) => f.key === 'botToken')?.type).toBe('secret');
  });
  it('connected when auth.test returns {ok:true}', async () => {
    const r = await a.verify({ botToken: 'xoxb-1' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, { ok: true, team: 'Acme' }) });
    expect(r).toMatchObject({ ok: true, status: 'connected' });
    expect(r.detail).toContain('Acme');
  });
  it('failed when Slack returns {ok:false,error} or missing token', async () => {
    const bad = await a.verify({ botToken: 'xoxb-bad' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, { ok: false, error: 'invalid_auth' }) });
    expect(bad).toMatchObject({ ok: false, status: 'failed' });
    expect(bad.detail).toContain('invalid_auth');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed'); // no token → no real call
  });
});

describe('PagerDutyIntegrationAdapter (feature 018c)', () => {
  const a = new PagerDutyIntegrationAdapter();
  it('declares a secret api-token field + paging capability', () => {
    expect(a.capabilities).toContain('paging');
    expect(a.configSchema.fields.find((f) => f.key === 'apiToken')?.type).toBe('secret');
  });
  it('connected on 200 /abilities; failed on 401; failed on missing token', async () => {
    expect((await a.verify({ apiToken: 'tok' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, {}) })).status).toBe('connected');
    expect((await a.verify({ apiToken: 'bad' }, { tenantId: 't', fetchImpl: fetchReturning(false, 401, {}) })).status).toBe('failed');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed');
  });
});
