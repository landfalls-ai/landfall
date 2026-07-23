// opsgenie-teams-telegram.spec.ts — feature 018d: real verify() via injected fetch.
import { OpsgenieIntegrationAdapter, TelegramIntegrationAdapter, TeamsIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number, json: unknown = {}): typeof fetch {
  return (async () => ({ ok, status, json: async () => json } as Response)) as unknown as typeof fetch;
}
const ctxOk = (json?: unknown) => ({ tenantId: 't', fetchImpl: fetchReturning(true, 200, json) });

describe('Opsgenie adapter (018d)', () => {
  const a = new OpsgenieIntegrationAdapter();
  it('paging capability + secret apiKey', () => { expect(a.capabilities).toContain('paging'); expect(a.configSchema.fields[0].type).toBe('secret'); });
  it('connected on 200, failed on 401, failed on missing key', async () => {
    expect((await a.verify({ apiKey: 'k' }, ctxOk())).status).toBe('connected');
    expect((await a.verify({ apiKey: 'bad' }, { tenantId: 't', fetchImpl: fetchReturning(false, 401) })).status).toBe('failed');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed');
  });
});

describe('Telegram adapter (018d)', () => {
  const a = new TelegramIntegrationAdapter();
  it('connected when getMe ok:true; failed on ok:false / missing token', async () => {
    const good = await a.verify({ botToken: 't' }, ctxOk({ ok: true, result: { username: 'landfall_bot' } }));
    expect(good).toMatchObject({ ok: true, status: 'connected' });
    expect(good.detail).toContain('landfall_bot');
    expect((await a.verify({ botToken: 'bad' }, ctxOk({ ok: false, description: 'Unauthorized' })).then((r) => r.status))).toBe('failed');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed');
  });
});

describe('Teams adapter (018d)', () => {
  const a = new TeamsIntegrationAdapter();
  it('chat capability + secret webhookUrl; connected when the webhook returns 200', async () => {
    expect(a.capabilities).toContain('chat');
    expect((await a.verify({ webhookUrl: 'https://x/hook' }, ctxOk())).status).toBe('connected');
    expect((await a.verify({}, { tenantId: 't' })).status).toBe('failed');
  });
});
