// slack-send.contract-spec.ts (T009, US1) — the Slack chat OPERATIONS
// (lookupUserByEmail / sendMessage / chat.update / ensureIncidentChannel) map
// recorded fixtures correctly; descriptors expose NO secret (018 invariant). NO
// real API call (injected fetch).
import { SlackIntegrationAdapter, IntegrationRegistry } from '../src';

function fetchReturning(ok: boolean, status: number, json: unknown): { impl: typeof fetch; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const ctx = { tenantId: 't' };

describe('Slack chat operations (feature 028)', () => {
  const a = new SlackIntegrationAdapter();

  it('lookupUserByEmail: matched → userRef; unmatched → {unmatched:true}', async () => {
    const matched = await a.lookupUserByEmail({ botToken: 'xoxb' }, 'dana@acme.example', { ...ctx, fetchImpl: fetchReturning(true, 200, { ok: true, user: { id: 'U0SLACK1' } }).impl });
    expect(matched).toEqual({ userRef: 'U0SLACK1' });
    const unmatched = await a.lookupUserByEmail({ botToken: 'xoxb' }, 'ghost@acme.example', { ...ctx, fetchImpl: fetchReturning(true, 200, { ok: false, error: 'users_not_found' }).impl });
    expect(unmatched).toEqual({ unmatched: true });
  });

  it('sendMessage posts (chat.postMessage) and returns the message ref', async () => {
    const f = fetchReturning(true, 200, { ok: true, ts: '169.001' });
    const res = await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'status' }, { ...ctx, fetchImpl: f.impl });
    expect(res).toEqual({ ok: true, messageRef: '169.001' });
    expect(f.calls[0].url).toContain('chat.postMessage');
  });

  it('sendMessage with updateRef performs chat.update (in-place refresh, FR-010)', async () => {
    const f = fetchReturning(true, 200, { ok: true, ts: '169.001' });
    await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'new status', updateRef: '169.001' }, { ...ctx, fetchImpl: f.impl });
    expect(f.calls[0].url).toContain('chat.update');
    expect(String(f.calls[0].init?.body)).toContain('169.001');
  });

  it('sendMessage returns ok:false (not throw) on a Slack error so failure is recorded', async () => {
    const res = await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'x' }, { ...ctx, fetchImpl: fetchReturning(true, 200, { ok: false, error: 'channel_not_found' }).impl });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('channel_not_found');
  });

  it('ensureIncidentChannel creates a channel, or binds when name_taken', async () => {
    const created = await a.ensureIncidentChannel({ botToken: 'xoxb' }, { incidentId: 'inc123' }, { ...ctx, fetchImpl: fetchReturning(true, 200, { ok: true, channel: { id: 'C0INC' } }).impl });
    expect(created).toEqual({ channelRef: 'C0INC', created: true });
    const bound = await a.ensureIncidentChannel({ botToken: 'xoxb' }, { incidentId: 'inc123', name: 'inc-123' }, { ...ctx, fetchImpl: fetchReturning(true, 200, { ok: false, error: 'name_taken' }).impl });
    expect(bound.created).toBe(false);
  });

  it('descriptors expose NO secret value (018 invariant)', () => {
    const [desc] = new IntegrationRegistry().register(a).describe('chat');
    const botTokenField = desc.configSchema.fields.find((fld) => fld.key === 'botToken');
    expect(botTokenField?.type).toBe('secret');
    // The descriptor carries only the schema (field names/types), never a
    // configured secret VALUE (the token the user entered).
    expect(JSON.stringify(desc)).not.toContain('xoxb-configured-secret-value');
  });
});
