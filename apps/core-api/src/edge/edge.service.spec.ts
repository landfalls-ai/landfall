// edge.service.spec.ts — feature 116 (US3, T029). `heartbeat()` must no longer
// append a durable `edge.participant.heartbeat` event; `join()`/`leave()` are
// unaffected (FR-002).
import { BadRequestException } from '@nestjs/common';
import { EdgeService } from './edge.service';

function makeService() {
  const joinRow = {
    seq: 0,
    type: 'edge.participant.joined',
    payload: { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' },
  };
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const incidents = {
    resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getTimeline: jest.fn(),
    appendEvent: jest.fn().mockResolvedValue({ seq: 1 }),
  };
  const prisma = {
    $transaction: jest.fn((fn: (tx: unknown) => unknown) =>
      fn({
        $executeRaw: jest.fn().mockResolvedValue(undefined),
        timelineEvent: { findMany: jest.fn().mockResolvedValue([joinRow]), aggregate: jest.fn().mockResolvedValue({ _max: { seq: 0n } }) },
      }),
    ),
  };
  const realtime = { publishPresenceUpdated: jest.fn() };
  const roomState = {
    setPresence: jest.fn().mockResolvedValue(undefined),
    listPresence: jest.fn().mockResolvedValue([]),
  };
  const svc = new EdgeService(incidents as never, prisma as never, realtime as never, roomState as never);
  return { svc, incidents, realtime, roomState, TENANT_ID };
}

describe('EdgeService.heartbeat — presence is ephemeral (US3, FR-001)', () => {
  it('never calls appendEvent (no durable edge.participant.heartbeat)', async () => {
    const { svc, incidents, realtime, roomState, TENANT_ID } = makeService();
    await svc.heartbeat('acme', 'inc-1', 'h1', 'a1', 'investigating');
    expect(incidents.appendEvent).not.toHaveBeenCalled();
    expect(roomState.setPresence).toHaveBeenCalledWith(TENANT_ID, 'inc-1', expect.objectContaining({ humanActorId: 'h1', agentInstanceId: 'a1' }), expect.any(Number), 'investigating');
    expect(realtime.publishPresenceUpdated).toHaveBeenCalled();
  });

  it('still refuses an unknown/unauthorized agent instance (grant unchanged)', async () => {
    const { svc } = makeService();
    await expect(svc.heartbeat('acme', 'inc-1', 'h1', 'not-a-real-instance', 'x')).rejects.toThrow(BadRequestException);
  });
});
