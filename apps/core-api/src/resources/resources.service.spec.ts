// resources.service.spec.ts — specs/20260921-112107-widget-resource-identity
// (T011, research.md R3/R4, contracts/resources-api.md). A mocked prisma:
// `withTenant` hands the service a `tx` whose `$queryRaw` answers from fixture
// rows keyed on the SQL text (row query vs. count query, widget vs. trigger
// type), `incident.findMany` answers from a fixture table, and the
// architecture store is a jest.fn() fake. No Nest DI container.
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ArchitectureMapStore } from '@landfall/architecture-map';
import { RESOURCE_PAGE_INCIDENT_CAP } from '@landfall/contracts';
import type { PrismaService } from '@landfall/persistence';
import { ResourcesController } from './resources.controller';
import { ResourcesService } from './resources.service';

const TENANT = '00000000-0000-4000-8000-000000000001';
const KEY = 'cloudfront_distribution:E123ABC';

type Row = { incidentId: string; seq: number; occurredAt: Date; payload: Record<string, unknown> };
type IncidentRow = { id: string; number: number; title: string | null; status: string | null; severity: string | null; createdAt: Date };

const fixtures: { widgetRows: Row[]; triggeredRows: Row[]; counts: { widgets: number; triggered: number }; incidents: IncidentRow[] } = {
  widgetRows: [],
  triggeredRows: [],
  counts: { widgets: 0, triggered: 0 },
  incidents: [],
};
const queryRaw = jest.fn();
const findMany = jest.fn();

jest.mock('@landfall/persistence', () => {
  const actual = jest.requireActual('@landfall/persistence');
  return {
    ...actual,
    PrismaService: class {},
    resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === 'acme' ? TENANT : undefined)),
    withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: queryRaw,
        incident: { findMany },
        organization: { findUnique: async () => ({ name: 'Acme' }) },
      }),
    ),
  };
});

/** Answers a `Prisma.sql` query from the fixtures by inspecting its text and values. */
function answer(sql: { sql?: string; strings?: readonly string[]; values?: unknown[] }) {
  const text = sql.sql ?? (sql.strings ?? []).join('?');
  const values = sql.values ?? [];
  const type = values[1] as string;
  const isCount = /COUNT\(DISTINCT incident_id\)/.test(text);
  if (isCount) return [{ n: type === 'agent.widget.validated' ? fixtures.counts.widgets : fixtures.counts.triggered }];
  return type === 'agent.widget.validated' ? fixtures.widgetRows : fixtures.triggeredRows;
}

function incident(n: number, overrides: Partial<IncidentRow> = {}): IncidentRow {
  return { id: `inc-${n}`, number: n, title: `Incident ${n}`, status: 'investigating', severity: 'sev2', createdAt: new Date(Date.UTC(2026, 8, 1, n % 24)), ...overrides };
}

function widgetRow(n: number, widgetId: string, payload: Record<string, unknown> = {}, minutesAgo = 0): Row {
  return { incidentId: `inc-${n}`, seq: 10, occurredAt: new Date(Date.UTC(2026, 8, 21, 12, 0, 0) - minutesAgo * 60_000), payload: { widgetId, entityKey: KEY, ...payload } };
}

function harness(elements: Array<Record<string, unknown>> = []) {
  const store = { findElementByKeys: jest.fn(async () => elements) } as unknown as ArchitectureMapStore;
  const svc = new ResourcesService({} as PrismaService, store);
  return { svc, store };
}

beforeEach(() => {
  fixtures.widgetRows = [];
  fixtures.triggeredRows = [];
  fixtures.counts = { widgets: 0, triggered: 0 };
  fixtures.incidents = [];
  queryRaw.mockReset();
  queryRaw.mockImplementation(async (sql: Parameters<typeof answer>[0]) => answer(sql));
  findMany.mockReset();
  findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => fixtures.incidents.filter((i) => where.id.in.includes(i.id)));
});

describe('ResourcesService.getResourcePage (T011)', () => {
  it('groups validated-widget rows by incident, most recent first, with title/type fallbacks and ISO builtAt', async () => {
    fixtures.incidents = [incident(1), incident(2)];
    fixtures.widgetRows = [
      widgetRow(2, 'w-c', { title: '5xx rate', type: 'chart' }, 0),
      widgetRow(1, 'w-a', { title: 'Origin latency', type: 'timeseries' }, 5),
      widgetRow(2, 'w-d', {}, 7),
      widgetRow(1, 'w-b', { title: '' }, 9),
    ];
    fixtures.counts = { widgets: 2, triggered: 0 };
    const { svc } = harness();
    const out = await svc.getResourcePage('acme', KEY);

    expect(out.entity).toEqual({ kind: 'cloudfront_distribution', id: 'E123ABC' });
    expect(out.key).toBe(KEY);
    expect(out.widgets.map((g) => g.incident.id)).toEqual(['inc-2', 'inc-1']);
    expect(out.widgets[0].widgets).toEqual([
      { widgetId: 'w-c', title: '5xx rate', type: 'chart', builtAt: '2026-09-21T12:00:00.000Z' },
      { widgetId: 'w-d', title: 'w-d', type: 'chart', builtAt: '2026-09-21T11:53:00.000Z' },
    ]);
    expect(out.widgets[1].widgets.map((w) => [w.widgetId, w.title, w.type])).toEqual([
      ['w-a', 'Origin latency', 'timeseries'],
      ['w-b', 'w-b', 'chart'],
    ]);
    expect(out.widgets[0].incident).toEqual({ id: 'inc-2', number: 2, displayId: 'Acme 2', title: 'Incident 2', status: 'investigating', severity: 'sev2', createdAt: '2026-09-01T02:00:00.000Z' });
    expect(out.triggered).toEqual([]);
    expect(out.totals).toEqual({ widgets: 2, triggered: 0 });
    expect(out.architecture).toBeNull();
    // one incident lookup for both sections, never per-incident fan-out
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where.id.in.sort()).toEqual(['inc-1', 'inc-2']);
  });

  it('lists triggered incidents once each, most recent first, and takes the section total from the count query', async () => {
    fixtures.incidents = [incident(3), incident(4)];
    fixtures.triggeredRows = [
      { incidentId: 'inc-4', seq: 0, occurredAt: new Date('2026-09-21T10:00:00Z'), payload: { entityKey: KEY } },
      { incidentId: 'inc-3', seq: 0, occurredAt: new Date('2026-09-20T10:00:00Z'), payload: { entityKey: KEY } },
      { incidentId: 'inc-4', seq: 7, occurredAt: new Date('2026-09-19T10:00:00Z'), payload: { entityKey: KEY } },
    ];
    fixtures.counts = { widgets: 0, triggered: 9 };
    const { svc } = harness();
    const out = await svc.getResourcePage('acme', KEY);
    expect(out.triggered.map((i) => i.id)).toEqual(['inc-4', 'inc-3']);
    expect(out.totals.triggered).toBe(9);
    expect(out.widgets).toEqual([]);
  });

  it('caps each section at RESOURCE_PAGE_INCIDENT_CAP distinct incidents while totals carry the full count', async () => {
    const n = RESOURCE_PAGE_INCIDENT_CAP + 10;
    fixtures.incidents = Array.from({ length: n }, (_, i) => incident(i + 1));
    fixtures.widgetRows = Array.from({ length: n }, (_, i) => widgetRow(i + 1, `w-${i + 1}`, { title: `W${i + 1}`, type: 'chart' }, i));
    fixtures.triggeredRows = fixtures.widgetRows.map((r) => ({ ...r, seq: 0, payload: { entityKey: KEY } }));
    fixtures.counts = { widgets: n, triggered: n };
    const { svc } = harness();
    const out = await svc.getResourcePage('acme', KEY);
    expect(out.widgets).toHaveLength(RESOURCE_PAGE_INCIDENT_CAP);
    expect(out.widgets[0].incident.id).toBe('inc-1');
    expect(out.widgets[RESOURCE_PAGE_INCIDENT_CAP - 1].incident.id).toBe(`inc-${RESOURCE_PAGE_INCIDENT_CAP}`);
    expect(out.triggered).toHaveLength(RESOURCE_PAGE_INCIDENT_CAP);
    expect(out.totals).toEqual({ widgets: n, triggered: n });
  });

  it('matches the architecture element by both key forms (verbatim and normalized) and maps the first hit', async () => {
    const el = { id: 'el-1', tenantId: TENANT, elementType: 'external_dependency', elementKey: 'e123abc', title: 'CloudFront (checkout)', summary: 'edge for checkout', confidence: 'established', status: 'active' };
    const { svc, store } = harness([el, { ...el, id: 'el-2' }]);
    const out = await svc.getResourcePage('acme', KEY);
    expect(store.findElementByKeys).toHaveBeenCalledWith(TENANT, ['E123ABC', 'e123abc']);
    expect(out.architecture).toEqual({ id: 'el-1', elementType: 'external_dependency', title: 'CloudFront (checkout)', summary: 'edge for checkout', confidence: 'established' });
  });

  it('omits summary when the element has none', async () => {
    const { svc } = harness([{ id: 'el-1', elementType: 'service', elementKey: 'x', title: 'X', summary: '', confidence: 'suspected' }]);
    const out = await svc.getResourcePage('acme', KEY);
    expect(out.architecture).toEqual({ id: 'el-1', elementType: 'service', title: 'X', confidence: 'suspected' });
  });

  it('issues the four indexed timeline queries with the identical entityKey predicate', async () => {
    const { svc } = harness();
    await svc.getResourcePage('acme', KEY);
    expect(queryRaw).toHaveBeenCalledTimes(4);
    for (const [sql] of queryRaw.mock.calls) {
      expect(sql.sql).toMatch(/payload->>'entityKey' = \?/);
      expect(sql.values.slice(0, 3)).toEqual([TENANT, expect.stringMatching(/^(agent\.widget\.validated|incident\.triggered)$/), KEY]);
    }
    expect(queryRaw.mock.calls.filter(([sql]) => /ORDER BY occurred_at DESC/.test(sql.sql))).toHaveLength(2);
    expect(queryRaw.mock.calls.filter(([sql]) => /COUNT\(DISTINCT incident_id\)/.test(sql.sql))).toHaveLength(2);
  });

  it('400s on a malformed key and 404s on an unknown organization', async () => {
    const { svc } = harness();
    await expect(svc.getResourcePage('acme', 'nocolon')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.getResourcePage('acme', 'Bad Kind:x')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.getResourcePage('nope', KEY)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ResourcesController (T011)', () => {
  it('400s before reaching the service when the key is missing or malformed', async () => {
    const svc = { getResourcePage: jest.fn() } as unknown as ResourcesService;
    const ctl = new ResourcesController(svc);
    await expect(ctl.getResourcePage('acme', undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.getResourcePage('acme', ':E123')).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.getResourcePage('acme', 'cloudfront_distribution:')).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.getResourcePage).not.toHaveBeenCalled();
  });

  it('passes a well-formed key through to the service', async () => {
    const svc = { getResourcePage: jest.fn(async () => ({ ok: true })) } as unknown as ResourcesService;
    const ctl = new ResourcesController(svc);
    await expect(ctl.getResourcePage('acme', KEY)).resolves.toEqual({ ok: true });
    expect(svc.getResourcePage).toHaveBeenCalledWith('acme', KEY);
  });
});
