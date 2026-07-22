// self-debug.spec.ts — the self-debug loop suite (US2: T027-T029).
//
// Uses the REAL build pipeline + host with a fake proxy, driven by stub
// generators whose failure/success behavior is deterministic. Proves the loop
// repairs a fixable first failure, always terminates on a persistent failure,
// and is bounded by a total wall-clock budget.

import {
  buildModule,
  EphemeralKeyProvider,
  honestModule,
  missingExportModule,
  ModuleRegistry,
  PanelHost,
  runSelfDebug,
  type CallerContext,
  type CodeGenerator,
  type DataProxy,
  type GeneratedCode,
  type Invocation,
  type ModuleManifest,
  type RawData,
  type Scope,
  type SelfDebugSession,
  type WidgetIntent,
} from '../src';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SESSION: CallerContext = { tenantId: TENANT, actorId: 'user-a' };
const CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };
const INTENT: WidgetIntent = { type: 'chart', title: 'cpu', question: 'cpu over time' };

function scope(): Scope {
  return { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] };
}

class FakeProxy implements DataProxy {
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    return { source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: '2026-07-22T00:00:00.000Z', raw: { series: [1, 2, 3] } };
  }
}

function harness() {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const host = new PanelHost({ registry, proxy: new FakeProxy(), audit: { record() {} }, tenants: [TENANT] });
  const build = (code: GeneratedCode): Promise<ModuleManifest> => buildModule({ code, scope: scope() }, keys, registry);
  const render = (moduleId: string) => host.render({ ctx: SESSION, moduleId, config: CONFIG });
  return { build, render };
}

/** Errors on the first attempt (no priorError), succeeds once it has been given an error. */
class ErrorsOnceGenerator implements CodeGenerator {
  // eslint-disable-next-line @typescript-eslint/require-await
  async generate(_intent: WidgetIntent, priorError?: string): Promise<GeneratedCode> {
    return priorError ? honestModule('fixed') : missingExportModule('broken');
  }
}

/** Always emits a module that fails to build. */
class AlwaysErrorsGenerator implements CodeGenerator {
  // eslint-disable-next-line @typescript-eslint/require-await
  async generate(): Promise<GeneratedCode> {
    return missingExportModule('broken');
  }
}

describe('US2 — self-debug loop', () => {
  it('T027: errors once, then succeeds after one retry (within budget)', async () => {
    const { build, render } = harness();
    const session = await runSelfDebug(INTENT, {
      generator: new ErrorsOnceGenerator(),
      build,
      render,
      maxAttempts: 3,
      totalBudgetMs: 30_000,
    });

    expect(session.finalOutcome).toBe('produced');
    expect(session.result?.outcome).toBe('ok');
    expect(session.attempts).toHaveLength(2);
    expect(session.attempts[0]).toMatchObject({ attempt: 1, outcome: 'error' });
    expect(session.attempts[1]).toMatchObject({ attempt: 2, outcome: 'ok' });
    // the first error was fed back (a revision was requested)
    expect(session.attempts[0].error).toBeDefined();
  });

  it('T028: an always-failing widget stops at maxAttempts with a clean give-up (no hang)', async () => {
    const { build, render } = harness();
    let gaveUp: SelfDebugSession | undefined;
    const session = await runSelfDebug(INTENT, {
      generator: new AlwaysErrorsGenerator(),
      build,
      render,
      maxAttempts: 3,
      totalBudgetMs: 30_000,
      onGaveUp: (s) => (gaveUp = s),
    });

    expect(session.finalOutcome).toBe('gave-up');
    expect(session.result).toBeUndefined();
    expect(session.attempts).toHaveLength(3);
    expect(session.attempts.every((a) => a.outcome === 'error')).toBe(true);
    expect(session.lastError).toBeDefined();
    // the gave-up signal fired exactly once (core-api maps it to a timeline event)
    expect(gaveUp).toBe(session);
  });

  it('T029: the loop is bounded by the total wall-clock budget across attempts', async () => {
    const { build, render } = harness();
    // an injected clock that jumps 100ms per read; with a 150ms budget the loop
    // must stop after the first attempt regardless of a high maxAttempts.
    let t = 0;
    const session = await runSelfDebug(INTENT, {
      generator: new AlwaysErrorsGenerator(),
      build,
      render,
      maxAttempts: 1000,
      totalBudgetMs: 150,
      now: () => (t += 100),
    });

    expect(session.finalOutcome).toBe('gave-up');
    // far fewer than maxAttempts — the budget, not the attempt count, stopped it
    expect(session.attempts.length).toBeLessThan(5);
  });
});
