// slack-send.contract-spec.ts (T009, US1) — the Slack chat OPERATIONS
// (lookupUserByEmail / sendMessage / chat.update / ensureIncidentChannel) map
// correctly; descriptors expose NO secret (018 invariant). Uses an INJECTED FAKE
// @slack/web-api WebClient — NO real slack.com call.
import { SlackIntegrationAdapter, IntegrationRegistry, type SlackWebClientLike } from '../src';

interface FakeState {
  postMessage: { ok?: boolean; ts?: string; error?: string } | Error;
  update: { ok?: boolean; ts?: string; error?: string } | Error;
  create: { ok?: boolean; channel?: { id?: string }; error?: string } | Error;
  lookup: { ok?: boolean; user?: { id?: string }; error?: string } | Error;
}

interface FakeCapture {
  factory: (token: string) => SlackWebClientLike;
  tokens: string[];
  calls: Array<{ method: string; args: unknown }>;
}

function fakeSlack(state: Partial<FakeState>): FakeCapture {
  const tokens: string[] = [];
  const calls: Array<{ method: string; args: unknown }> = [];
  const resolveOrThrow = async <T>(v: T | Error): Promise<T> => {
    if (v instanceof Error) throw v;
    return v;
  };
  const factory = (token: string): SlackWebClientLike => {
    tokens.push(token);
    return {
      chat: {
        async postMessage(args) { calls.push({ method: 'chat.postMessage', args }); return resolveOrThrow(state.postMessage ?? { ok: true, ts: '169.001' }); },
        async update(args) { calls.push({ method: 'chat.update', args }); return resolveOrThrow(state.update ?? { ok: true, ts: '169.001' }); },
      },
      conversations: {
        async create(args) { calls.push({ method: 'conversations.create', args }); return resolveOrThrow(state.create ?? { ok: true, channel: { id: 'C0INC' } }); },
      },
      users: {
        async lookupByEmail(args) { calls.push({ method: 'users.lookupByEmail', args }); return resolveOrThrow(state.lookup ?? { ok: true, user: { id: 'U0SLACK1' } }); },
      },
    };
  };
  return { factory, tokens, calls };
}

describe('Slack chat operations (feature 028, @slack/web-api)', () => {
  it('lookupUserByEmail: matched → userRef; unmatched → {unmatched:true}', async () => {
    const matched = new SlackIntegrationAdapter(fakeSlack({ lookup: { ok: true, user: { id: 'U0SLACK1' } } }).factory);
    expect(await matched.lookupUserByEmail({ botToken: 'xoxb' }, 'dana@acme.example', { tenantId: 't' })).toEqual({ userRef: 'U0SLACK1' });
    // users_not_found surfaces as a thrown WebAPIPlatformError → adapter returns unmatched.
    const notFound = new SlackIntegrationAdapter(fakeSlack({ lookup: Object.assign(new Error('platform'), { data: { error: 'users_not_found' } }) }).factory);
    expect(await notFound.lookupUserByEmail({ botToken: 'xoxb' }, 'ghost@acme.example', { tenantId: 't' })).toEqual({ unmatched: true });
  });

  it('sendMessage posts (chat.postMessage) and returns the message ref', async () => {
    const f = fakeSlack({ postMessage: { ok: true, ts: '169.001' } });
    const a = new SlackIntegrationAdapter(f.factory);
    const res = await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'status' }, { tenantId: 't' });
    expect(res).toEqual({ ok: true, messageRef: '169.001' });
    expect(f.calls[0].method).toBe('chat.postMessage');
    expect(f.tokens[0]).toBe('xoxb');
  });

  it('sendMessage with updateRef performs chat.update (in-place refresh, FR-010)', async () => {
    const f = fakeSlack({ update: { ok: true, ts: '169.001' } });
    const a = new SlackIntegrationAdapter(f.factory);
    await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'new status', updateRef: '169.001' }, { tenantId: 't' });
    expect(f.calls[0].method).toBe('chat.update');
    expect(f.calls[0].args).toMatchObject({ channel: 'C0INC', ts: '169.001' });
  });

  it('sendMessage returns ok:false (not throw) on a Slack error so failure is recorded', async () => {
    const a = new SlackIntegrationAdapter(fakeSlack({ postMessage: Object.assign(new Error('platform'), { data: { error: 'channel_not_found' } }) }).factory);
    const res = await a.sendMessage({ botToken: 'xoxb' }, { channelRef: 'C0INC', text: 'x' }, { tenantId: 't' });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('channel_not_found');
  });

  it('ensureIncidentChannel creates a channel, or binds when name_taken', async () => {
    const created = await new SlackIntegrationAdapter(fakeSlack({ create: { ok: true, channel: { id: 'C0INC' } } }).factory)
      .ensureIncidentChannel({ botToken: 'xoxb' }, { incidentId: 'inc123' }, { tenantId: 't' });
    expect(created).toEqual({ channelRef: 'C0INC', created: true });
    // name_taken thrown as a platform error → bind to the existing channel.
    const bound = await new SlackIntegrationAdapter(fakeSlack({ create: Object.assign(new Error('platform'), { data: { error: 'name_taken' } }) }).factory)
      .ensureIncidentChannel({ botToken: 'xoxb' }, { incidentId: 'inc123', name: 'inc-123' }, { tenantId: 't' });
    expect(bound.created).toBe(false);
  });

  it('descriptors expose NO secret value (018 invariant)', () => {
    const [desc] = new IntegrationRegistry().register(new SlackIntegrationAdapter()).describe('chat');
    const botTokenField = desc.configSchema.fields.find((fld) => fld.key === 'botToken');
    expect(botTokenField?.type).toBe('secret');
    // The descriptor carries only the schema (field names/types), never a configured secret VALUE.
    expect(JSON.stringify(desc)).not.toContain('xoxb-configured-secret-value');
  });
});
