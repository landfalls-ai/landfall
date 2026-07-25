// dashboards.engine.ts — wraps @landfall/dashboard-engine for core-api (feature 003).
//
// Builds + signs + publishes agent-generated widget modules and executes them
// for live data, with the credential wall backed by feature-002's PluginRegistry
// (SignalsDataProxy). Uses in-process isolation here; production delegates
// execution to the isolated sandbox-worker (microVM, T026) behind the same
// IsolationRunner seam. Registry is in-memory (per process); production persists.
import { Injectable } from '@nestjs/common';
import { PluginRegistry } from '@landfall/signals';
import { buildLiveResourceResolver } from './live-resource-catalog';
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
}

function asType(type: string): WidgetType {
  return (WIDGET_TYPES as readonly string[]).includes(type) ? (type as WidgetType) : 'chart';
}

@Injectable()
export class DashboardsEngine {
  private readonly keys: KeyProvider = new EphemeralKeyProvider(); // TODO(D4): Vault
  private readonly registry = new ModuleRegistry(this.keys);
  private readonly proxy: SignalsDataProxy;

  constructor(pluginRegistry: PluginRegistry) {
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
   */
  async buildAgentWidget(
    tenantId: string,
    params: { intent: WidgetIntent; scope: Scope; transform: WidgetTransform },
  ): Promise<BuiltWidget> {
    const wtype = asType(params.intent.type);
    const generator: CodeGenerator = new TemplateCodeGenerator({ transform: params.transform });
    const session = await runSelfDebug(params.intent, {
      generator,
      build: (code) => buildModule({ code, scope: params.scope }, this.keys, this.registry),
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
  ): Promise<RenderedWidget> {
    const host = new PanelHost({ registry: this.registry, proxy: this.proxy, audit: { record() {} }, tenants: [tenantId] });
    const result = await host.render({ ctx: { tenantId, actorId }, moduleId, config, widgetType: type });
    if (result.outcome !== 'ok' || !result.data) {
      return { error: result.error ?? { kind: 'unknown', message: 'no data' }, provenance: result.provenance };
    }
    // Feature 013: NON-numeric raw shapes (logs/events/lists) render from the
    // planner's raw-derived data; metric shapes use the transformed numeric series.
    const data = result.data.shaped ?? shapeWidgetData(type, result.data.series);
    const check = validateWidgetData(type, data);
    if (!check.ok) {
      return { error: { kind: 'contract-invalid', message: check.errors[0] }, provenance: result.provenance };
    }
    return { data, provenance: result.provenance };
  }
}
