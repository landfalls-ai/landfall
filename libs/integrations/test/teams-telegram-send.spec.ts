// teams-telegram-send.spec.ts — pluggable-core US4 (research.md R18, review F23):
// the real `sendMessage` on the Teams and Telegram adapters, via an injected
// fetch (the same seam `verify()` has used since 018d). No real call is made.
import { TeamsIntegrationAdapter, TelegramIntegrationAdapter, bindChatPort, teamsAdaptiveCardPayload } from '../src';

interface Captured { url: string; init?: RequestInit }

function capturingFetch(ok: boolean, status: number, json: unknown = {}): { fetchImpl: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('TeamsIntegrationAdapter.sendMessage', () => {
  const a = new TeamsIntegrationAdapter();

  it('posts an Adaptive Card to the configured webhook', async () => {
    const f = capturingFetch(true, 200);
    const r = await a.sendMessage({ webhookUrl: 'https://hook.example/x' }, { channelRef: 'ops', text: 'SEV-2 update' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, messageRef: 'ops' });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe('https://hook.example/x');
    expect(f.calls[0].init?.method).toBe('POST');
    const body = JSON.parse(String(f.calls[0].init?.body));
    expect(body).toEqual(teamsAdaptiveCardPayload('SEV-2 update'));
    expect(body.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(body.attachments[0].content.body[0].text).toBe('SEV-2 update');
  });

  it('a non-2xx is a returned failure, not a throw; a missing URL never calls out', async () => {
    const f = capturingFetch(false, 400);
    expect(await a.sendMessage({ webhookUrl: 'https://hook.example/x' }, { channelRef: '', text: 'x' }, { tenantId: 't', fetchImpl: f.fetchImpl })).toEqual({ ok: false, error: 'Teams webhook HTTP 400' });
    const g = capturingFetch(true, 200);
    expect((await a.sendMessage({}, { channelRef: '', text: 'x' }, { tenantId: 't', fetchImpl: g.fetchImpl })).ok).toBe(false);
    expect(g.calls).toHaveLength(0);
  });

  it('refuses an in-place update (a webhook cannot edit) and declares lookup/channel unsupported', async () => {
    const f = capturingFetch(true, 200);
    const r = await a.sendMessage({ webhookUrl: 'https://hook.example/x' }, { channelRef: '', text: 'x', updateRef: '1' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(r.ok).toBe(false);
    expect(f.calls).toHaveLength(0);
    expect(a.chatCapabilities()).toEqual({ send: true, lookupUser: false, ensureChannel: false });
    const port = bindChatPort(a, { webhookUrl: 'https://hook.example/x' }, 't');
    await expect(port.lookupUser('a@b.c')).rejects.toThrow(/does not support user lookup/);
    await expect(port.ensureChannel({ incidentId: 'i' })).rejects.toThrow(/does not support channel creation/);
  });
});

describe('TelegramIntegrationAdapter.sendMessage', () => {
  const a = new TelegramIntegrationAdapter();

  it('calls the Bot API sendMessage with the bot token and the envelope chat id', async () => {
    const f = capturingFetch(true, 200, { ok: true, result: { message_id: 42 } });
    const r = await a.sendMessage({ botToken: 'TOKEN', chatId: '-1' }, { channelRef: '-100999', text: 'hello' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, messageRef: '42' });
    expect(f.calls[0].url).toBe('https://api.telegram.org/botTOKEN/sendMessage');
    expect(JSON.parse(String(f.calls[0].init?.body))).toEqual({ chat_id: '-100999', text: 'hello' });
  });

  it('falls back to the connection default chat id; no chat id at all never calls out', async () => {
    const f = capturingFetch(true, 200, { ok: true, result: { message_id: 1 } });
    await a.sendMessage({ botToken: 'TOKEN', chatId: '-1' }, { channelRef: '', text: 'hello' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(JSON.parse(String(f.calls[0].init?.body)).chat_id).toBe('-1');
    const g = capturingFetch(true, 200, { ok: true });
    expect((await a.sendMessage({ botToken: 'TOKEN' }, { channelRef: '', text: 'x' }, { tenantId: 't', fetchImpl: g.fetchImpl })).ok).toBe(false);
    expect(g.calls).toHaveLength(0);
  });

  it('edits in place through editMessageText when updateRef names a message', async () => {
    const f = capturingFetch(true, 200, { ok: true, result: { message_id: 7 } });
    await a.sendMessage({ botToken: 'TOKEN' }, { channelRef: '-1', text: 'edited', updateRef: '7' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(f.calls[0].url).toBe('https://api.telegram.org/botTOKEN/editMessageText');
    expect(JSON.parse(String(f.calls[0].init?.body))).toEqual({ chat_id: '-1', text: 'edited', message_id: 7 });
  });

  it('an ok:false body is a returned failure carrying the description, never the token', async () => {
    const f = capturingFetch(true, 200, { ok: false, description: 'Bad Request: chat not found' });
    const r = await a.sendMessage({ botToken: 'TOKEN' }, { channelRef: '-1', text: 'x' }, { tenantId: 't', fetchImpl: f.fetchImpl });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/chat not found/);
    expect(r.error).not.toMatch(/TOKEN/);
    expect(a.chatCapabilities()).toEqual({ send: true, lookupUser: false, ensureChannel: false });
  });
});
