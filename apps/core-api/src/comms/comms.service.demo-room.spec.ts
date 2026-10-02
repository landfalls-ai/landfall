// comms.service.demo-room.spec.ts — specs/20261002-124029-practice-rooms (FR-026).
//
// A demo room sends nothing outside the product. Every outbound message (a
// stakeholder update, a channel mirror, a Buzz post, a page) leaves through
// `CommsService.send`, so one gate there covers them all: an incident marked
// `demo.marked { synthetic: true }` is only ever offered the dry-run simulation
// adapter, whatever the organization has connected and whatever its real-egress
// switch says. A real room in the same organization is untouched.
import { CommsService } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; occurredAt?: string; payload: Record<string, unknown> }

const PRACTICE_MARKER: Ev = { seq: 2, type: 'demo.marked', actorType: 'system', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } };
const GUIDED_MARKER: Ev = { seq: 0, type: 'demo.marked', actorType: 'human', payload: { synthetic: true, scenario: 'cloudfront-5xx' } };

function harness(events: Ev[]) {
  const timeline: Ev[] = [...events];
  const appendEvent = jest.fn(async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType: 'human', payload: dto.payload });
    return {};
  });
  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    appendEvent,
    getState: jest.fn(async () => ({ incidentId: INCIDENT, state: { title: 'Checkout 5xx', status: 'open' } })),
  };
  // The organization has Slack connected and real egress switched ON.
  const slackSend = jest.fn(async () => ({ ok: true, ref: '1.0' }));
  const integrations = {
    isRealEgress: jest.fn().mockResolvedValue(true),
    chatSendPortFor: jest.fn(async () => ({
      providerId: 'slack',
      capabilities: () => ({ send: true, lookupUser: false, ensureChannel: false }),
      sendMessage: slackSend,
    })),
    buzzRelayPort: jest.fn(),
    buzzConfigResolver: jest.fn(() => jest.fn()),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    commsProviderReady: jest.fn(async () => true),
  };
  const prisma = {
    user: { findUnique: jest.fn(async () => ({ displayName: 'Dana', email: 'dana@acme.test' })) },
    $queryRaw: jest.fn(async () => [{ id: '11111111-1111-4111-8111-111111111111' }]),
  };
  const mailSend = jest.fn();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const service = new CommsService(
    incidents as any,
    prisma as any,
    { commsWebhookUrl: 'http://127.0.0.1:9/mock-webhook' } as any,
    integrations as any,
    { name: 'smtp', send: mailSend } as any,
    { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on' })) } as any,
  );
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return { service, timeline, integrations, slackSend, mailSend };
}

async function draftApproveSend(service: CommsService, channel: string) {
  const drafted = await service.draft(SLUG, INCIDENT, 'user-1', { channel, body: 'Checkout is failing. We are investigating.' });
  await service.approve(SLUG, INCIDENT, 'user-1', drafted.messageId, drafted.version);
  return service.send(SLUG, INCIDENT, 'user-1', drafted.messageId);
}

describe('CommsService in a demo room: nothing leaves the product', () => {
  it.each([
    ['a Demo sandbox room', PRACTICE_MARKER],
    ['the first-run guided demo', GUIDED_MARKER],
  ])('%s: an approved Slack update is simulated, and no provider is even looked up', async (_name, marker) => {
    const { service, integrations, slackSend, timeline } = harness([marker]);
    const result = await draftApproveSend(service, '#incidents');
    expect(result).toMatchObject({ status: 'sent', simulated: true, egressMode: 'simulated' });
    expect(integrations.isRealEgress).not.toHaveBeenCalled();
    expect(integrations.chatSendPortFor).not.toHaveBeenCalled();
    expect(slackSend).not.toHaveBeenCalled();
    // The room still records the message as sent (simulated), so the flow teaches what it would do.
    expect(timeline.some((e) => e.type === 'comms.message.sent' && (e.payload as { simulated?: boolean }).simulated === true)).toBe(true);
  });

  it('holds from the room first event: a reactor woken by the alert, before demo.marked has landed, still sends nothing', async () => {
    const alertOnly: Ev = { seq: 0, type: 'incident.triggered', actorType: 'system', payload: { source: 'cloudwatch', title: 'Checkout 5xx', synthetic: true, practice: { runId: 'run-1' } } };
    const { service, integrations, slackSend } = harness([alertOnly]);
    expect(await draftApproveSend(service, '#incidents')).toMatchObject({ status: 'sent', simulated: true });
    expect(integrations.isRealEgress).not.toHaveBeenCalled();
    expect(slackSend).not.toHaveBeenCalled();
  });

  it('an email update and a page are simulated too: one gate covers every channel kind', async () => {
    const { service, integrations, mailSend } = harness([PRACTICE_MARKER]);
    expect(await draftApproveSend(service, 'email:cto@acme.test')).toMatchObject({ status: 'sent', simulated: true });
    expect(mailSend).not.toHaveBeenCalled();
    expect(integrations.pagerDutyWriteAccessFor).not.toHaveBeenCalled();
    expect(integrations.opsgenieWriteAccessFor).not.toHaveBeenCalled();
  });

  it('the Comms tab says, before anyone approves, that a demo room delivers nowhere', async () => {
    const { service, integrations } = harness([PRACTICE_MARKER]);
    const update = await service.statusUpdate(SLUG, INCIDENT);
    expect(update.delivery).toEqual({ channel: '#incidents', connected: false });
    expect(integrations.commsProviderReady).not.toHaveBeenCalled();
  });

  it('a marker that does not say synthetic is not a demo room', async () => {
    const { service, integrations } = harness([{ seq: 0, type: 'demo.marked', payload: {} }]);
    await draftApproveSend(service, '#incidents');
    expect(integrations.isRealEgress).toHaveBeenCalled();
  });
});

describe('CommsService in a real room of the same organization: unchanged', () => {
  it('a Slack update goes to the Slack adapter through the organization real egress', async () => {
    const { service, integrations, slackSend } = harness([{ seq: 0, type: 'incident.triggered', actorType: 'system', payload: { source: 'cloudwatch', title: 'Checkout 5xx' } }]);
    const result = await draftApproveSend(service, '#incidents');
    expect(integrations.isRealEgress).toHaveBeenCalledWith(SLUG);
    expect(integrations.chatSendPortFor).toHaveBeenCalled();
    expect(slackSend).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 'sent', egressMode: 'real' });
  });

  it('and the Comms tab reports its channel as connected', async () => {
    const { service } = harness([{ seq: 0, type: 'incident.triggered', actorType: 'system', payload: { source: 'cloudwatch' } }]);
    const update = await service.statusUpdate(SLUG, INCIDENT);
    expect(update.delivery).toEqual({ channel: '#incidents', connected: true });
  });
});
