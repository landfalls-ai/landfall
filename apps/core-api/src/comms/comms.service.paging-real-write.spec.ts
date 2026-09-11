// comms.service.paging-real-write.spec.ts — REGRESSION TEST (b), senior design
// review finding M5 (195-paging-sync).
//
// An org with PagerDuty configured and write-enabled, and explicitly NO
// Slack/Buzz/Teams/Telegram configured (`isRealEgress() === false`), must still
// get a real (non-simulated) PagerDuty write once it enables the feature's OWN
// write flag — the exact case the original `realEgressEnabled` disjunction bug
// (never including `pagerDutyConfigured`) would have silently swallowed forever.
import { CommsService } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; occurredAt?: string; payload: Record<string, unknown> }

function harness(opts: { isRealEgress: boolean; pagerDutyOk: boolean }) {
  const timeline: Ev[] = [
    { seq: 0, type: 'comms.message.drafted', payload: { messageId: 'msg-1', channel: 'pagerduty:acknowledge:PD123', body: '', kind: 'pd-action', version: 'v1', at: 't0' } },
    { seq: 1, type: 'comms.message.approved', actorType: 'human', payload: { messageId: 'msg-1', version: 'v1', approvedBy: 'human-1', at: 't1' } },
  ];
  const appendEvent = jest.fn(async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    timeline.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
    return {};
  });
  const incidents = { getTimeline: jest.fn(async () => timeline), appendEvent };
  const acknowledge = jest.fn().mockResolvedValue({ ok: true, output: 'PD123 acknowledged' });
  const integrations = {
    // THE POINT OF THIS TEST: isRealEgress is FALSE (no chat provider
    // configured at all) — a PD write must still succeed.
    isRealEgress: jest.fn().mockResolvedValue(opts.isRealEgress),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue(opts.pagerDutyOk ? { ok: true, client: { acknowledge, resolve: jest.fn(), addNote: jest.fn() } } : { ok: false, reason: 'writes-disabled' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
  };
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'tenant-1' }]) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new CommsService(incidents as any, prisma as any, { commsWebhookUrl: undefined } as any, integrations as any, {} as any);
  return { service, acknowledge, integrations };
}

describe('CommsService.send — PagerDuty-only org still gets a real write (M5 regression, b)', () => {
  it('(b) isRealEgress() === false (no chat provider configured) does NOT force a PagerDuty send to simulate', async () => {
    const { service, acknowledge, integrations } = harness({ isRealEgress: false, pagerDutyOk: true });

    const result = await service.send(SLUG, INCIDENT, 'human-1', 'msg-1');

    expect(integrations.isRealEgress).toHaveBeenCalled();
    expect(result).toMatchObject({ messageId: 'msg-1', status: 'sent', simulated: false, egressMode: 'real' });
    expect(acknowledge).toHaveBeenCalledWith('PD123');
  });

  it('(b) when PagerDuty writes are NOT enabled for this tenant, the send fails explicitly — never simulated:true (S7)', async () => {
    const { service, acknowledge } = harness({ isRealEgress: false, pagerDutyOk: false });

    const result = await service.send(SLUG, INCIDENT, 'human-1', 'msg-1');

    expect(result.status).toBe('failed');
    expect((result as { reason?: string }).reason).toMatch(/writes not enabled/);
    expect(acknowledge).not.toHaveBeenCalled();
    // Never silently "sent, simulated: true" — the adapter itself is always the
    // one that answers a pagerduty: channel (M5: it is registered
    // unconditionally), so this can never fall through to the simulation
    // adapter's generic success.
    expect(result).not.toMatchObject({ status: 'sent', simulated: true });
  });

  it('(b) a chat provider being real-egress-enabled too does not change this outcome (independence, not exclusivity)', async () => {
    const { service, acknowledge } = harness({ isRealEgress: true, pagerDutyOk: true });

    const result = await service.send(SLUG, INCIDENT, 'human-1', 'msg-1');

    expect(result).toMatchObject({ status: 'sent', simulated: false });
    expect(acknowledge).toHaveBeenCalledTimes(1);
  });
});
