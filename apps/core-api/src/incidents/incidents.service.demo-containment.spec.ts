// incidents.service.demo-containment.spec.ts — specs/20261002-124029-practice-rooms
// (FR-026): a demo room sends nothing outside the product.
//
// The resolved wrap-up email goes to every human who took part in an incident, on
// the open-to-resolved transition. An incident marked `demo.marked { synthetic:
// true }` (the first-run guided demo, or a Demo sandbox run) never happened, so
// resolving it notifies nobody. A real incident is unchanged.
//
// `appendEventInTx` is driven against a fake transaction holding one incident's
// timeline: the same refold the service does on every append, with no database.
import { IncidentsService } from './incidents.service';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INCIDENT = '33333333-3333-4333-8333-333333333333';
const DANA = '22222222-2222-4222-8222-222222222222';

interface Row {
  id: string;
  tenantId: string;
  incidentId: string;
  seq: bigint;
  type: string;
  actorType: string;
  actorId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

function row(seq: number, type: string, payload: Record<string, unknown>, actorType = 'system', actorId = 'cloudwatch'): Row {
  return { id: `e-${seq}`, tenantId: TENANT, incidentId: INCIDENT, seq: BigInt(seq), type, actorType, actorId, payload, occurredAt: new Date(Date.UTC(2026, 9, 2, 10, seq)) };
}

function build(seed: Row[]) {
  const rows = [...seed];
  const incident = { id: INCIDENT, number: 172, status: 'open' as string | null };
  const tx = {
    incident: {
      findUnique: jest.fn(async () => ({ ...incident })),
      update: jest.fn(async ({ data }: { data: { status: string | null } }) => {
        incident.status = data.status;
        return {};
      }),
    },
    timelineEvent: {
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'occurredAt'> }) => {
        const created = { ...data, id: `e-${data.seq}`, occurredAt: new Date(Date.UTC(2026, 9, 2, 11, 0)) } as Row;
        rows.push(created);
        return created;
      }),
      findMany: jest.fn(async () => [...rows].sort((a, b) => Number(a.seq - b.seq))),
    },
    incidentMetrics: {
      updateMany: jest.fn(async () => ({ count: 1 })),
      createMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const mailer = { send: jest.fn(async () => undefined) };
  const service = new IncidentsService(
    {} as never,
    outbox as never,
    {} as never,
    { publishIncidentEvent: jest.fn() } as never,
    mailer as never,
    { publicBaseUrl: 'https://app.test' } as never,
    { capture: jest.fn() } as never,
  );
  const resolve = (seq: number) =>
    service.appendEventInTx(tx as never, TENANT, INCIDENT, { type: 'status.changed', expectedSeq: seq, payload: { status: 'resolved' } }, 'human', DANA);
  return { service, resolve, outbox };
}

const TRIGGERED = row(0, 'incident.triggered', { source: 'cloudwatch', title: 'Checkout 5xx', entity: { kind: 'cloudfront_distribution', id: 'E123ABC' } });
const PROPOSED = row(1, 'severity.proposed', { severity: 'sev2', basis: 'cloudwatch state=ALARM' });
const CHAT = row(3, 'chat.message', { text: 'on it' }, 'human', DANA);

describe('the resolved email and demo rooms', () => {
  it('a real incident resolving produces the notice for the people who took part', async () => {
    const { resolve } = build([TRIGGERED, PROPOSED, CHAT]);
    const { resolvedNotice } = await resolve(4);
    expect(resolvedNotice).toMatchObject({ number: 172, title: 'Checkout 5xx', humanActorIds: [DANA] });
  });

  it('a Demo sandbox room resolving produces no notice: nobody is emailed', async () => {
    const marker = row(2, 'demo.marked', { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } }, 'system', 'demo-sandbox');
    const { resolve, outbox } = build([TRIGGERED, PROPOSED, marker, CHAT]);
    const { resolvedNotice, event } = await resolve(4);
    expect(resolvedNotice).toBeNull();
    // The resolve itself is an ordinary, durable append: only the notice is withheld.
    expect(event.type).toBe('status.changed');
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });

  it('the first-run guided demo resolving produces no notice either', async () => {
    const marker = row(0, 'demo.marked', { synthetic: true, scenario: 'cloudfront-5xx' }, 'human', DANA);
    const { resolve } = build([marker, row(1, 'chat.message', { text: 'hello' }, 'human', DANA)]);
    expect((await resolve(2)).resolvedNotice).toBeNull();
  });

  it('a marker that does not say synthetic withholds nothing', async () => {
    const { resolve } = build([TRIGGERED, PROPOSED, row(2, 'demo.marked', {}), CHAT]);
    expect((await resolve(4)).resolvedNotice).not.toBeNull();
  });
});
