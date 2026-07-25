// slack-comms-adapter.spec.ts (T014, feature 028) — the real-Slack bridge adapter.
// Uses a FAKE sender + resolver: NO real Slack call. Verifies tenant-scoped config
// lookup, chat.update encoding, and that a missing config is a recorded failure
// (never another tenant's creds, never a silent drop) (FR-018).
import { SlackCommsAdapter, encodeUpdateTarget, type SlackSendPort, type SlackConfigResolver } from '../src';

function fakeSender(): SlackSendPort & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    async sendMessage(config, args, ctx) {
      calls.push({ config, args, ctx });
      return { ok: true, messageRef: '169.42' };
    },
  };
}

describe('SlackCommsAdapter (feature 028)', () => {
  const resolver: SlackConfigResolver = async (t) => (t === 'tenant-with-creds' ? { botToken: 'xoxb-x' } : undefined);

  it('supports slack user/channel refs but NOT the unmatched sentinel', () => {
    const a = new SlackCommsAdapter(fakeSender(), resolver);
    expect(a.supports('U0SLACK1')).toBe(true);
    expect(a.supports('C0INC123')).toBe(true);
    expect(a.supports('#incidents')).toBe(true);
    expect(a.supports('slack:unmatched:PUSER1')).toBe(false);
  });

  it('sends via the injected Slack port using the tenant config', async () => {
    const s = fakeSender();
    const a = new SlackCommsAdapter(s, resolver);
    const r = await a.send({ channel: 'U0SLACK1', body: 'paged' }, { tenantId: 'tenant-with-creds', incidentId: 'inc', sentBy: 'u1' });
    expect(r).toEqual({ ok: true, simulated: false, output: '169.42' });
    expect((s.calls[0] as { config: { botToken: string } }).config.botToken).toBe('xoxb-x');
  });

  it('decodes an in-place chat.update target', async () => {
    const s = fakeSender();
    const a = new SlackCommsAdapter(s, resolver);
    await a.send({ channel: encodeUpdateTarget('C0INC123', '169.001'), body: 'new status' }, { tenantId: 'tenant-with-creds', incidentId: 'inc', sentBy: 'u1' });
    const call = s.calls[0] as { args: { channelRef: string; updateRef?: string } };
    expect(call.args.channelRef).toBe('C0INC123');
    expect(call.args.updateRef).toBe('169.001');
  });

  it('a tenant without creds → recorded failure, never another tenant’s creds (FR-018)', async () => {
    const s = fakeSender();
    const a = new SlackCommsAdapter(s, resolver);
    const r = await a.send({ channel: 'U0SLACK1', body: 'x' }, { tenantId: 'tenant-no-creds', incidentId: 'inc', sentBy: 'u1' });
    expect(r.ok).toBe(false);
    expect(r.simulated).toBe(false);
    expect(s.calls).toHaveLength(0); // no send attempted
  });
});
