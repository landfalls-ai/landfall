// Feature 20260904-130050: the batched, windowed, cached, rebuild-on-miss data path.
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DashboardsService } from './dashboards.service';
import type { DashboardsEngine } from './dashboards.engine';
import type { IncidentsService } from '../incidents/incidents.service';
import type { PrismaService } from '@landfall/persistence';
import type { AppConfigService } from '@landfall/config';

jest.mock('@landfall/persistence', () => ({ PrismaService: class {}, resolveTenantIdBySlug: async (_p: unknown, slug: string) => (slug === 'acme' ? 'tenant-acme' : slug === 'globex' ? 'tenant-globex' : null) }));

const validated = (widgetId: string, moduleId: string) => ({
  type: 'agent.widget.validated',
  seq: 5,
  occurredAt: '2026-09-04T14:40:00Z',
  payload: { widgetId, moduleId, sha256: 'sha256:x', type: 'chart', descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type: 'chart', question: '' }, scope: { tenantId: 't', sources: [], operations: [], resources: [], connectionId: 'prod' }, transform: 'passthrough' } },
});

function harness(timeline: Array<Record<string, unknown>>) {
  const incidents = {
    getTimelineByTenant: jest.fn(async () => timeline),
    getTimeline: jest.fn(async () => timeline),
  } as unknown as IncidentsService;
  const engine = {
    ensureModule: jest.fn(async () => ({ ok: true })),
    renderWidgetWith: jest.fn(async () => ({ data: { series: [] }, provenance: { moduleId: 'm', hash: 'h', pluginCalls: [] }, window: { from: 'f', to: 't' } })),
  } as unknown as DashboardsEngine;
  const config = { widgetExecutor: { executor: 'sandbox-worker', workerUrl: 'http://w', workerToken: 't' } } as unknown as AppConfigService;
  const svc = new DashboardsService(incidents, engine, {} as PrismaService, config);
  return { svc, incidents, engine };
}

describe('DashboardsService.getWidgetDetail (20260921-092354 widget info view)', () => {
  const requested = { type: 'agent.widget.requested', seq: 4, occurredAt: '2026-09-04T14:39:00Z', payload: { widgetId: 'w-a', widgetType: 'chart', title: 'Errors', source: 'cloudwatch', resource: 'r', rationale: 'why' } };

  it('folds the widget events into a detail with the deployment executor kind, reading the timeline once by tenant', async () => {
    const h = harness([requested, validated('w-a', 'mod-a')]);
    const out = await h.svc.getWidgetDetail('acme', 'inc-1', 'w-a');
    expect(h.incidents.getTimelineByTenant).toHaveBeenCalledTimes(1);
    expect((h.incidents.getTimelineByTenant as jest.Mock).mock.calls[0].slice(0, 2)).toEqual(['tenant-acme', 'inc-1']);
    expect((h.incidents.getTimelineByTenant as jest.Mock).mock.calls[0][3]).toEqual(['agent.widget.requested', 'agent.widget.validated', 'agent.widget.executed', 'agent.widget.failed']);
    expect(out).toMatchObject({ widgetId: 'w-a', type: 'chart', title: 'Errors', rationale: 'why', moduleId: 'mod-a', sha256: 'sha256:x', executor: { kind: 'sandbox-worker' }, seqs: { requested: 4, validated: 5 }, requestedAt: '2026-09-04T14:39:00Z' });
    expect(out).not.toHaveProperty('data');
    expect(h.engine.renderWidgetWith).not.toHaveBeenCalled();
  });

  it('404s when no event names the widget, and when the organization is unknown', async () => {
    const h = harness([requested, validated('w-a', 'mod-a')]);
    await expect(h.svc.getWidgetDetail('acme', 'inc-1', 'w-missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.svc.getWidgetDetail('nope', 'inc-1', 'w-a')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DashboardsService.getWidgetsData', () => {
  it('reads the timeline once with a type filter, resolves every id, and reports unknown ids per widget', async () => {
    const openedAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const h = harness([{ type: 'incident.triggered', seq: 0, occurredAt: openedAt, payload: {} }, validated('w-a', 'mod-a')]);
    const res = await h.svc.getWidgetsData('acme', 'inc-1', ['w-a', 'w-missing'], 'user-1');
    expect(h.incidents.getTimelineByTenant).toHaveBeenCalledTimes(1);
    expect((h.incidents.getTimelineByTenant as jest.Mock).mock.calls[0][3]).toEqual(expect.arrayContaining(['agent.widget.validated', 'incident.triggered']));
    expect(res.widgets['w-a']).toMatchObject({ status: 'rendered', window: { from: 'f', to: 't' } });
    expect(res.widgets['w-missing']).toMatchObject({ status: 'failed', error: { kind: 'not-found' } });
    // a trigger-created incident anchors the incident window on incident.triggered
    expect(res.window.label).toBe('incident window');
    expect(Date.parse(res.window.from)).toBe(Date.parse(openedAt) - 30 * 60_000);
  });

  it('rebuilds a module that is not loaded and fails the widget when the rebuild is refused', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    (h.engine.ensureModule as jest.Mock).mockResolvedValueOnce({ ok: false, error: 'rebuilt artifact hash does not match the hash recorded at build time' });
    const res = await h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'user-1');
    expect(res.widgets['w-a']).toMatchObject({ status: 'failed', error: { kind: 'module-unavailable' } });
    expect(h.engine.renderWidgetWith).not.toHaveBeenCalled();
  });

  it('serves a second viewer of the same organization from the cache and never another organization', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    await h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'user-1', { lookback: '15m' });
    await h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'user-2', { lookback: '15m' });
    expect(h.engine.renderWidgetWith).toHaveBeenCalledTimes(1);
    await h.svc.getWidgetsData('globex', 'inc-1', ['w-a'], 'user-3', { lookback: '15m' });
    expect(h.engine.renderWidgetWith).toHaveBeenCalledTimes(2);
    expect((h.engine.renderWidgetWith as jest.Mock).mock.calls[1][0]).toBe('tenant-globex');
  });

  it('refuses a bad window, an empty list and more than the batch cap', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    await expect(h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'u', { lookback: '9d' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.svc.getWidgetsData('acme', 'inc-1', [], 'u')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.svc.getWidgetsData('acme', 'inc-1', Array.from({ length: 41 }, (_, i) => `w${i}`), 'u')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('surfaces the provider message on no-data', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    (h.engine.renderWidgetWith as jest.Mock).mockResolvedValueOnce({ error: { kind: 'partial-data', message: 'not-configured: this organization has no "cloudwatch" connection' }, provenance: { moduleId: 'm', hash: 'h', pluginCalls: [] } });
    const res = await h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'u', { lookback: '1h' });
    expect(res.widgets['w-a']).toMatchObject({ status: 'no-data', error: { message: expect.stringContaining('not-configured') } });
  });
});

describe('DashboardsService.getWidgetsData — per-widget windows (20260921-102919 brush to zoom, R3)', () => {
  const from = '2026-09-20T14:02:00.000Z';
  const to = '2026-09-20T14:19:00.000Z';

  it('renders an overridden widget for its own window and the rest for the batch window', async () => {
    const h = harness([validated('w-a', 'mod-a'), validated('w-b', 'mod-b')]);
    // The engine reports the window it rendered for (bounds is the 6th argument).
    (h.engine.renderWidgetWith as jest.Mock).mockImplementation(async (_t: string, _a: string, _m: string, _ty: string, _d: unknown, bounds: { fromMs: number; toMs: number }) => ({
      data: { series: [] },
      provenance: { moduleId: 'm', hash: 'h', pluginCalls: [] },
      window: { from: new Date(bounds.fromMs).toISOString(), to: new Date(bounds.toMs).toISOString() },
    }));
    const res = await h.svc.getWidgetsData('acme', 'inc-1', ['w-a', 'w-b'], 'u', { lookback: '3h' }, { 'w-a': { from, to } });

    const calls = (h.engine.renderWidgetWith as jest.Mock).mock.calls as Array<[string, string, string, string, unknown, { fromMs: number; toMs: number }]>;
    expect(calls).toHaveLength(2);
    const byModule = new Map(calls.map((c) => [c[2], c[5]]));
    expect(byModule.get('mod-a')).toEqual({ fromMs: Date.parse(from), toMs: Date.parse(to) });
    const batch = byModule.get('mod-b')!;
    expect(batch.toMs - batch.fromMs).toBe(3 * 60 * 60_000);
    expect(batch).not.toEqual(byModule.get('mod-a'));

    expect(res.widgets['w-a'].window).toEqual({ from, to });
    expect(res.widgets['w-b'].window).toEqual({ from: res.window.from, to: res.window.to });
    expect(res.window.label).toBe('last 3 hours');
  });

  it('rejects a windows key that is not in widgetIds, naming the id, before reading anything', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    await expect(h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'u', undefined, { 'w-zzz': { lookback: '1h' } })).rejects.toThrow(
      'windows names a widget not in widgetIds: w-zzz',
    );
    expect(h.incidents.getTimelineByTenant).not.toHaveBeenCalled();
    expect(h.engine.renderWidgetWith).not.toHaveBeenCalled();
  });

  it('rejects a reversed per-widget window with a 400 naming the id', async () => {
    const h = harness([validated('w-a', 'mod-a')]);
    const p = h.svc.getWidgetsData('acme', 'inc-1', ['w-a'], 'u', undefined, { 'w-a': { from: to, to: from } });
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(p).rejects.toThrow('window for w-a rejected: window is reversed');
    expect(h.engine.renderWidgetWith).not.toHaveBeenCalled();
  });
});

describe('DashboardsService.getWidgetsData — dashboard-version widgets (review round 2)', () => {
  const version = { type: 'dashboard.version.created', seq: 1, occurredAt: '2026-09-04T14:32:00Z', payload: { incidentId: 'inc-1', version: 1, widgets: [{ id: 'inc-1-w0', type: 'chart', title: 'c', moduleId: 'mod-v', hash: 'sha256:v' }], layout: [], provenance: [] } };

  it('rebuilds a missing version module by its deterministic name and caches renders per tenant', async () => {
    const h = harness([version]);
    const engine = h.engine as unknown as { ensureVersionedModule: jest.Mock };
    engine.ensureVersionedModule = jest.fn(async () => ({ ok: true }));
    await h.svc.getWidgetsData('acme', 'inc-1', ['inc-1-w0'], 'u1', { lookback: '1h' });
    await h.svc.getWidgetsData('acme', 'inc-1', ['inc-1-w0'], 'u2', { lookback: '1h' });
    expect(engine.ensureVersionedModule).toHaveBeenCalledWith('mod-v', 'tenant-acme', 'chart', 'inc-1-0-chart', 'sha256:v');
    expect(h.engine.renderWidgetWith).toHaveBeenCalledTimes(1);
  });

  it('fails the widget when the version module cannot be rebuilt', async () => {
    const h = harness([version]);
    (h.engine as unknown as { ensureVersionedModule: jest.Mock }).ensureVersionedModule = jest.fn(async () => ({ ok: false, error: 'rebuilt artifact hash does not match the hash recorded at build time' }));
    const res = await h.svc.getWidgetsData('acme', 'inc-1', ['inc-1-w0'], 'u1', { lookback: '1h' });
    expect(res.widgets['inc-1-w0']).toMatchObject({ status: 'failed', error: { kind: 'module-unavailable' } });
  });
});
