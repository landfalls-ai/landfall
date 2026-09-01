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
  /** Landfall Edge US8/T203: the REVERSE lookup (`users.info`). */
  info: { ok?: boolean; user?: { profile?: { email?: string; real_name?: string; display_name?: string } }; error?: string } | Error;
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
        async info(args) { calls.push({ method: 'users.info', args }); return resolveOrThrow(state.info ?? { ok: true, user: { profile: { email: 'dana@acme.example', real_name: 'Dana Ops' } } }); },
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

  // ── Landfall Edge US8/T203 ────────────────────────────────────────────────
  //
  // The reverse lookup and the Block Kit render are the two additions US8 makes
  // to this adapter, and both of their failure modes are SILENT — a synthetic
  // identity that double-counts a vote, and a blocks-only message that arrives
  // as a contentless push. So both are asserted, not reviewed.

  it('readUserById: a profile with an email resolves; EVERY failure is the same unmatched (FR-053)', async () => {
    const ok = new SlackIntegrationAdapter(
      fakeSlack({ info: { ok: true, user: { profile: { email: 'dana@acme.example', real_name: 'Dana Ops' } } } }).factory,
    );
    expect(await ok.readUserById({ botToken: 'xoxb' }, 'U0SLACK1', { tenantId: 't' })).toEqual({
      email: 'dana@acme.example',
      displayName: 'Dana Ops',
    });

    // A profile with NO email is unmatched, not a partial success. Without the
    // `users:read.email` scope Slack returns a profile with the email field
    // simply absent — a caller that treated that as "resolved, name only" would
    // have nothing to key a vote on and would be tempted to invent one.
    const noEmail = new SlackIntegrationAdapter(fakeSlack({ info: { ok: true, user: { profile: { real_name: 'Dana Ops' } } } }).factory);
    expect(await noEmail.readUserById({ botToken: 'xoxb' }, 'U0SLACK1', { tenantId: 't' })).toEqual({ unmatched: true });

    // `user_not_found` arrives as a thrown platform error.
    const missing = new SlackIntegrationAdapter(
      fakeSlack({ info: Object.assign(new Error('platform'), { data: { error: 'user_not_found' } }) }).factory,
    );
    expect(await missing.readUserById({ botToken: 'xoxb' }, 'U0GHOST', { tenantId: 't' })).toEqual({ unmatched: true });

    // An empty id never reaches Slack at all.
    const f = fakeSlack({});
    expect(await new SlackIntegrationAdapter(f.factory).readUserById({ botToken: 'xoxb' }, '', { tenantId: 't' })).toEqual({ unmatched: true });
    expect(f.calls).toEqual([]);
  });

  it('sendMessage passes blocks ALONGSIDE text, and omits the field entirely when there are none', async () => {
    const withBlocks = fakeSlack({ postMessage: { ok: true, ts: '169.002' } });
    await new SlackIntegrationAdapter(withBlocks.factory).sendMessage(
      { botToken: 'xoxb' },
      { channelRef: 'C0INC', text: 'Decision opened — Dana Ops', blocks: [{ type: 'section' }] },
      { tenantId: 't' },
    );
    // `text` SURVIVES. Slack uses it for the notification preview and for every
    // surface that cannot render blocks; a blocks-only message is a silent push.
    expect(withBlocks.calls[0].args).toMatchObject({
      channel: 'C0INC',
      text: 'Decision opened — Dana Ops',
      blocks: [{ type: 'section' }],
    });

    const plain = fakeSlack({ postMessage: { ok: true, ts: '169.003' } });
    await new SlackIntegrationAdapter(plain.factory).sendMessage(
      { botToken: 'xoxb' },
      { channelRef: 'C0INC', text: 'status' },
      { tenantId: 't' },
    );
    // Not `blocks: undefined` — the key is ABSENT, so every pre-US8 call is
    // byte-identical on the wire to what it was.
    expect(Object.keys(plain.calls[0].args as object)).not.toContain('blocks');
  });

  it('signingSecret is a SECRET field and is OPTIONAL (the inbound route stays inert without it)', () => {
    const [desc] = new IntegrationRegistry().register(new SlackIntegrationAdapter()).describe('chat');
    const field = desc.configSchema.fields.find((fld) => fld.key === 'signingSecret');
    expect(field?.type).toBe('secret');
    // Optional on purpose: an org that connected Slack for notifications has no
    // signing secret, and `SlackWebhookSecrets` fails closed on the empty set —
    // which is what keeps the vote route refusing every delivery for every
    // tenant that has not opted in. Making it required would break every
    // existing notification-only connection instead.
    expect(field?.required ?? false).toBe(false);
  });

  it('descriptors expose NO secret value (018 invariant)', () => {
    const [desc] = new IntegrationRegistry().register(new SlackIntegrationAdapter()).describe('chat');
    const botTokenField = desc.configSchema.fields.find((fld) => fld.key === 'botToken');
    expect(botTokenField?.type).toBe('secret');
    // The descriptor carries only the schema (field names/types), never a configured secret VALUE.
    expect(JSON.stringify(desc)).not.toContain('xoxb-configured-secret-value');
  });
});
