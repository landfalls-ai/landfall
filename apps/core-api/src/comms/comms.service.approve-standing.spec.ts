// comms.service.approve-standing.spec.ts — REGRESSION TEST (c), senior design
// review finding M4 (195-paging-sync).
//
// `CommsService.approve()` is the ONE chokepoint every approval — a real
// per-message human click via `CommsController`, or a programmatic
// standing-approval auto-send (`ChannelMirrorService.bridgeEntry`) — passes
// through. A standing/auto approval must never authorize a PagerDuty/Opsgenie
// write; a genuine human click on the identical message must always still work.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CommsService } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; occurredAt?: string; payload: Record<string, unknown> }

function harness(events: Ev[]) {
  const timeline = [...events];
  const appendEvent = jest.fn(async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType: 'human', payload: dto.payload });
    return {};
  });
  const incidents = { getTimeline: jest.fn(async () => timeline), appendEvent, getState: jest.fn(async () => ({ state: {} })) };
  const integrations = {
    isRealEgress: jest.fn().mockResolvedValue(false),
    getPagingWriteStatus: jest.fn().mockResolvedValue({ pagerDuty: { configured: false, writeEnabled: false }, opsgenie: { configured: false, writeEnabled: false } }),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new CommsService(incidents as any, {} as any, { commsWebhookUrl: undefined } as any, integrations as any, {} as any);
  return { service, incidents, appendEvent, timeline };
}

function drafted(messageId: string, channel: string, kind: string, version: string): Ev {
  return { seq: 0, type: 'comms.message.drafted', payload: { messageId, channel, body: 'body', kind, version, at: '2026-09-11T00:00:00.000Z' } };
}

describe('CommsService.approve — standing-approval refusal on a paging channel (M4 regression, c)', () => {
  it('(c) refuses a standing/auto approval for a pagerduty: channel — no approved event recorded', async () => {
    const { service, timeline } = harness([drafted('msg-1', 'pagerduty:acknowledge:PD123', 'pd-action', 'v1')]);

    await expect(service.approve(SLUG, INCIDENT, 'system-actor', 'msg-1', 'v1', { viaStandingApproval: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(timeline.some((e) => e.type === 'comms.message.approved')).toBe(false);
  });

  it('(c) refuses a standing/auto approval for an opsgenie: channel too', async () => {
    const { service, timeline } = harness([drafted('msg-1', 'opsgenie:close:AL-1', 'og-action', 'v1')]);

    await expect(service.approve(SLUG, INCIDENT, 'system-actor', 'msg-1', 'v1', { viaStandingApproval: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(timeline.some((e) => e.type === 'comms.message.approved')).toBe(false);
  });

  it('(c) a REAL per-message human approval (no viaStandingApproval) on the identical paging message still succeeds', async () => {
    const { service, appendEvent } = harness([drafted('msg-1', 'pagerduty:acknowledge:PD123', 'pd-action', 'v1')]);

    await expect(service.approve(SLUG, INCIDENT, 'human-user-1', 'msg-1', 'v1')).resolves.toEqual({ messageId: 'msg-1', status: 'approved' });
    expect(appendEvent).toHaveBeenCalledTimes(1);
  });

  it('(c) a standing/auto approval on a NON-paging channel (the existing bridge-entry case) is unaffected', async () => {
    const { service, appendEvent } = harness([drafted('msg-1', 'C0123ABC', 'bridge-entry', 'v1')]);

    await expect(service.approve(SLUG, INCIDENT, 'system-actor', 'msg-1', 'v1', { viaStandingApproval: true })).resolves.toEqual({ messageId: 'msg-1', status: 'approved' });
    expect(appendEvent).toHaveBeenCalledTimes(1);
  });

  it('an unknown message still 404s regardless of the standing-approval flag (unrelated regression guard)', async () => {
    const { service } = harness([]);
    await expect(service.approve(SLUG, INCIDENT, 'system-actor', 'msg-missing', 'v1', { viaStandingApproval: true })).rejects.toBeInstanceOf(NotFoundException);
  });
});
