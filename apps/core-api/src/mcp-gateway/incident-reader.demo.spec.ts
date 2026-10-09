// incident-reader.demo.spec.ts (specs/20261002-124029-practice-rooms).
//
// The hosted connector answers "what is ongoing?" for somebody on a phone. A demo
// room is a simulated outage: it is never listed as an ongoing incident of the
// organization. A connection scoped to that very room still sees it, titled as a demo.
import { McpIncidentReader } from './incident-reader';

const TENANT = '11111111-1111-4111-8111-111111111111';
const REAL = '22222222-2222-4222-8222-222222222222';
const DEMO = '33333333-3333-4333-8333-333333333333';
const ALERT_ONLY = '44444444-4444-4444-8444-444444444444';

function build() {
  const incidents = [
    { id: ALERT_ONLY, number: 174, title: 'Everything is red', status: 'open', severity: null, createdAt: new Date('2026-10-02T10:20:00Z') },
    { id: DEMO, number: 173, title: 'Checkout 5xx through CloudFront E123ABC, eu-west-1 worst', status: 'open', severity: null, createdAt: new Date('2026-10-02T10:10:00Z') },
    { id: REAL, number: 172, title: 'Payments latency', status: 'open', severity: 'sev2', createdAt: new Date('2026-10-02T10:00:00Z') },
  ];
  const markers = [
    { incidentId: REAL, type: 'incident.triggered', payload: { source: 'datadog', title: 'Payments latency' } },
    { incidentId: DEMO, type: 'incident.triggered', payload: { source: 'cloudwatch', synthetic: true, practice: { runId: 'run-1' } } },
    { incidentId: DEMO, type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } },
    // A demo whose marker has not landed: its alert alone says so.
    { incidentId: ALERT_ONLY, type: 'incident.triggered', payload: { source: 'cloudwatch', synthetic: true, practice: { runId: 'run-2' } } },
  ];
  // specs/20261008-150000-edge-components (FR-10): the people count's one distinct read.
  const humans = [
    { incidentId: REAL, actorId: 'h-lee' },
    { incidentId: REAL, actorId: 'h-dana' },
  ];
  const tx = {
    $executeRaw: async () => 1,
    incident: { findMany: jest.fn(async () => incidents) },
    timelineEvent: {
      findMany: jest.fn(async ({ where }: { where: { incidentId: { in: string[] }; type?: { in: string[] }; actorType?: string } }) =>
        where.actorType === 'human'
          ? humans.filter((h) => where.incidentId.in.includes(h.incidentId))
          : markers.filter((m) => where.incidentId.in.includes(m.incidentId) && (where.type?.in ?? []).includes(m.type)),
      ),
    },
  };
  const prisma = { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) };
  const reader = new McpIncidentReader(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: TENANT, slug: 'acme', orgName: 'Acme', scopes: [], grantId: 'g1' };
  return { reader, scope, tx };
}

describe('McpIncidentReader.listOngoing and demo rooms', () => {
  it('an organization-wide connection is told about real incidents only', async () => {
    const { reader, scope, tx } = build();
    const list = await reader.listOngoing({ ...scope, incidentScope: 'organization' } as never);
    expect(list.map((i) => i.incident)).toEqual(['Acme 172']);
    expect(list[0].title).toBe('Payments latency');
    // One bounded read of the two marker types, for exactly the incidents listed.
    expect(tx.timelineEvent.findMany.mock.calls[0][0].where).toEqual({
      tenantId: TENANT,
      incidentId: { in: [ALERT_ONLY, DEMO, REAL] },
      type: { in: ['demo.marked', 'incident.triggered'] },
    });
    // And one more for the people count, over the listed incidents only: never one per incident.
    expect(tx.timelineEvent.findMany).toHaveBeenCalledTimes(2);
    expect(tx.timelineEvent.findMany.mock.calls[1][0]).toEqual({
      where: { tenantId: TENANT, incidentId: { in: [REAL] }, actorType: 'human' },
      distinct: ['incidentId', 'actorId'],
      select: { incidentId: true, actorId: true },
    });
    expect(list[0]).toMatchObject({ status: 'open', people: 2 });
    expect(JSON.stringify(list)).not.toContain('h-lee');
  });

  it('a connection scoped to the demo room sees its own room, titled as a demo', async () => {
    const { reader, scope } = build();
    const list = await reader.listOngoing({ ...scope, incidentScope: { incidentId: DEMO } } as never);
    expect(list).toHaveLength(1);
    expect(list[0].incident).toBe('Acme 173');
    expect(list[0].title).toMatch(/^Demo \(simulated, not a real incident\): Checkout 5xx/);
  });

  it('a connection scoped to a real incident is unchanged', async () => {
    const { reader, scope } = build();
    const list = await reader.listOngoing({ ...scope, incidentScope: { incidentId: REAL } } as never);
    expect(list.map((i) => [i.incident, i.title])).toEqual([['Acme 172', 'Payments latency']]);
  });
});
