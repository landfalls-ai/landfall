// opsgenie-link.service.self-authored-echo.spec.ts — REGRESSION TEST (d),
// senior design review finding M6 (195-paging-sync).
//
// Every Opsgenie write Landfall performs sets `user: OPSGENIE_WRITEBACK_ACTOR`
// on the request body (`@landfall/integrations`); Opsgenie's action webhook
// echoes it back verbatim as `payload.username`. `OpsgenieLinkService.
// recordAction` must recognize that value and append NO timeline event — but
// must still record a GENUINE human acknowledge/close (a different, or absent,
// `username`) exactly as before this feature. Fixtures mirror the established
// `fakeTx`/`serviceOver` idiom in `opsgenie-link.spec.ts`.
import { OPSGENIE_WRITEBACK_ACTOR } from '@landfall/integrations';
import { OpsgenieLinkService } from './opsgenie-link.service';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INCIDENT = '33333333-3333-4333-8333-333333333333';
const ALERT = 'a1b2c3d4-0000-0000-0000-00000000abcd';
const ORG = { id: TENANT, slug: 'acme' };
const ACTION_AT = '2026-09-11T10:15:00.000Z';

interface Row {
  id: string;
  tenantId: string;
  opsgenieAlertId: string;
  incidentId: string;
  createdAt: Date;
}

function fakeTx(seed: { links?: Row[]; events?: Array<{ incidentId: string; tenantId: string; seq: number; type: string; payload: unknown }> } = {}) {
  const links = [...(seed.links ?? [])];
  const events = [...(seed.events ?? [])];
  return {
    events,
    $executeRaw: jest.fn(async () => 1),
    opsgenieAlertLink: {
      findUnique: jest.fn(async ({ where }: { where: { tenantId_opsgenieAlertId: { tenantId: string; opsgenieAlertId: string } } }) => {
        const key = where.tenantId_opsgenieAlertId;
        return links.find((l) => l.tenantId === key.tenantId && l.opsgenieAlertId === key.opsgenieAlertId) ?? null;
      }),
    },
    timelineEvent: {
      findMany: jest.fn(async ({ where }: { where: { incidentId: string; tenantId: string } }) =>
        events
          .filter((e) => e.incidentId === where.incidentId && e.tenantId === where.tenantId)
          .sort((a, b) => a.seq - b.seq)
          .map((e) => ({ seq: e.seq, type: e.type, payload: e.payload })),
      ),
    },
  };
}

function serviceOver(tx: ReturnType<typeof fakeTx>) {
  const prisma = { $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
  const appendSystemEvent = jest.fn(async (_slug: string, incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    tx.events.push({ incidentId, tenantId: TENANT, seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
    return {};
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { service: new OpsgenieLinkService(prisma as any, { appendSystemEvent } as any), appendSystemEvent };
}

const link = (over: Partial<Row> = {}): Row => ({
  id: 'link-0',
  tenantId: TENANT,
  opsgenieAlertId: ALERT,
  incidentId: INCIDENT,
  createdAt: new Date('2026-09-11T00:00:00Z'),
  ...over,
});

describe('OpsgenieLinkService.recordAction — self-authored echo (M6 regression, d)', () => {
  it("(d) skips a self-authored Acknowledge echo — actor matches the writeback constant, no timeline event", async () => {
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);

    const result = await service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT, OPSGENIE_WRITEBACK_ACTOR);

    expect(result).toEqual({ outcome: 'self-authored', incidentId: INCIDENT });
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('(d) skips a self-authored Close echo the same way', async () => {
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);

    const result = await service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT, OPSGENIE_WRITEBACK_ACTOR);

    expect(result).toEqual({ outcome: 'self-authored', incidentId: INCIDENT });
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('(d) still records a GENUINE human acknowledge — a different actor string is never suppressed', async () => {
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);

    const result = await service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT, 'a-real-human@acme.example');

    expect(result).toEqual({ outcome: 'recorded', incidentId: INCIDENT });
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('(d) still records normally when the delivery carries no actor at all (older Opsgenie payloads)', async () => {
    const tx = fakeTx({ links: [link()] });
    const { service, appendSystemEvent } = serviceOver(tx);

    const result = await service.recordAction(ORG, ALERT, 'opsgenie.alert.closed', ACTION_AT, undefined);

    expect(result).toEqual({ outcome: 'recorded', incidentId: INCIDENT });
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('(d) an unlinked alert is still "ignored", even carrying the writeback actor — the link-miss path is untouched', async () => {
    const tx = fakeTx({ links: [] });
    const { service, appendSystemEvent } = serviceOver(tx);

    const result = await service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT, OPSGENIE_WRITEBACK_ACTOR);

    expect(result).toEqual({ outcome: 'ignored' });
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it("(d) redelivery dedup (type, opsgenieAlertId, actionAt) still holds for genuine human actions, independent of the actor check", async () => {
    const tx = fakeTx({ links: [link()], events: [{ incidentId: INCIDENT, tenantId: TENANT, seq: 0, type: 'incident.triggered', payload: {} }] });
    const { service, appendSystemEvent } = serviceOver(tx);

    await service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT, 'human@acme.example');
    const second = await service.recordAction(ORG, ALERT, 'opsgenie.alert.acknowledged', ACTION_AT, 'human@acme.example');

    expect(second).toEqual({ outcome: 'recorded', incidentId: INCIDENT });
    expect(appendSystemEvent).toHaveBeenCalledTimes(1); // the redelivery appended nothing new
  });
});
