// Feature 20260904-130050: the one build path both the full run and the chat turn use.
import { WidgetBuildService } from './widget-build.service';
import type { DashboardsEngine } from './dashboards.engine';
import type { AgentWidgetSpec } from './widget-request';

const spec: AgentWidgetSpec = {
  widgetId: 'w-5xx-1',
  type: 'chart',
  title: '5xx',
  request: { query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', params: { MetricDataQueries: [] } }, transform: 'passthrough', window: { lookback: '30m' } },
};
const runScope = { resources: ['cloudwatch/query'], capabilities: [{ source: 'cloudwatch', operations: [{ operation: 'getMetricData' }] }] };

function harness(render: Partial<Awaited<ReturnType<DashboardsEngine['renderWidgetWith']>>> = {}) {
  const engine = {
    buildAgentWidget: jest.fn(async () => ({ ok: true, moduleId: 'mod_1', hash: 'sha256:abc', type: 'chart' })),
    renderWidgetWith: jest.fn(async () => ({ data: { series: [{ label: 'a', points: [{ t: '2026-09-04T00:00:00Z', v: 1 }] }] }, provenance: { moduleId: 'mod_1', hash: 'sha256:abc', pluginCalls: [] }, window: { from: 'f', to: 't' }, ...render })),
  } as unknown as DashboardsEngine;
  const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
  let seq = 0;
  const append = async (type: string, payload: Record<string, unknown>): Promise<number> => {
    events.push({ type, payload });
    return ++seq;
  };
  return { svc: new WidgetBuildService(engine), engine, events, append };
}

describe('WidgetBuildService.buildAndRender', () => {
  it('event-sources the full lifecycle; validated carries the build inputs, the hash and the window', async () => {
    const h = harness();
    const out = await h.svc.buildAndRender('t1', runScope, spec, h.append, 'diagnosis-agent');
    expect(out).toEqual({ ok: true });
    expect(h.events.map((e) => e.type)).toEqual(['agent.widget.requested', 'agent.widget.codegen', 'agent.widget.validated', 'agent.widget.signed', 'agent.widget.executed', 'agent.widget.rendered']);
    const validated = h.events[2].payload;
    expect(validated).toMatchObject({ widgetId: 'w-5xx-1', moduleId: 'mod_1', sha256: 'sha256:abc', window: { lookback: '30m' } });
    expect((validated.build as { scope: { query: { window: unknown } } }).scope.query.window).toEqual({ lookback: '30m' });
    expect(h.events[4].payload).toMatchObject({ status: 'rendered', window: { from: 'f', to: 't' }, provenance: { source: 'cloudwatch', operation: 'getMetricData' } });
    // the widget's own default window was used for the first render
    const call = (h.engine.renderWidgetWith as jest.Mock).mock.calls[0];
    expect(call[5]).toMatchObject({ fromMs: expect.any(Number), toMs: expect.any(Number) });
  });

  it('refuses an out-of-scope request before anything is built', async () => {
    const h = harness();
    const out = await h.svc.buildAndRender('t1', { resources: ['other'] }, spec, h.append, 'diagnosis-agent');
    expect(out).toMatchObject({ ok: false, stage: 'scope' });
    expect(h.events.map((e) => e.type)).toEqual(['agent.widget.requested', 'agent.widget.failed']);
    expect(h.engine.buildAgentWidget).not.toHaveBeenCalled();
  });

  it('records an honest no-data when the source answered with nothing, and failed on any other error', async () => {
    const empty = harness({ data: undefined, error: { kind: 'partial-data', message: 'no datapoints in this window' } });
    await empty.svc.buildAndRender('t1', runScope, spec, empty.append, 'diagnosis-agent');
    expect(empty.events.find((e) => e.type === 'agent.widget.executed')?.payload).toMatchObject({ status: 'no-data', data: null, error: 'no datapoints in this window' });
    const broken = harness({ data: undefined, error: { kind: 'runtime-throw', message: 'boom' } });
    const out = await broken.svc.buildAndRender('t1', runScope, spec, broken.append, 'diagnosis-agent');
    expect(out).toMatchObject({ ok: false, stage: 'execute' });
    expect(broken.events.map((e) => e.type)).toContain('agent.widget.failed');
  });

  // 20260921-112107 (T007, research R2): the entity is derived once at build and stamped
  // on `validated` (with its flat key and the title the resource page needs) and on the
  // render provenance; a read that names nothing carries none.
  it('stamps entity, entityKey and title on validated and entity on provenance for a distribution read', async () => {
    const h = harness();
    const distribution: AgentWidgetSpec = {
      ...spec,
      request: {
        ...spec.request,
        query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', params: { MetricDataQueries: [{ Id: 'm0', MetricStat: { Metric: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Dimensions: [{ Name: 'DistributionId', Value: 'E1ABC' }] }, Period: 60, Stat: 'Average' } }] } },
      },
    };
    await h.svc.buildAndRender('t1', runScope, distribution, h.append, 'diagnosis-agent');
    const validated = h.events[2].payload;
    expect(validated).toMatchObject({ title: '5xx', entity: { kind: 'cloudfront_distribution', id: 'E1ABC' }, entityKey: 'cloudfront_distribution:E1ABC' });
    expect(h.events[4].payload).toMatchObject({ provenance: { resource: 'cloudwatch/query', entity: { kind: 'cloudfront_distribution', id: 'E1ABC' } } });
  });

  it('a generic read that names no entity stamps none (title still recorded)', async () => {
    const h = harness();
    await h.svc.buildAndRender('t1', runScope, spec, h.append, 'diagnosis-agent');
    const validated = h.events[2].payload;
    expect(validated).toMatchObject({ title: '5xx' });
    expect(validated).not.toHaveProperty('entity');
    expect(validated).not.toHaveProperty('entityKey');
    expect(h.events[4].payload.provenance).not.toHaveProperty('entity');
  });
});
