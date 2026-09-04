// Feature 20260904-130050: the batched, windowed, cached, rebuild-on-miss data path.
import { BadRequestException } from '@nestjs/common';
import { DashboardsService } from './dashboards.service';
import type { DashboardsEngine } from './dashboards.engine';
import type { IncidentsService } from '../incidents/incidents.service';
import type { PrismaService } from '@landfall/persistence';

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
  const svc = new DashboardsService(incidents, engine, {} as PrismaService);
  return { svc, incidents, engine };
}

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
