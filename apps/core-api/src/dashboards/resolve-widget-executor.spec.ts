// resolve-widget-executor.spec.ts — the WIDGET_EXECUTOR selector outcomes
// (pluggable-core T060/T061, plugin-contract §3): inprocess, sandbox-worker
// (with both companions, and failing closed without either), memory (and its
// production refusal), and an unknown value naming the variable and its
// accepted values.
import type { AppConfigService } from '@landfall/config';
import {
  EphemeralKeyProvider,
  InMemoryWidgetExecutor,
  ModuleRegistry,
  type CallerContext,
  type DataProxy,
  type Invocation,
  type RawData,
} from '@landfall/dashboard-engine';
import { resolveWidgetExecutor } from './resolve-widget-executor';
import { SandboxWorkerWidgetExecutor } from './sandbox-worker-widget-executor';

const config = (executor: string, over: { workerUrl?: string; workerToken?: string; nodeEnv?: string } = {}) =>
  ({
    widgetExecutor: { executor, workerUrl: over.workerUrl ?? '', workerToken: over.workerToken ?? '' },
    nodeEnv: over.nodeEnv ?? 'test',
  }) as unknown as Pick<AppConfigService, 'widgetExecutor' | 'nodeEnv'>;

const proxy: DataProxy = {
  fetch: (_ctx: CallerContext, inv: Invocation): Promise<RawData> =>
    Promise.resolve({ source: inv.source, operation: inv.operation, params: inv.params, fetchedAt: 'never', raw: { series: [] } }),
};

function deps() {
  const keys = new EphemeralKeyProvider();
  return { keys, registry: new ModuleRegistry(keys), proxy };
}

describe('resolveWidgetExecutor', () => {
  it('inprocess: the in-process executor over the caller\'s engine state', () => {
    const resolved = resolveWidgetExecutor(config('inprocess'), deps());
    expect(resolved.name).toBe('inprocess');
    expect(resolved.capabilities()).toEqual({ isolation: 'in-process', wallMs: 2000 });
  });

  it('sandbox-worker: the HTTP client, given both companions', () => {
    const resolved = resolveWidgetExecutor(config('sandbox-worker', { workerUrl: 'http://worker:3005', workerToken: 't' }), deps());
    expect(resolved).toBeInstanceOf(SandboxWorkerWidgetExecutor);
    expect(resolved.name).toBe('sandbox-worker');
    expect(resolved.capabilities()).toEqual({ isolation: 'worker', wallMs: 2000 });
  });

  it('sandbox-worker without SANDBOX_WORKER_URL fails closed naming both variables', () => {
    expect(() => resolveWidgetExecutor(config('sandbox-worker', { workerToken: 't' }), deps())).toThrow(
      /WIDGET_EXECUTOR=sandbox-worker requires SANDBOX_WORKER_URL/,
    );
  });

  it('sandbox-worker without SANDBOX_WORKER_TOKEN fails closed naming both variables', () => {
    expect(() => resolveWidgetExecutor(config('sandbox-worker', { workerUrl: 'http://worker:3005' }), deps())).toThrow(
      /WIDGET_EXECUTOR=sandbox-worker requires SANDBOX_WORKER_TOKEN/,
    );
  });

  it('memory: the engine\'s in-memory executor', () => {
    const resolved = resolveWidgetExecutor(config('memory'), deps());
    expect(resolved).toBeInstanceOf(InMemoryWidgetExecutor);
    expect(resolved.name).toBe('memory');
  });

  it('memory under NODE_ENV=production refuses to construct', () => {
    expect(() => resolveWidgetExecutor(config('memory', { nodeEnv: 'production' }), deps())).toThrow(
      /must never be used in production/,
    );
  });

  it('unknown value: throws naming WIDGET_EXECUTOR and the accepted values, never falls back', () => {
    expect(() => resolveWidgetExecutor(config('microvm'), deps())).toThrow(
      /WIDGET_EXECUTOR="microvm".*inprocess, sandbox-worker, memory/,
    );
  });
});
