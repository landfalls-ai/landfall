// template-generator.spec.ts — the feature-005 EVAL (no LLM).
//
// Proves the REAL template CodeGenerator (the "code behind the widget") runs
// through the full feature-003 pipeline — build → validate allowlist+ABI → bound
// → sha256 → sign → sandbox build_query → credential wall → sandbox transform →
// contract-validate — and produces REAL executed series (not a hand-authored
// constant) for each requested transform, on the canonical CloudFront-5xx fault
// window. It also re-confirms the pipeline still REJECTS adversarial modules, so
// the seam did not widen the security surface.

import {
  buildModule,
  EphemeralKeyProvider,
  evilImportModule,
  missingExportModule,
  ModuleRegistry,
  overMemoryModule,
  PanelHost,
  shapeWidgetData,
  TemplateCodeGenerator,
  validateWidgetData,
  type CallerContext,
  type DataProxy,
  type ExecutionResult,
  type Invocation,
  type RawData,
  type Scope,
  type WidgetTransform,
  type WidgetType,
} from '../src';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SESSION: CallerContext = { tenantId: TENANT, actorId: 'diagnosis-agent' };
const CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };
const FAULT_WINDOW_5XX = [0.2, 0.2, 0.3, 1.4, 3.8, 6.1, 5.9, 4.2, 1.1, 0.3];

function scope(): Scope {
  return { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] };
}

class ScenarioProxy implements DataProxy {
  constructor(private readonly series: number[]) {}
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    return { source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: '2026-07-22T14:32:00.000Z', raw: { series: this.series } };
  }
}

async function run(transform: WidgetTransform, series: number[], type: WidgetType = 'chart'): Promise<ExecutionResult> {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const host = new PanelHost({ registry, proxy: new ScenarioProxy(series), audit: { record() {} }, tenants: [TENANT] });
  const gen = new TemplateCodeGenerator({ transform });
  const code = await gen.generate({ type, title: 'w', question: '' });
  const manifest = await buildModule({ code, scope: scope() }, keys, registry);
  return host.render({ ctx: SESSION, moduleId: manifest.moduleId, config: CONFIG });
}

describe('EVAL — feature-005 template CodeGenerator (real executed data, no LLM)', () => {
  it('passthrough: the produced chart series equals the executed plugin data', async () => {
    const r = await run('passthrough', FAULT_WINDOW_5XX);
    expect(r.outcome).toBe('ok');
    expect(r.data?.series).toEqual(FAULT_WINDOW_5XX); // REAL executed data, not a constant
    expect(Math.max(...(r.data?.series ?? []))).toBeGreaterThan(5); // the fault is visible
    expect(r.provenance.pluginCalls[0]).toMatchObject({ source: 'cloudwatch', operation: 'getMetricData' });
    const shaped = shapeWidgetData('chart', r.data!.series);
    expect(validateWidgetData('chart', shaped).ok).toBe(true);
  });

  it('clamp-negative: negatives are clamped to 0 through the sandbox transform', async () => {
    const r = await run('clamp-negative', [-1, 2, -3, 4]);
    expect(r.outcome).toBe('ok');
    expect(r.data?.series).toEqual([0, 2, 0, 4]);
  });

  it('last-value: collapses the series to its most recent point (stat)', async () => {
    const r = await run('last-value', [10, 20, 33], 'stat');
    expect(r.outcome).toBe('ok');
    expect(r.data?.series).toEqual([33]);
    expect(shapeWidgetData('stat', r.data!.series)).toMatchObject({ value: 33 });
  });

  it('rate: produces the first differences (length n-1)', async () => {
    const r = await run('rate', FAULT_WINDOW_5XX);
    expect(r.outcome).toBe('ok');
    const out = r.data?.series ?? [];
    expect(out).toHaveLength(FAULT_WINDOW_5XX.length - 1);
    expect(out[2]).toBeCloseTo(1.1, 6); // 1.4 - 0.3
    expect(out[4]).toBeCloseTo(2.3, 6); // 6.1 - 3.8
  });

  it('security: the pipeline still REJECTS adversarial modules (surface not widened)', async () => {
    const keys = new EphemeralKeyProvider();
    const registry = new ModuleRegistry(keys);
    await expect(buildModule({ code: evilImportModule('evil'), scope: scope() }, keys, registry)).rejects.toBeDefined();
    await expect(buildModule({ code: missingExportModule('nofn'), scope: scope() }, keys, registry)).rejects.toBeDefined();
    await expect(buildModule({ code: overMemoryModule('big'), scope: scope() }, keys, registry)).rejects.toBeDefined();
  });

  it('INV-2: a widget signed for cloudfront CANNOT read billing (wall denies at render)', async () => {
    const keys = new EphemeralKeyProvider();
    const registry = new ModuleRegistry(keys);
    const host = new PanelHost({ registry, proxy: new ScenarioProxy(FAULT_WINDOW_5XX), audit: { record() {} }, tenants: [TENANT] });
    const gen = new TemplateCodeGenerator({ transform: 'passthrough' });
    const code = await gen.generate({ type: 'chart', title: 'w', question: '' });
    // module is signed ONLY for cloudfront/5xxErrorRate...
    const manifest = await buildModule({ code, scope: scope() }, keys, registry);
    // ...but the render is asked to point the descriptor at billing (resourceId 3).
    const r = await host.render({ ctx: SESSION, moduleId: manifest.moduleId, config: { sourceId: 0, operationId: 0, resourceId: 3, tenantId: 0 } });
    expect(r.outcome).toBe('error');
    expect(r.error?.kind).toBe('scope-denied'); // out-of-scope read fails closed — no data
    expect(r.data).toBeUndefined();
  });
});
