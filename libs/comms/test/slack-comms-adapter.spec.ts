// slack-comms-adapter.spec.ts (T014, feature 028) — the real-Slack bridge adapter.
// Uses a FAKE port resolver: NO real Slack call. Verifies tenant-scoped port
// lookup, chat.update encoding, and that a missing config is a recorded failure
// (never another tenant's creds, never a silent drop) (FR-018).
//
// pluggable-core US4: the adapter now takes a `ChatSendPortResolver` — the
// tenant's already-credential-bound port — instead of a raw sender + config
// resolver, the same shape the Teams and Telegram adapters take.
import { SlackCommsAdapter, encodeUpdateTarget, type ChatSendPort, type ChatSendPortResolver } from '../src';

function fakePort(): ChatSendPort & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    async sendMessage(args) {
      calls.push(args);
      return { ok: true, messageRef: '169.42' };
    },
  };
}

function resolverFor(port: ChatSendPort): ChatSendPortResolver {
  return async (t) => (t === 'tenant-with-creds' ? port : undefined);
}

describe('SlackCommsAdapter (feature 028)', () => {
  it('supports slack user/channel refs but NOT the unmatched sentinel', () => {
    const a = new SlackCommsAdapter(resolverFor(fakePort()));
    expect(a.supports('U0SLACK1')).toBe(true);
    expect(a.supports('C0INC123')).toBe(true);
    expect(a.supports('#incidents')).toBe(true);
    expect(a.supports('slack:unmatched:PUSER1')).toBe(false);
    expect(a.channelKinds()).toEqual(['slack']);
  });

  it('sends via the tenant-bound port', async () => {
    const s = fakePort();
    const a = new SlackCommsAdapter(resolverFor(s));
    const r = await a.send({ channel: 'U0SLACK1', body: 'paged' }, { tenantId: 'tenant-with-creds', incidentId: 'inc', sentBy: 'u1' });
    expect(r).toEqual({ ok: true, simulated: false, output: '169.42' });
    expect(s.calls[0]).toEqual({ channelRef: 'U0SLACK1', text: 'paged', updateRef: undefined });
  });

  it('decodes an in-place chat.update target', async () => {
    const s = fakePort();
    const a = new SlackCommsAdapter(resolverFor(s));
    await a.send({ channel: encodeUpdateTarget('C0INC123', '169.001'), body: 'new status' }, { tenantId: 'tenant-with-creds', incidentId: 'inc', sentBy: 'u1' });
    const call = s.calls[0] as { channelRef: string; updateRef?: string };
    expect(call.channelRef).toBe('C0INC123');
    expect(call.updateRef).toBe('169.001');
  });

  it('a tenant without creds → recorded failure, never another tenant’s creds (FR-018)', async () => {
    const s = fakePort();
    const a = new SlackCommsAdapter(resolverFor(s));
    const r = await a.send({ channel: 'U0SLACK1', body: 'x' }, { tenantId: 'tenant-no-creds', incidentId: 'inc', sentBy: 'u1' });
    expect(r.ok).toBe(false);
    expect(r.simulated).toBe(false);
    expect(s.calls).toHaveLength(0); // no send attempted
  });

  it('a resolver failure is recorded as itself, not as "not configured" (FR-015)', async () => {
    const a = new SlackCommsAdapter(async () => {
      throw new Error('secrets backend unreachable');
    });
    const r = await a.send({ channel: 'U0SLACK1', body: 'x' }, { tenantId: 'tenant-with-creds', incidentId: 'inc', sentBy: 'u1' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/unreachable/);
    expect(r.error).not.toMatch(/not configured/);
  });
});
