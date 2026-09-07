// in-memory-executor.ts — `InMemoryWidgetExecutor` (pluggable-core T058,
// contracts/plugin-contract.md §5).
//
// The mandatory in-memory implementation. It is NOT a fake: it owns a real
// `ModuleRegistry`, real ephemeral signing keys and a real `PanelHost` over
// `InProcessIsolation`, so it produces the same `ExecutionResult` the in-process
// and sandbox-worker executors do (that is what makes it usable in parity tests
// and the conformance suite). What makes it "memory": nothing outlives the
// instance, the data proxy is whatever the test hands it (a static fixture by
// default), and it refuses to construct in production.

import { assertNotProduction } from '@landfall/config';
import { InProcessIsolation } from '../host/isolation';
import type { RenderAuditSink, CallerContext, DataProxy, Invocation, RawData } from '../ports/ports';
import { ModuleRegistry } from '../registry/registry';
import { EphemeralKeyProvider } from '../signing/signing';
import type { WidgetExecutorName } from '../ports/executor';
import { InProcessWidgetExecutor } from './in-process-executor';

/** A proxy that answers every read with the same fixed payload. */
export class FixtureDataProxy implements DataProxy {
  constructor(private readonly raw: unknown = { series: [] }) {}
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    return {
      source: invocation.source,
      operation: invocation.operation,
      params: invocation.params,
      fetchedAt: '1970-01-01T00:00:00.000Z',
      raw: this.raw,
    };
  }
}

export interface InMemoryWidgetExecutorOptions {
  proxy?: DataProxy;
  audit?: RenderAuditSink;
  nodeEnv?: string;
}

export class InMemoryWidgetExecutor extends InProcessWidgetExecutor {
  override readonly name: WidgetExecutorName = 'memory';

  constructor(opts: InMemoryWidgetExecutorOptions = {}) {
    assertNotProduction('InMemoryWidgetExecutor', opts.nodeEnv ?? process.env.NODE_ENV);
    const keys = new EphemeralKeyProvider();
    super({
      registry: new ModuleRegistry(keys),
      keys,
      proxy: opts.proxy ?? new FixtureDataProxy(),
      audit: opts.audit,
      isolation: new InProcessIsolation(),
    });
  }

  /** The executor's own registry, for tests that want to inspect what was adopted. */
  get registry(): ModuleRegistry {
    return this.deps.registry;
  }
}
