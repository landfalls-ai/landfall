// teams-telegram-adapters.spec.ts (pluggable-core US4, T100) — the Teams and
// Telegram CommsAdapters over a fake tenant-bound send port, and the
// `channelKinds()` selection rule. Three things must hold:
//   1. a send only ever happens through `canSend` — an unapproved message never
//      reaches the port;
//   2. a tenant with no port for the provider is a recorded failure, never a
//      silent drop and never another tenant's port (FR-018);
//   3. `selectAdapter` prefers an adapter declaring the channel's kind over list
//      order, and the simulation adapter stays the catch-all.
import {
  approvedEvent,
  canSend,
  channelKindOf,
  draftedEvent,
  encodeTelegramUpdateTarget,
  reduceMessage,
  selectAdapter,
  SimulationCommsAdapter,
  SlackCommsAdapter,
  TeamsCommsAdapter,
  TelegramCommsAdapter,
  type ChatSendPort,
  type CommsAdapter,
  type CommsEvent,
} from '../src';

function fakePort(): ChatSendPort & { calls: Array<{ channelRef: string; text: string; updateRef?: string }> } {
  const calls: Array<{ channelRef: string; text: string; updateRef?: string }> = [];
  return {
    calls,
    async sendMessage(args) {
      calls.push(args);
      return { ok: true, messageRef: 'm-1' };
    },
  };
}

const ctx = { tenantId: 'tenant-a', incidentId: 'inc-1', sentBy: 'u1' };

/** Drive a message through the SAME gate `CommsService.send` applies. */
async function gatedSend(adapter: CommsAdapter, events: CommsEvent[], messageId: string) {
  const m = reduceMessage(messageId, events);
  const decision = canSend(m, adapter !== undefined);
  if (!decision.ok) return { sent: false as const, reason: decision.reason };
  const result = await adapter.send({ channel: m!.channel, body: m!.body, ...(m!.actions ? { actions: m!.actions } : {}) }, ctx);
  return { sent: true as const, result };
}

describe.each([
  ['teams', (r: () => Promise<ChatSendPort | undefined>) => new TeamsCommsAdapter(r), 'teams:incidents'],
  ['telegram', (r: () => Promise<ChatSendPort | undefined>) => new TelegramCommsAdapter(r), 'telegram:-100123'],
] as const)('%s comms adapter', (kind, make, channel) => {
  it('an unapproved message never reaches the port (the gate is canSend)', async () => {
    const port = fakePort();
    const adapter = make(async () => port);
    const drafted = draftedEvent('msg-1', channel, 'hello', 'status-update', 't0');
    const out = await gatedSend(adapter, [{ type: drafted.type, payload: drafted.payload }], 'msg-1');
    expect(out).toEqual({ sent: false, reason: 'not-approved' });
    expect(port.calls).toHaveLength(0);
  });

  it('an approved message goes through the port exactly once, body first', async () => {
    const port = fakePort();
    const adapter = make(async () => port);
    const drafted = draftedEvent('msg-1', channel, 'hello', 'status-update', 't0', [{ id: 'vote', label: 'Agree', value: 'h1' }]);
    const approved = approvedEvent('msg-1', String(drafted.payload.version), 'human-1', 't1');
    const out = await gatedSend(adapter, [drafted, approved].map((e) => ({ type: e.type, payload: e.payload })), 'msg-1');
    expect(out.sent).toBe(true);
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0].text.startsWith('hello')).toBe(true);
    // No button primitive: the affordance is named in the text, not dropped.
    expect(port.calls[0].text).toContain('Agree');
  });

  it('declares its kind and supports only its own targets', () => {
    const adapter = make(async () => fakePort());
    expect(adapter.channelKinds()).toEqual([kind]);
    expect(adapter.supports(channel)).toBe(true);
    expect(adapter.supports(kind)).toBe(true);
    expect(adapter.supports('U0SLACK1')).toBe(false);
    expect(adapter.supports('buzz:abc')).toBe(false);
  });

  it('a tenant without this provider → recorded failure, no send (FR-018)', async () => {
    const port = fakePort();
    const adapter = make(async () => undefined);
    const r = await adapter.send({ channel, body: 'x' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: `${kind} not configured for tenant` });
    expect(port.calls).toHaveLength(0);
  });

  it('a resolver failure is recorded as itself, not as "not configured" (FR-015)', async () => {
    const adapter = make(async () => {
      throw new Error('secrets backend unreachable');
    });
    const r = await adapter.send({ channel, body: 'x' }, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/unreachable/);
  });
});

describe('Telegram target encoding', () => {
  it('strips the kind prefix and decodes an in-place edit target', async () => {
    const port = fakePort();
    const adapter = new TelegramCommsAdapter(async () => port);
    await adapter.send({ channel: 'telegram:-100123', body: 'a' }, ctx);
    await adapter.send({ channel: encodeTelegramUpdateTarget('-100123', '77'), body: 'b' }, ctx);
    await adapter.send({ channel: 'telegram', body: 'c' }, ctx);
    expect(port.calls.map((c) => [c.channelRef, c.updateRef])).toEqual([
      ['-100123', undefined],
      ['-100123', '77'],
      ['', undefined],
    ]);
  });
});

describe('selectAdapter prefers a channelKinds() match over list order', () => {
  const slack = new SlackCommsAdapter(async () => fakePort());
  const teams = new TeamsCommsAdapter(async () => fakePort());
  const telegram = new TelegramCommsAdapter(async () => fakePort());
  const sim = new SimulationCommsAdapter();

  it('reads the kind off a <kind>:<target> channel', () => {
    expect(channelKindOf('teams:ops')).toBe('teams');
    expect(channelKindOf('telegram:-1')).toBe('telegram');
    expect(channelKindOf('U0SLACK1')).toBeUndefined();
    expect(channelKindOf('#incidents')).toBeUndefined();
  });

  it('picks the declaring adapter even when a catch-all sits earlier in the list', () => {
    // Simulation FIRST here, on purpose: list order alone would pick it.
    const adapters: CommsAdapter[] = [sim, slack, telegram, teams];
    expect(selectAdapter(adapters, 'teams:ops')?.id).toBe('teams');
    expect(selectAdapter(adapters, 'telegram:-1')?.id).toBe('telegram');
  });

  it('falls back to list order for a bare target, and the simulation catch-all answers the rest', () => {
    const adapters: CommsAdapter[] = [slack, teams, telegram, sim];
    expect(selectAdapter(adapters, 'U0SLACK1')?.id).toBe('slack');
    expect(selectAdapter(adapters, 'someone@example.com')?.id).toBe('simulation');
    // A kind nobody declares still resolves to the catch-all, not to nothing.
    expect(selectAdapter(adapters, 'pager:PXYZ')?.id).toBe('simulation');
    // The unmatched sentinel names slack's kind but slack refuses it: simulation, clearly labelled.
    expect(selectAdapter(adapters, 'slack:unmatched:PUSER1')?.id).toBe('simulation');
  });
});
