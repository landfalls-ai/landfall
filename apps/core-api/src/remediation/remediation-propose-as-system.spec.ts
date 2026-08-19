// remediation-propose-as-system.spec.ts — feature 20260818 (incident-lifecycle-workflows),
// senior-review finding M7. Proves proposeAsSystem() does the ONE thing propose()
// cannot: append a remediation.proposed event with actorType 'system', not
// 'human' — the fix for a workflow-originated proposal otherwise reading as a
// human's own action.
import { RemediationService } from './remediation.service';
import type { IncidentsService } from '../incidents/incidents.service';

function fakeIncidentsService() {
  const appended: Array<{ dto: unknown; actorId: string; kind: 'human' | 'system' }> = [];
  const timeline: unknown[] = [];
  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    appendEvent: jest.fn(async (_slug: string, _id: string, dto: unknown, actorId: string) => {
      appended.push({ dto, actorId, kind: 'human' });
      return { type: (dto as { type: string }).type, seq: timeline.length, actorType: 'human', actorId };
    }),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: unknown, actorId: string) => {
      appended.push({ dto, actorId, kind: 'system' });
      return { type: (dto as { type: string }).type, seq: timeline.length, actorType: 'system', actorId };
    }),
  };
  return { incidents: incidents as unknown as IncidentsService, appended };
}

function fakeService() {
  const { incidents, appended } = fakeIncidentsService();
  const prisma = {} as never;
  const config = { aws: {}, remediationAllowProd: false } as never;
  const analytics = { track: jest.fn() } as never;
  const service = new RemediationService(incidents, prisma, config, analytics);
  return { service, appended };
}

describe('RemediationService.proposeAsSystem (feature 20260818, M7)', () => {
  it('appends via appendSystemEvent, not appendEvent — actorType is system, not human', async () => {
    const { service, appended } = fakeService();

    await service.proposeAsSystem('acme', 'inc-1', 'system:workflow', {
      actionType: 'ticket.create',
      description: 'Open a tracking ticket',
      dryRunPreview: 'Would create a ticket',
      origin: 'workflow',
    });

    expect(appended).toHaveLength(1);
    expect(appended[0].kind).toBe('system');
    expect(appended[0].actorId).toBe('system:workflow');
  });

  it('does not force a humanActorId onto the payload — the proposal was not proposed by a human', async () => {
    const { service, appended } = fakeService();

    await service.proposeAsSystem('acme', 'inc-1', 'system:workflow', {
      actionType: 'ticket.create',
      description: 'Open a tracking ticket',
      dryRunPreview: 'Would create a ticket',
      origin: 'workflow',
    });

    const payload = (appended[0].dto as { payload: Record<string, unknown> }).payload;
    expect(payload.humanActorId).toBeUndefined();
    expect(payload.origin).toBe('workflow');
  });

  it('propose() (the existing human path) is unaffected — still appends via appendEvent as human', async () => {
    const { service, appended } = fakeService();

    await service.propose('acme', 'inc-1', 'user-42', {
      actionType: 'aws.ec2.stop',
      description: 'Stop the instance',
      dryRunPreview: 'Would stop i-abc',
    });

    expect(appended).toHaveLength(1);
    expect(appended[0].kind).toBe('human');
    expect(appended[0].actorId).toBe('user-42');
    const payload = (appended[0].dto as { payload: Record<string, unknown> }).payload;
    expect(payload.humanActorId).toBe('user-42');
  });
});
