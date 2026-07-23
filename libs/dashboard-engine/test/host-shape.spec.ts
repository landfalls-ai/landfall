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
