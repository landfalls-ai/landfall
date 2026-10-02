// multi-source.service.similar.spec.ts — specs/20261002-124029-practice-rooms (FR-026).
//
// Similar-incident suggestions never cross between demo rooms and the
// organization's real record: a demo room (the first-run guided demo, or a Demo
// sandbox run) is never offered to a real incident, and is offered none itself.
import { NotFoundException } from '@nestjs/common';
import { resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { MultiSourceTriggersService } from './multi-source.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(),
  resolveTenantIdBySlug: jest.fn(),
}));

const TENANT = '11111111-1111-4111-8111-111111111111';

interface Incident { id: string; title: string }
interface Marker { incidentId: string; type: string; payload: Record<string, unknown> }

function build(incidents: Incident[], markers: Marker[]) {
  const tx = {
    incident: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => incidents.find((i) => i.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: { where: { NOT: { id: string } } }) => incidents.filter((i) => i.id !== where.NOT.id)),
    },
    timelineEvent: {
      findMany: jest.fn(async ({ where }: { where: { tenantId: string; incidentId: { in: string[] }; type: { in: string[] } } }) =>
        markers.filter((m) => where.type.in.includes(m.type) && where.incidentId.in.includes(m.incidentId)),
      ),
    },
  };
  jest.mocked(resolveTenantIdBySlug).mockResolvedValue(TENANT);
  jest.mocked(withTenant).mockImplementation((async (_prisma: unknown, _tenantId: string, fn: (t: unknown) => unknown) => fn(tx)) as never);
  const service = new MultiSourceTriggersService({} as never, {} as never);
  return { service, tx };
}

const REAL_A = { id: 'real-a', title: 'Checkout 5xx through CloudFront' };
const REAL_B = { id: 'real-b', title: 'Checkout 5xx after deploy' };
const DEMO_SANDBOX = { id: 'demo-1', title: 'Checkout 5xx through CloudFront E123ABC, eu-west-1 worst' };
const GUIDED_DEMO = { id: 'demo-2', title: 'CloudFront 5xx checkout' };
const MARKERS: Marker[] = [
  { incidentId: 'demo-1', type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } },
  { incidentId: 'demo-2', type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
];

describe('MultiSourceTriggersService.similar and demo rooms', () => {
  it('a real incident is offered real incidents only, never a demo room', async () => {
    const { service, tx } = build([REAL_A, REAL_B, DEMO_SANDBOX, GUIDED_DEMO], MARKERS);
    const { items } = await service.similar('acme', 'real-a');
    expect(items.map((i) => i.incidentId)).toEqual(['real-b']);
    // The marker read is scoped to the tenant, to the incidents in play and to the two marker types.
    expect(tx.timelineEvent.findMany.mock.calls[0][0].where).toEqual({
      tenantId: TENANT,
      incidentId: { in: ['real-a', 'real-b', 'demo-1', 'demo-2'] },
      type: { in: ['demo.marked', 'incident.triggered'] },
    });
  });

  it('a demo room is offered nothing, however similar the real record looks', async () => {
    const { service } = build([REAL_A, REAL_B, DEMO_SANDBOX, GUIDED_DEMO], MARKERS);
    expect(await service.similar('acme', 'demo-1')).toEqual({ items: [] });
    expect(await service.similar('acme', 'demo-2')).toEqual({ items: [] });
  });

  it('a Demo sandbox room whose marker never landed is still a demo: its seq-0 alert says so', async () => {
    const alertOnly: Marker[] = [{ incidentId: 'demo-1', type: 'incident.triggered', payload: { source: 'cloudwatch', synthetic: true, practice: { runId: 'run-1' } } }];
    const { service } = build([REAL_A, REAL_B, DEMO_SANDBOX], alertOnly);
    expect((await service.similar('acme', 'real-a')).items.map((i) => i.incidentId)).toEqual(['real-b']);
    expect(await service.similar('acme', 'demo-1')).toEqual({ items: [] });
  });

  it('with no demo anywhere it ranks exactly the organization incidents, as before', async () => {
    const { service } = build([REAL_A, REAL_B, DEMO_SANDBOX], []);
    const { items } = await service.similar('acme', 'real-a');
    expect(items.map((i) => i.incidentId).sort()).toEqual(['demo-1', 'real-b']);
  });

  it('a marker that does not say synthetic excludes nothing', async () => {
    const { service } = build([REAL_A, REAL_B], [{ incidentId: 'real-b', type: 'demo.marked', payload: {} }]);
    const { items } = await service.similar('acme', 'real-a');
    expect(items.map((i) => i.incidentId)).toEqual(['real-b']);
  });

  it('an incident that does not exist is a 404', async () => {
    const { service } = build([REAL_A], []);
    await expect(service.similar('acme', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
