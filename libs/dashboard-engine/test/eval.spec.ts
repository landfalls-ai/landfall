// eval.spec.ts — the CloudFront-5xx dashboard EVAL (feature 003, T052 / SC-009).
//
// Proves the engine builds a dashboard end-to-end from the canonical
// CloudFront-5xx scenario data (PRODUCT_PLAN §13) with a DETERMINISTIC STUB
// generator — no LLM in the loop — exercising build → sign → publish → run
// (credential wall) → transform → contract-validate. A deliberate regression
// (fault data absent) fails the eval with a clear reason.
//
// The raw payload mirrors feature-002's simulated fault window (baseline 5xx
// ~0.2% rising to ~6% during the fault, then recovering). We assert the produced
// chart reflects that shape.

import {
  buildModule,
  EphemeralKeyProvider,
  honestModule,
  ModuleRegistry,
  PanelHost,
  runSelfDebug,
  shapeWidgetData,
  validateWidgetData,
  type CallerContext,
  type CodeGenerator,
  type DataProxy,
  type GeneratedCode,
  type Invocation,
  type RawData,
  type Scope,
} from '../src';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SESSION: CallerContext = { tenantId: TENANT, actorId: 'diagnosis-agent' };
const CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };

// Canonical CloudFront 5xx fault window: baseline ~0.2%, spike to ~6%, recovery.
const FAULT_WINDOW_5XX = [0.2, 0.2, 0.3, 1.4, 3.8, 6.1, 5.9, 4.2, 1.1, 0.3];

function scope(): Scope {
  return { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] };
}

/** A stub generator: emits an honest widget module (no LLM). */
const stub: CodeGenerator = {
  generate: (): Promise<GeneratedCode> => Promise.resolve(honestModule('cloudfront-5xx')),
};

/** Fake proxy returning the simulated CloudFront-5xx fault-window series (raw). */
class ScenarioProxy implements DataProxy {
  constructor(private readonly series: number[]) {}
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    return { source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: '2026-07-22T14:32:00.000Z', raw: { series: this.series } };
  }
}

async function buildDashboard(series: number[]) {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const host = new PanelHost({ registry, proxy: new ScenarioProxy(series), audit: { record() {} }, tenants: [TENANT] });

  const session = await runSelfDebug(
    { type: 'chart', title: 'CloudFront 5xx', question: '5xx error rate over the fault window' },
    {
      generator: stub,
      build: (code) => buildModule({ code, scope: scope() }, keys, registry),
      render: async (moduleId) => {
        const r = await host.render({ ctx: SESSION, moduleId, config: CONFIG });
        if (r.outcome !== 'ok' || !r.data) return r;
        const data = shapeWidgetData('chart', r.data.series);
        const check = validateWidgetData('chart', data);
        if (!check.ok) return { ...r, outcome: 'error', error: { kind: 'contract-invalid', message: check.errors[0] } };
        return r;
      },
      maxAttempts: 3,
      totalBudgetMs: 15_000,
    },
  );
  return session;
}

describe('EVAL — CloudFront 5xx dashboard (SC-009, no LLM)', () => {
  it('builds a chart widget from the scenario fault window with provenance', async () => {
    const session = await buildDashboard(FAULT_WINDOW_5XX);

    expect(session.finalOutcome).toBe('produced');
    // the produced series reflects the fault window (clamped, non-negative)
    expect(session.result?.data?.series).toEqual(FAULT_WINDOW_5XX);
    // the fault is visible: a spike well above baseline
    const peak = Math.max(...(session.result?.data?.series ?? []));
    expect(peak).toBeGreaterThan(5);
    // provenance: the data came through the credential-proxied plugin
    expect(session.result?.provenance.pluginCalls[0]).toMatchObject({ source: 'cloudwatch', operation: 'getMetricData' });
    // contract-valid as a chart
    const shaped = shapeWidgetData('chart', session.result!.data!.series);
    expect(validateWidgetData('chart', shaped).ok).toBe(true);
  });

  it('regression: an empty fault window shows NO fault — the eval would fail loudly', async () => {
    const session = await buildDashboard([]);
    // the engine still produces a (valid, empty) chart, but the fault-presence
    // assertion collapses — this is how a scenario regression surfaces clearly
    // instead of a false green.
    expect(session.finalOutcome).toBe('produced');
    const peak = Math.max(0, ...(session.result?.data?.series ?? []));
    expect(peak).toBeLessThanOrEqual(5); // no fault visible → the positive eval above would fail
  });
});
