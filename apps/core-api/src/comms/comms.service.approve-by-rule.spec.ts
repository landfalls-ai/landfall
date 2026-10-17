// comms.service.approve-by-rule.spec.ts — the named-rule system approval
// (specs/20261017-103618-handoff-brief, research R3). It must be recorded as a
// SYSTEM approval carrying the rule, must open the gate for a catch-up message,
// and must never be written for a paging channel.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { canSend, reduceMessage, SimulationCommsAdapter, selectAdapter } from '@landfall/comms';
import { CommsService } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; actorId?: string; payload: Record<string, unknown> }

function harness(events: Ev[]) {
  const timeline = [...events];
  const appendSystemEvent = jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType: 'system', actorId, payload: dto.payload });
    return {};
  });
  const appendEvent = jest.fn();
  const incidents = { getTimeline: jest.fn(async () => timeline), appendSystemEvent, appendEvent };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new CommsService(incidents as any, {} as any, { commsWebhookUrl: undefined } as any, {} as any, {} as any);
  return { service, appendSystemEvent, appendEvent, timeline };
}

const drafted = (messageId: string, channel: string, kind: string, version = 'v1'): Ev => ({
  seq: 0,
  type: 'comms.message.drafted',
  payload: { messageId, channel, body: 'body', kind, version, at: '2026-10-17T00:00:00.000Z' },
});

describe('CommsService.approveByRule', () => {
  it('appends a system approval carrying the rule, as oncall-service, and never a human one', async () => {
    const { service, appendSystemEvent, appendEvent, timeline } = harness([drafted('msg-1', 'email:a@b.co', 'catch-up-handoff')]);

    await expect(service.approveByRule(SLUG, INCIDENT, 'msg-1', 'v1', 'catch-up-brief')).resolves.toEqual({ messageId: 'msg-1', status: 'approved' });

    expect(appendEvent).not.toHaveBeenCalled();
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
    const [, , dto, actor] = appendSystemEvent.mock.calls[0];
    expect(actor).toBe('oncall-service');
    expect(dto.type).toBe('comms.message.approved');
    expect(dto.payload).toMatchObject({ messageId: 'msg-1', version: 'v1', approvedBy: 'oncall-service', rule: 'catch-up-brief' });
    const m = reduceMessage('msg-1', timeline);
    expect(m?.approvedByHuman).toBe(false);
    expect(m?.approvedByRule).toBe('catch-up-brief');
  });

  it('the resulting approval opens the send gate for a non-paging channel', async () => {
    const { service, timeline } = harness([drafted('msg-1', 'email:a@b.co', 'catch-up-handoff')]);
    await service.approveByRule(SLUG, INCIDENT, 'msg-1', 'v1', 'catch-up-brief');
    const m = reduceMessage('msg-1', timeline);
    expect(canSend(m, selectAdapter([new SimulationCommsAdapter()], 'email:a@b.co') !== undefined).ok).toBe(true);
  });

  it('refuses a paging channel before writing anything', async () => {
    for (const channel of ['pagerduty:note:PD1', 'opsgenie:note:AL-1']) {
      const { service, appendSystemEvent } = harness([drafted('msg-1', channel, 'status-update')]);
      await expect(service.approveByRule(SLUG, INCIDENT, 'msg-1', 'v1', 'catch-up-brief')).rejects.toBeInstanceOf(ForbiddenException);
      expect(appendSystemEvent).not.toHaveBeenCalled();
    }
  });

  it('404s an unknown message', async () => {
    const { service } = harness([]);
    await expect(service.approveByRule(SLUG, INCIDENT, 'msg-x', 'v1', 'catch-up-brief')).rejects.toBeInstanceOf(NotFoundException);
  });

  // specs/20261017-oncall-routing-autopage (review 7).
  it('approves a page to a person under routing-auto-page', async () => {
    const { service, timeline } = harness([drafted('msg-1', 'email:a@b.co', 'page')]);
    await expect(service.approveByRule(SLUG, INCIDENT, 'msg-1', 'v1', 'routing-auto-page')).resolves.toEqual({ messageId: 'msg-1', status: 'approved' });
    expect(reduceMessage('msg-1', timeline)?.approvedByRule).toBe('routing-auto-page');
  });

  it('refuses a kind the rule does not list, before writing anything', async () => {
    const cases: Array<[string, string, 'catch-up-brief' | 'routing-auto-page']> = [
      ['email:a@b.co', 'status-update', 'routing-auto-page'],
      ['email:a@b.co', 'page', 'catch-up-brief'],
      ['slack:unmatched:u-1', 'page', 'routing-auto-page'],
      ['#incidents', 'page', 'routing-auto-page'],
    ];
    for (const [channel, kind, rule] of cases) {
      const { service, appendSystemEvent } = harness([drafted('msg-1', channel, kind)]);
      await expect(service.approveByRule(SLUG, INCIDENT, 'msg-1', 'v1', rule)).rejects.toBeInstanceOf(ForbiddenException);
      expect(appendSystemEvent).not.toHaveBeenCalled();
    }
  });
});
