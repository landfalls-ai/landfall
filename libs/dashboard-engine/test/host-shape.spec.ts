// host-shape.spec.ts — feature 013 wire: PanelHost.render shapes NON-numeric raw
// (log events) from the actual payload, so a logView renders its real messages
// instead of an empty numeric series. Metric shapes keep the transformed series.
import {
  buildModule,
  EphemeralKeyProvider,
  ModuleRegistry,
  PanelHost,
  TemplateCodeGenerator,
  type CallerContext,
  type DataProxy,
  type Invocation,
  type RawData,
  type Scope,
} from '../src';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SESSION: CallerContext = { tenantId: TENANT, actorId: 'diagnosis-agent' };
const CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };

function logScope(): Scope {
  return { tenantId: TENANT, sources: ['cloudwatch'], operations: ['filterLogEvents'], resources: ['eu-west-1/logs'] };
}

class LogProxy implements DataProxy {
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    return {
      source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: '2026-07-23T14:00:00.000Z',
      raw: { events: [{ message: 'origin 502 Bad Gateway' }, { message: 'origin 502 Bad Gateway' }] },
    };
  }
}

describe('feature 013 wire — non-numeric raw renders from its actual shape', () => {
  it('a log-events payload → shape "log-events" + shaped logView lines (not fake numbers)', async () => {
    const keys = new EphemeralKeyProvider();
    const registry = new ModuleRegistry(keys);
    const host = new PanelHost({ registry, proxy: new LogProxy(), audit: { record() {} }, tenants: [TENANT] });
    const code = await new TemplateCodeGenerator({ transform: 'passthrough' }).generate({ type: 'logView', title: 'logs', question: '' });
    const manifest = await buildModule({ code, scope: logScope() }, keys, registry);

    const r = await host.render({ ctx: SESSION, moduleId: manifest.moduleId, config: CONFIG, widgetType: 'logView' });
    expect(r.outcome).toBe('ok');
    expect(r.data?.shape).toBe('log-events');
    const lines = (r.data?.shaped as { lines?: Array<{ message: string }> } | undefined)?.lines ?? [];
    expect(lines).toHaveLength(2);
    expect(lines[0].message).toContain('502 Bad Gateway'); // real log text, not a number
    // the numeric series is empty for a non-numeric payload — no fabrication
    expect(r.data?.series).toEqual([]);
  });
});

// 20260906-204144-data-source-sdk (T042): the host asks the source's own shape adapter
// first; the structural path is the fallback, and an adapter that throws is ignored.
describe('20260906-204144-data-source-sdk — the shape dep drives the series and log paths', () => {
  const T0 = '2026-09-04T14:00:00.000Z';
  const T1 = '2026-09-04T14:01:00.000Z';

  class VendorProxy implements DataProxy {
    constructor(private readonly raw: unknown) {}
    // eslint-disable-next-line @typescript-eslint/require-await
    async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
      return { source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: T0, raw: this.raw };
    }
  }

  async function renderWith(raw: unknown, widgetType: 'chart' | 'logView', shape?: (r: RawData) => { series?: Array<{ label: string; points: Array<{ t: string; v: number }> }>; entries?: Array<{ t: string; line: string }> } | undefined) {
    const keys = new EphemeralKeyProvider();
    const registry = new ModuleRegistry(keys);
    const host = new PanelHost({ registry, proxy: new VendorProxy(raw), audit: { record() {} }, tenants: [TENANT], ...(shape ? { shape } : {}) });
    const code = await new TemplateCodeGenerator({ transform: 'passthrough' }).generate({ type: widgetType, title: 't', question: '' });
    const manifest = await buildModule({ code, scope: logScope() }, keys, registry);
    return host.render({ ctx: SESSION, moduleId: manifest.moduleId, config: CONFIG, widgetType });
  }

  it('a vendor metric payload renders as a chart only through the adapter; without one it yields no series', async () => {
    const vendor = { Datapoints: [{ Timestamp: T1, Average: 6.1 }, { Timestamp: T0, Average: 0.2 }] };
    const adapted = await renderWith(vendor, 'chart', (r) => ({ series: [{ label: '5xx', points: [{ t: T0, v: 0.2 }, { t: T1, v: 6.1 }] }] }));
    expect(adapted.outcome).toBe('ok');
    expect(adapted.data?.shape).toBe('metric-series');
    expect(adapted.data?.series).toEqual([0.2, 6.1]);
    expect((adapted.data?.shaped as { series: Array<{ label: string; points: unknown[] }> }).series[0]).toMatchObject({ label: '5xx' });

    const unshaped = await renderWith(vendor, 'chart');
    expect(unshaped.outcome).toBe('ok');
    expect(unshaped.data?.series).toEqual([]);
    expect(unshaped.data?.seriesSet).toEqual([]);
  });

  it('adapter entries drive the log path for a payload the structural fallback does not know', async () => {
    const vendor = { data: { resultType: 'streams', result: [{ stream: { app: 'web' }, values: [['1788522000123456789', 'GET /api 502']] }] } };
    const r = await renderWith(vendor, 'logView', () => ({ entries: [{ t: T0, line: 'GET /api 502' }] }));
    expect(r.outcome).toBe('ok');
    expect(r.data?.shape).toBe('log-events');
    expect((r.data?.shaped as { lines: Array<{ t?: string; message: string }> }).lines).toEqual([{ t: T0, message: 'GET /api 502' }]);
  });

  it('a throwing adapter falls back to the structural path', async () => {
    const r = await renderWith({ events: [{ message: 'origin 502' }] }, 'logView', () => {
      throw new Error('adapter broke');
    });
    expect(r.outcome).toBe('ok');
    expect(r.data?.shape).toBe('log-events');
    expect((r.data?.shaped as { lines: Array<{ message: string }> }).lines).toEqual([{ message: 'origin 502' }]);
  });
});
