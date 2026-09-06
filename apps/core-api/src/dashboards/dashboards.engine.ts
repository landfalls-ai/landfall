// dashboards.engine.ts — wraps @landfall/dashboard-engine for core-api (feature 003).
//
// Builds + signs + publishes agent-generated widget modules and executes them
// for live data, with the credential wall backed by feature-002's PluginRegistry
// (SignalsDataProxy). Uses in-process isolation here; production delegates
// execution to the isolated sandbox-worker (microVM, T026) behind the same
// IsolationRunner seam. Registry is in-memory (per process); production persists.
import { Injectable, Optional } from '@nestjs/common';
import { PluginRegistry } from '@landfall/signals';
import {
  inferConnection,
  type IncidentConnectionContext,
  type StoredIntegration,
} from '@landfall/integrations';
import { resolveGeoPlaces } from '@landfall/widget-catalog';
import { SignalsService } from '../signals/signals.service';
import { shapeAdaptersFor, shapeRaw, type ShapeAdapters } from '../signals/shape-adapters';
import { buildLiveResourceResolver } from './live-resource-catalog';
import type { BuildInputs } from './widget-build.service';
import {
  buildModule,
  EphemeralKeyProvider,
  honestModule,
  ModuleRegistry,
  PanelHost,
  runSelfDebug,
  shapeWidgetData,
  SignalsDataProxy,
  TemplateCodeGenerator,
  validateWidgetData,
  WIDGET_TYPES,
  type CodeGenerator,
  type GeneratedCode,
  type KeyProvider,
  type Provenance,
  type Scope,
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
  if (type === 'logView' || type === 'timeline' || type === 'codeFinding') return false;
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
  private readonly keys: KeyProvider = new EphemeralKeyProvider(); // TODO(D4): Vault
  private readonly registry = new ModuleRegistry(this.keys);
  private readonly proxy: SignalsDataProxy;

  /**
   * 20260906-204144-data-source-sdk (T045): `signals` resolves the organization's plugin
   * for the source a render read from, so the host can ask that source's own
   * `toSeries`/`toEntries` before its structural fallback. Optional so a harness that
   * builds the engine without the signals module still renders through the raw path.
   */
  constructor(
    pluginRegistry: PluginRegistry,
    @Optional() private readonly signals?: SignalsService,
  ) {
    // Feature 022: give the proxy the live resource catalog so an agent-built
    // widget's abstract resource key resolves to real CloudWatch data (LocalStack).
    this.proxy = new SignalsDataProxy(pluginRegistry, buildLiveResourceResolver());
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
  ): Promise<RenderedWidget> {
    // FR-042a/FR-042b: read the connection from the SIGNED, DURABLE descriptor.
    // Never re-inferred here — inference happens once, at build time.
    const scope = this.registry.getManifest(moduleId)?.scope;
    const connection = {
      ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}),
      resolved: Boolean(scope?.connectionId),
      ...(scope?.connectionEvidence ? { evidence: scope.connectionEvidence } : {}),
    };
    const ctx = { tenantId, actorId, ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}) };

    // 20260906-204144-data-source-sdk (T045): the shape adapters of every source this
    // module is signed for, resolved up front (the host's `shape` dep is synchronous);
    // the dep picks the one matching the source that actually answered.
    const adapters = new Map<string, ShapeAdapters>();
    if (this.signals && scope) {
      for (const source of scope.sources) adapters.set(source, await shapeAdaptersFor(this.signals, ctx, source));
    }
    const host = new PanelHost({
      registry: this.registry,
      proxy: this.proxy,
      audit: { record() {} },
      tenants: [tenantId],
      shape: (raw) => shapeRaw(adapters.get(raw.source), raw.raw),
    });

    const result = await host.render({
      ctx,
      moduleId,
      config,
      widgetType: type,
      ...(window ? { window } : {}),
    });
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
    // contract check. 20260906-204144-data-source-sdk (T045): the host already
    // shaped the series set with this render's window and groupBy, through the
    // same `shape` dep; there is ONE shaping decision, so no second fork here.
    let data = result.data.shaped ?? shapeWidgetData(type, result.data.series);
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
