// dashboards.engine.ts — wraps @landfall/dashboard-engine for core-api (feature 003).
//
// Builds + signs + publishes agent-generated widget modules and executes them
// for live data, with the credential wall backed by feature-002's PluginRegistry
// (SignalsDataProxy). Registry is in-memory (per process); production persists.
//
// Pluggable-core (T060, research.md R13): WHERE a module executes is the
// `WIDGET_EXECUTOR` port, injected by token. codegen + `buildModule` (compile,
// validate, sign) stay here — the agent is here — and the finished publication
// is handed to the executor; a render goes through `executor.render`, never a
// `new PanelHost(` in this file. `inprocess` (the default) is built over this
// engine's own registry/keys/proxy (`WidgetModuleStore`), so its output is
// exactly what the host produced before the port existed; `sandbox-worker`
// ships the compiled module over HTTP and gets a per-render capability token
// (feature 046) minted here from the VIEWER's session.
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  inferConnection,
  type IncidentConnectionContext,
  type StoredIntegration,
} from '@landfall/integrations';
import { resolveGeoPlaces } from '@landfall/widget-catalog';
import { SOURCE_TO_INTEGRATION } from '../signals/tenant-credential-resolver';
import { WidgetTokenService } from '../widget-data/widget-token.service';
import type { BuildInputs } from './widget-build.service';
import { WidgetModuleStore } from './widget-module-store';
import {
  buildModule,
  honestModule,
  runSelfDebug,
  shapeSeriesSet,
  shapeWidgetData,
  TemplateCodeGenerator,
  validateWidgetData,
  WIDGET_EXECUTOR,
  WidgetExecutorNotFoundError,
  WidgetExecutorRejectedError,
  WidgetExecutorUnavailableError,
  WIDGET_TYPES,
  type CodeGenerator,
  type ExecutionResult,
  type GeneratedCode,
  type ModuleManifest,
  type Provenance,
  type RenderRequest,
  type Scope,
  type WidgetExecutor,
  type WidgetIntent,
  type WidgetTransform,
  type WidgetType,
} from '@landfall/dashboard-engine';

/** The four descriptor slots the credential wall re-checks against the signed scope. */
export interface DescriptorConfig {
  sourceId: number;
  operationId: number;
  resourceId: number;
  tenantId: number;
}

const DEFAULT_DESCRIPTOR: DescriptorConfig = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };

export interface BuiltWidget {
  ok: boolean;
  moduleId?: string;
  hash?: string;
  type: WidgetType;
  error?: string;
}

export interface RenderedWidget {
  data?: Record<string, unknown>;
  error?: { kind: string; message: string };
  provenance: Provenance;
  /** Feature 20260904-130050: the bounded window the data was read for. */
  window?: { from: string; to: string };
  /**
   * FR-042b: WHICH connection this chart is reading from, so a responder can see
   * that it is showing `staging` without opening a descriptor. That visibility is
   * what makes a bad inference correctable rather than misleading, and it is why
   * per-widget inference was admissible at all.
   *
   * Read from the DURABLE descriptor, never re-inferred at render (FR-042a) — a
   * widget must not be able to change which account it reads after a human has
   * looked at it.
   *
   * `unresolved` is a first-class state, not an error: FR-042c requires the agent
   * to build a widget unresolved rather than guess between two accounts.
   */
  connection?: { connectionId?: string; resolved: boolean; evidence?: string };
}

/**
 * A metric-shaped result (numeric series, no planner-shaped payload) with no
 * points at all. Exported for its own spec; log/event shapes are never "empty
 * metrics" (the planner shapes them, and an empty log list is honest as is).
 */
export function isEmptyMetricResult(
  type: WidgetType,
  data: { series: number[]; shape?: string; shaped?: Record<string, unknown>; seriesSet?: Array<{ points: unknown[] }> },
): boolean {
  // 20260921-140000: `events` and `graph` are named here too. The `shape` check on the
  // next line would usually save them, but this list is the explicit one and leaving a
  // non-metric type out of it means "the source returned nothing for this window" can be
  // reported for a read that succeeded and simply had no events.
  if (type === 'logView' || type === 'timeline' || type === 'codeFinding' || type === 'events' || type === 'graph') return false;
  if (data.shape && data.shape !== 'metric-series' && data.shape !== 'scalar') return false;
  const setEmpty = !data.seriesSet || data.seriesSet.every((s) => s.points.length === 0);
  return setEmpty && data.series.length === 0;
}

/** Stable JSON of a signed scope (sorted keys) for equality checks. */
export function canonicalScope(scope: Scope): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sort(scope));
}

function asType(type: string): WidgetType {
  return (WIDGET_TYPES as readonly string[]).includes(type) ? (type as WidgetType) : 'chart';
}

/**
 * Exactly what `PanelHost.render` returns for a module its registry does not
 * hold (`host.ts`: `fail({ kind: 'scope-denied', message: 'unknown module …' })`
 * over the base provenance). The port raises `WidgetExecutorNotFoundError` for
 * that case; callers of this engine keep seeing the host's shape.
 */
function unknownModuleResult(moduleId: string, started: number): ExecutionResult {
  return {
    outcome: 'error',
    error: { kind: 'scope-denied', message: `unknown module ${moduleId}` },
    provenance: { moduleId, hash: '', pluginCalls: [] },
    resourceUsage: { wallMs: Date.now() - started },
  };
}

/** A `worker` executor that cannot be reached: an honest execute-stage failure,
 * never a fabricated series and never a silent fall back to in-process. */
function unavailableResult(moduleId: string, e: WidgetExecutorUnavailableError, started: number): ExecutionResult {
  return {
    outcome: 'error',
    error: { kind: 'runtime-throw', message: `widget executor unavailable: ${e.message}` },
    provenance: { moduleId, hash: '', pluginCalls: [] },
    resourceUsage: { wallMs: Date.now() - started },
  };
}

/**
 * FR-042a: pin the inferred connection into the durable scope, ONCE, at build
 * time — or leave it unset and let the widget render as needing a choice.
 *
 * Exported so the FR-042c fail-closed behaviour is directly testable without
 * standing up the whole build pipeline.
 */
export function withInferredConnection(
  scope: Scope,
  context: IncidentConnectionContext | undefined,
  connections: StoredIntegration[] | undefined,
): Scope {
  // An explicitly pinned scope wins: a human (or an earlier build) already
  // decided, and FR-042a forbids re-evaluating that.
  if (scope.connectionId) return scope;
  if (!context || !connections?.length) return scope;

  const inferred = inferConnection(context, connections);
  if (inferred.status !== 'resolved') return scope; // unresolved — never a guess
  return { ...scope, connectionId: inferred.connectionId, connectionEvidence: inferred.evidence };
}

@Injectable()
export class DashboardsEngine {
  private get keys() {
    return this.store.keys;
  }
  private get registry() {
    return this.store.registry;
  }

  constructor(
    private readonly store: WidgetModuleStore,
    @Inject(WIDGET_EXECUTOR) private readonly executor: WidgetExecutor,
    // Feature 046's capability-token mint. Only a `worker`-isolated executor
    // needs one (its data path is the widget-data endpoint); the in-process
    // executors read through this process's own proxy and ignore it.
    @Optional() private readonly tokens?: WidgetTokenService,
  ) {}

  /**
   * Hand a compiled, signed module to the executor. For `inprocess` this is a
   * no-op over the registry `buildModule` already wrote to; for `sandbox-worker`
   * it is the HTTP publish. A refusal or an unreachable executor is a build
   * failure, reported the way a build failure always was (`BuiltWidget.error`).
   */
  private async publishToExecutor(manifest: ModuleManifest): Promise<string | undefined> {
    const artifact = this.registry.getArtifact(manifest.moduleId);
    if (!artifact) return `no artifact for ${manifest.moduleId}`;
    try {
      await this.executor.publish({ manifest, artifact });
      return undefined;
    } catch (e) {
      if (e instanceof WidgetExecutorRejectedError) return `executor rejected module: ${e.message}`;
      if (e instanceof WidgetExecutorUnavailableError) return `widget executor unavailable: ${e.message}`;
      throw e;
    }
  }

  /**
   * The mint for ONE viewer opening ONE widget (feature 046, FR-038). Claims come
   * from the SIGNED scope and the verified session, never from the module; the
   * allow-list is every `source:operation` pair the scope was signed for, and
   * the integration is the one serving the descriptor's source.
   */
  private capabilityTokenFor(manifest: ModuleManifest, tenantId: string, actorId: string, sourceIndex: number, incidentId?: string): string | undefined {
    if (!this.tokens || this.executor.capabilities().isolation !== 'worker') return undefined;
    const { scope } = manifest;
    const source = scope.sources[sourceIndex] ?? scope.sources[0];
    const integrationId = source ? SOURCE_TO_INTEGRATION[source] : undefined;
    if (!integrationId) return undefined;
    return this.tokens.mint({
      tenantId,
      integrationId,
      ...(scope.connectionId ? { connectionId: scope.connectionId } : {}),
      moduleId: manifest.moduleId,
      viewerActorId: actorId,
      resources: scope.sources.flatMap((s) => scope.operations.map((o) => `${s}:${o}`)),
      ...(incidentId ? { incidentId } : {}),
    });
  }

  /**
   * `executor.render`, with the port's typed errors folded back into the
   * `ExecutionResult` shape `PanelHost.render` produced for the same situations:
   * an unknown module was (and is) a `scope-denied` error, not a throw. A
   * NotFound from a `worker` executor that this process DID build (a worker
   * restart) is republished from the local registry and retried once.
   */
  private async execute(request: RenderRequest, capabilityToken: string | undefined): Promise<ExecutionResult> {
    const started = Date.now();
    const options = capabilityToken ? { capabilityToken } : undefined;
    try {
      return await this.executor.render(request, options);
    } catch (e) {
      if (e instanceof WidgetExecutorNotFoundError) {
        const manifest = this.registry.getManifest(request.moduleId);
        const artifact = this.registry.getArtifact(request.moduleId);
        if (manifest && artifact && this.executor.capabilities().isolation === 'worker') {
          try {
            await this.executor.publish({ manifest, artifact });
            return await this.executor.render(request, options);
          } catch (again) {
            if (again instanceof WidgetExecutorNotFoundError || again instanceof WidgetExecutorRejectedError) {
              return unknownModuleResult(request.moduleId, started);
            }
            if (again instanceof WidgetExecutorUnavailableError) return unavailableResult(request.moduleId, again, started);
            throw again;
          }
        }
        return unknownModuleResult(request.moduleId, started);
      }
      if (e instanceof WidgetExecutorUnavailableError) return unavailableResult(request.moduleId, e, started);
      throw e;
    }
  }

  /**
   * Build + sign + publish a widget module for a tenant, with self-debug on build
   * errors (US2). Build does NOT require live data — the artifact stores code, not
   * data (live data resolves at view time). Returns the signed module reference.
   */
  async buildWidget(tenantId: string, type: string, widgetName: string): Promise<BuiltWidget> {
    const wtype = asType(type);
    const scope: Scope = {
      tenantId,
      sources: ['cloudwatch'],
      operations: ['getMetricData'],
      resources: ['cloudfront/5xxErrorRate'],
    };
    // A generator that emits an honest module under a unique name (until the
    // Diagnosis Agent is wired). Self-debug retries only build failures here.
    const generator: CodeGenerator = {
      generate: (): Promise<GeneratedCode> => Promise.resolve(honestModule(widgetName)),
    };
    const session = await runSelfDebug(
      { type: wtype, title: widgetName, question: '' },
      {
        generator,
        build: (code) => buildModule({ code, scope }, this.keys, this.registry),
        // build-only validation at this stage; live execution is at view time.
        render: (moduleId) =>
          Promise.resolve({ outcome: 'ok', data: { series: [] }, provenance: { moduleId, hash: '', pluginCalls: [] }, resourceUsage: { wallMs: 0 } }),
        maxAttempts: 2,
        totalBudgetMs: 10_000,
      },
    );
    if (session.finalOutcome !== 'produced' || !session.manifest) {
      return { ok: false, type: wtype, error: session.lastError };
    }
    const published = await this.publishToExecutor(session.manifest);
    if (published) return { ok: false, type: wtype, error: published };
    return { ok: true, moduleId: session.manifest.moduleId, hash: session.manifest.hash, type: wtype };
  }

  /**
   * Build + sign a widget module from a Diagnosis Agent request (feature 005),
   * using the REAL deterministic template CodeGenerator (not the honest stub) and
   * the narrowed, agent-derived scope. Self-debug retries build failures.
   *
   * Feature 046 (FR-042): when the organization has more than one connection for
   * the source, the agent INFERS which one from incident context and the result
   * is written into the durable scope HERE — once, at build time. It is never
   * re-evaluated per render, so a widget cannot change which account it reads
   * after a human has looked at it (FR-042a).
   *
   * `incidentContext` absent, or inference refusing, leaves `scope.connectionId`
   * unset. That is the FR-042c outcome and it is deliberate: the widget is built
   * UNRESOLVED and renders as needing a choice, rather than reading an arbitrary
   * account. Guessing is never permitted; the fallback is to ask.
   */
  async buildAgentWidget(
    tenantId: string,
    params: {
      intent: WidgetIntent;
      scope: Scope;
      transform: WidgetTransform;
      incidentContext?: IncidentConnectionContext;
      connections?: StoredIntegration[];
    },
  ): Promise<BuiltWidget> {
    const wtype = asType(params.intent.type);
    const scope = withInferredConnection(params.scope, params.incidentContext, params.connections);
    const generator: CodeGenerator = new TemplateCodeGenerator({ transform: params.transform });
    const session = await runSelfDebug(params.intent, {
      generator,
      build: (code) => buildModule({ code, scope }, this.keys, this.registry),
      render: (moduleId) =>
        Promise.resolve({ outcome: 'ok', data: { series: [] }, provenance: { moduleId, hash: '', pluginCalls: [] }, resourceUsage: { wallMs: 0 } }),
      maxAttempts: 2,
      totalBudgetMs: 10_000,
    });
    if (session.finalOutcome !== 'produced' || !session.manifest) {
      return { ok: false, type: wtype, error: session.lastError };
    }
    // The executor receives the COMPILED module: codegen never leaves core-api.
    const published = await this.publishToExecutor(session.manifest);
    if (published) return { ok: false, type: wtype, error: published };
    return { ok: true, moduleId: session.manifest.moduleId, hash: session.manifest.hash, type: wtype };
  }

  /** Execute a published widget module for live data (view time), shape + validate it. */
  renderWidget(tenantId: string, actorId: string, moduleId: string, type: WidgetType): Promise<RenderedWidget> {
    return this.renderWidgetWith(tenantId, actorId, moduleId, type, DEFAULT_DESCRIPTOR);
  }

  /** Is this module present in THIS process's registry? */
  hasModule(moduleId: string): boolean {
    try {
      return Boolean(this.registry.getManifest(moduleId));
    } catch {
      return false;
    }
  }

  /**
   * Feature 20260904-130050: the dashboard-version (feature 003) widget path's
   * rebuild-on-miss. Those modules are the honest template under a deterministic
   * name (`${incidentId}-${index}-${type}`) with a fixed scope, so a rebuild lands
   * under the same id; the artifact hash the version recorded is asserted.
   */
  async ensureVersionedModule(moduleId: string, tenantId: string, type: string, widgetName: string, expectedHash: string | undefined): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.hasModule(moduleId)) return { ok: true };
    if (!expectedHash) return { ok: false, error: 'module is not loaded and the dashboard version recorded no artifact hash to verify a rebuild against' };
    const rebuilt = await this.buildWidget(tenantId, type, widgetName);
    if (!rebuilt.ok || !rebuilt.moduleId) return { ok: false, error: rebuilt.error ?? 'rebuild failed' };
    if (rebuilt.moduleId !== moduleId) return { ok: false, error: `rebuilt module id ${rebuilt.moduleId} does not match ${moduleId}` };
    if (rebuilt.hash !== expectedHash) return { ok: false, error: 'rebuilt artifact hash does not match the hash recorded at build time' };
    return { ok: true };
  }

  /**
   * Feature 20260904-130050 (rebuild-on-miss, research.md R8 + review finding 4):
   * the registry is per process, so a widget built before a restart has no module
   * here. Rebuild it from the durable build inputs the timeline recorded; the
   * template generator is deterministic and `moduleId` derives from the widget's
   * name + tenant, so the rebuilt module lands under the SAME id. The rebuilt
   * artifact hash MUST equal the hash the timeline signed for at build time —
   * anything else means the inputs were tampered with or the generator changed,
   * and the widget fails closed rather than rendering different code under an
   * old identity.
   */
  async ensureModule(moduleId: string, build: BuildInputs | undefined, expectedHash: string | undefined): Promise<{ ok: true } | { ok: false; error: string }> {
    // A loaded module must be THIS widget's: the live scope has to agree with the
    // scope the timeline recorded for it (same-id builds from another room would
    // otherwise render under this widget's identity — senior review of PR #2180).
    if (this.hasModule(moduleId)) {
      if (!build) return { ok: true };
      const live = this.registry.getManifest(moduleId)?.scope;
      if (live && canonicalScope(live) === canonicalScope(build.scope)) return { ok: true };
      // Disagreement: rebuild from THIS widget's recorded inputs (deterministic, same id).
    }
    if (!build) return { ok: false, error: 'module is not loaded and the widget has no recorded build inputs' };
    if (!expectedHash) return { ok: false, error: 'module is not loaded and the widget has no recorded artifact hash to verify a rebuild against' };
    const rebuilt = await this.buildAgentWidget(build.scope.tenantId, { intent: build.intent, scope: build.scope, transform: build.transform });
    if (!rebuilt.ok || !rebuilt.moduleId) return { ok: false, error: rebuilt.error ?? 'rebuild failed' };
    if (rebuilt.moduleId !== moduleId) return { ok: false, error: `rebuilt module id ${rebuilt.moduleId} does not match ${moduleId}` };
    if (rebuilt.hash !== expectedHash) {
      return { ok: false, error: 'rebuilt artifact hash does not match the hash recorded at build time' };
    }
    return { ok: true };
  }

  /**
   * Execute a widget module with an explicit descriptor (feature 005): the
   * catalog indices come from the trusted, server-side mapping of the agent's
   * request — never from the client. The credential wall still re-checks every
   * mapped id against the signed manifest scope and the verified session tenant.
   */
  async renderWidgetWith(
    tenantId: string,
    actorId: string,
    moduleId: string,
    type: WidgetType,
    config: DescriptorConfig,
    window?: { fromMs: number; toMs: number },
    incidentId?: string,
  ): Promise<RenderedWidget> {
    // FR-042a/FR-042b: read the connection from the SIGNED, DURABLE descriptor.
    // Never re-inferred here — inference happens once, at build time.
    const manifest = this.registry.getManifest(moduleId);
    const scope = manifest?.scope;
    const connection = {
      ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}),
      resolved: Boolean(scope?.connectionId),
      ...(scope?.connectionEvidence ? { evidence: scope.connectionEvidence } : {}),
    };

    // The executor builds its host with `tenants: [ctx.tenantId]`, the same
    // trusted vocabulary this method passed `new PanelHost` before the port.
    const result = await this.execute(
      {
        ctx: { tenantId, actorId, ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}), ...(incidentId ? { incidentId } : {}) },
        moduleId,
        ...(incidentId ? { incidentId } : {}),
        config,
        widgetType: type,
        ...(window ? { window } : {}),
      },
      manifest ? this.capabilityTokenFor(manifest, tenantId, actorId, config.sourceId, incidentId) : undefined,
    );
    const windowOut = window ? { from: new Date(window.fromMs).toISOString(), to: new Date(window.toMs).toISOString() } : undefined;
    if (result.outcome !== 'ok' || !result.data) {
      return { error: result.error ?? { kind: 'unknown', message: 'no data' }, provenance: result.provenance, connection, ...(windowOut ? { window: windowOut } : {}) };
    }
    // 20260904-130050: a metric read that answered with NO datapoints is "no data in
    // this window", never a zero (a stat of 0 with an empty sparkline was observed
    // live on a chat-built ALB widget whose read named a target group that does
    // not exist). Same outcome as an unavailable source: partial-data → no-data.
    if (isEmptyMetricResult(type, result.data)) {
      return { error: { kind: 'partial-data', message: 'no datapoints in this window' }, provenance: result.provenance, connection, ...(windowOut ? { window: windowOut } : {}) };
    }
    // Feature 013: NON-numeric raw shapes (logs/events/lists) render from the
    // planner's raw-derived data; metric shapes use the transformed series.
    // 20260904-130050: timestamped series sets shape per type (chart keeps every
    // series; geo makes one point per series), and geo places resolve here so a
    // region name the provider used becomes coordinates before the closed
    // contract check.
    let data =
      result.data.shaped ??
      (result.data.seriesSet?.length ? shapeSeriesSet(type, result.data.seriesSet, { window: windowOut, groupBy: scope?.query?.groupBy }) : undefined) ??
      shapeWidgetData(type, result.data.series);
    if (type === 'geo' && Array.isArray((data as { points?: unknown }).points)) {
      data = resolveGeoPlaces(data as { points: Array<{ place: string; lat?: number; lon?: number; label?: string }> }) as Record<string, unknown>;
    }
    const check = validateWidgetData(type, data);
    if (!check.ok) {
      return { error: { kind: 'contract-invalid', message: check.errors[0] }, provenance: result.provenance, connection, ...(windowOut ? { window: windowOut } : {}) };
    }
    return { data, provenance: result.provenance, connection, ...(windowOut ? { window: windowOut } : {}) };
  }
}
