// in-process-executor.ts — `InProcessWidgetExecutor` (pluggable-core T058, R13).
//
// Today's behaviour behind the port: a thin adapter from `WidgetExecutor` to the
// engine's `PanelHost`, constructed with exactly what core-api's
// `DashboardsEngine.renderWidgetWith` builds a host from today (its registry, its
// `SignalsDataProxy`, a no-op audit sink) plus the signing keys it already holds
// (so a publication can be adopted into the same registry). The trusted tenant
// vocabulary is `[request.ctx.tenantId]` per render, the same `tenants: [tenantId]`
// core-api passes, so a module's descriptor tenant index 0 is the session tenant
// and anything else fails the credential wall exactly as before.

import { adoptModule, BuildError, type ModulePublication } from '../build-pipeline/build-pipeline';
import { DEFAULT_LIMITS, type ExecutionResult } from '../execution/types';
import { PanelHost, type PanelHostDeps, type RenderRequest } from '../host/host';
import type { IsolationRunner } from '../host/isolation';
import type { RenderAuditSink, DataProxy } from '../ports/ports';
import type { ModuleRegistry } from '../registry/registry';
import type { KeyProvider } from '../signing/signing';
import {
  WidgetExecutorNotFoundError,
  WidgetExecutorRejectedError,
  type WidgetExecutor,
  type WidgetExecutorCapabilities,
  type WidgetExecutorName,
} from '../ports/executor';

export interface InProcessWidgetExecutorDeps {
  registry: ModuleRegistry;
  keys: KeyProvider;
  proxy: DataProxy;
  audit?: RenderAuditSink;
  /** Defaults to the host's own `InProcessIsolation` (worker threads). */
  isolation?: IsolationRunner;
  /** 20260906-204144-data-source-sdk (research R2/R3): the source's own shape adapter,
   * passed straight through to `PanelHost`. Optional; absent means every render falls
   * back to the raw-shape planner, exactly as before this feature. */
  shape?: PanelHostDeps['shape'];
}

const NO_AUDIT: RenderAuditSink = { record() {} };

export class InProcessWidgetExecutor implements WidgetExecutor {
  readonly name: WidgetExecutorName = 'inprocess';

  constructor(protected readonly deps: InProcessWidgetExecutorDeps) {}

  capabilities(): WidgetExecutorCapabilities {
    return { isolation: 'in-process', wallMs: DEFAULT_LIMITS.wallMs };
  }

  async publish(publication: ModulePublication): Promise<{ moduleId: string }> {
    try {
      const manifest = await adoptModule(publication, this.deps.keys, this.deps.registry);
      return { moduleId: manifest.moduleId };
    } catch (e) {
      if (e instanceof BuildError) throw new WidgetExecutorRejectedError(e.message, e);
      throw e;
    }
  }

  // The port's optional `options` (a per-render capability token) is for the
  // worker transport; an in-process executor shares the caller's credentials
  // and ignores it, so the parameter is omitted here.
  async render(request: RenderRequest): Promise<ExecutionResult> {
    // A module this executor was never given is a caller error, not a sandbox
    // outcome: the port's typed NotFound rather than the host's `scope-denied`.
    if (!this.deps.registry.getArtifact(request.moduleId)) {
      throw new WidgetExecutorNotFoundError(request.moduleId);
    }
    const host = new PanelHost({
      registry: this.deps.registry,
      proxy: this.deps.proxy,
      audit: this.deps.audit ?? NO_AUDIT,
      tenants: request.ctx ? [request.ctx.tenantId] : [],
      ...(this.deps.isolation ? { isolation: this.deps.isolation } : {}),
      ...(this.deps.shape ? { shape: this.deps.shape } : {}),
    });
    return host.render(request);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async health(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}
