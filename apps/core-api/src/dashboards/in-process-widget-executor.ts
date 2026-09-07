// in-process-widget-executor.ts — WIDGET_EXECUTOR=inprocess for core-api
// (pluggable-core T060, research.md R13).
//
// A thin adapter over the engine's own `InProcessWidgetExecutor`, constructed
// from the SAME registry, key provider, data proxy and (no-op) audit sink that
// `DashboardsEngine.renderWidgetWith` used to hand a `new PanelHost(...)` on
// every render. Nothing about the render changes: the host is still built per
// call with `tenants: [tenantId]`, the same proxy answers the read, the same
// sink swallows the audit line.
//
// The one thing this adapter adds is an idempotent `publish`: core-api compiles
// and signs INTO this registry (`buildModule` already stored the artifact and
// manifest), so re-adopting the very same bytes would only re-run the
// build-time checks and re-sign an identical body. When the registry already
// holds this exact module, publish is a no-op; anything else (a different hash
// under the same id, a module built elsewhere) goes through `adoptModule` as
// the port requires.
import {
  InProcessWidgetExecutor,
  type PanelHostDeps,
  type RenderAuditSink,
  type DataProxy,
  type KeyProvider,
  type ModulePublication,
  type ModuleRegistry,
  type WidgetExecutor,
} from '@landfall/dashboard-engine';

/** What the in-process executor is built over: core-api's own engine state. */
export interface InProcessExecutorDeps {
  registry: ModuleRegistry;
  keys: KeyProvider;
  proxy: DataProxy;
  audit?: RenderAuditSink;
  /** 20260906-204144-data-source-sdk: the credential-free shape registry
   * (`shapeRawBySource`), wired in by `resolve-widget-executor.ts`'s caller. */
  shape?: PanelHostDeps['shape'];
}

/** Same as `DashboardsEngine` passed the host before the port existed. */
const NO_AUDIT: RenderAuditSink = { record() {} };

class CoreInProcessWidgetExecutor extends InProcessWidgetExecutor {
  override async publish(publication: ModulePublication): Promise<{ moduleId: string }> {
    const { moduleId, hash } = publication.manifest;
    const held = this.deps.registry.getManifest(moduleId);
    if (held && held.hash === hash && this.deps.registry.getArtifact(moduleId)) {
      return { moduleId };
    }
    return super.publish(publication);
  }
}

export function createInProcessWidgetExecutor(deps: InProcessExecutorDeps): WidgetExecutor {
  return new CoreInProcessWidgetExecutor({
    registry: deps.registry,
    keys: deps.keys,
    proxy: deps.proxy,
    audit: deps.audit ?? NO_AUDIT,
    ...(deps.shape ? { shape: deps.shape } : {}),
  });
}
