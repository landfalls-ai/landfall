// sandbox.service.ts — wires @landfall/dashboard-engine into a NestJS provider.
//
// Holds the signed module registry + the runtime PanelHost. `build` publishes a
// signed module; `render` runs it in the sandbox under hard limits. The Diagnosis
// Agent (later) and core-api's dashboards module (US5) drive these.
//
// Feature 046 (FR-040): the credential wall here is a NETWORK BOUNDARY, not a
// function call. This service no longer receives a `PluginRegistry` — it holds a
// `CapabilityTokenDataProxy` that calls Landfall with the token issued for the
// render. There is no credential in this process to leak, and no route from here
// to any cloud provider.
import { Injectable, Logger } from '@nestjs/common';
import { CapabilityTokenDataProxy } from './capability-token-proxy';
import {
  buildModule,
  EphemeralKeyProvider,
  ModuleRegistry,
  PanelHost,
  runSelfDebug,
  shapeWidgetData,
  StubCodeGenerator,
  validateWidgetData,
  WIDGET_TYPES,
  type WidgetType,
  type AuditSink,
  type CallerContext,
  type DescriptorConfig,
  type ExecutionAudit,
  type ExecutionResult,
  type GeneratedCode,
  type KeyProvider,
  type ModuleManifest,
  type RenderRequest,
  type Scope,
  type SelfDebugSession,
  type WidgetIntent,
} from '@landfall/dashboard-engine';

class LoggerAudit implements AuditSink {
  private readonly logger = new Logger('sandbox.audit');
  record(entry: ExecutionAudit): void {
    // Structured audit line; feature-001's AuditModule is wired in via core-api
    // for the persisted, hash-chained trail (US5).
    this.logger.log(JSON.stringify(entry));
  }
}

@Injectable()
export class SandboxService {
  private readonly keys: KeyProvider = new EphemeralKeyProvider(); // TODO(T-D4): Vault-held key
  private readonly registry = new ModuleRegistry(this.keys);
  private readonly host: PanelHost;
  /** Deterministic stub until the Diagnosis Agent (later feature) is injected. */
  readonly generator = new StubCodeGenerator();

  /**
   * The capability token for the render currently in flight.
   *
   * Held for the duration of ONE render and cleared in a `finally`, so nothing
   * durable in this process ever holds one (FR-035). It is deliberately not a map
   * keyed by module: a stale entry would be a token outliving its render, which
   * is the standing-credential shape this feature removes.
   */
  private renderToken?: string;

  constructor() {
    this.host = new PanelHost({
      registry: this.registry,
      proxy: new CapabilityTokenDataProxy(
        // Landfall's widget-data endpoint. The ONLY egress this app has.
        process.env.WIDGET_DATA_ENDPOINT ?? 'http://localhost:3000/widget-data',
        () => this.renderToken,
      ),
      audit: new LoggerAudit(),
      // Trusted tenant vocabulary — replaced by real tenant-context resolution
      // when core-api's dashboards module (US5) drives execution per session.
      tenants: [],
    });
  }

  async build(code: GeneratedCode, scope: Scope): Promise<ModuleManifest> {
    return buildModule({ code, scope }, this.keys, this.registry);
  }

  /**
   * Run a published module. `capabilityToken` is minted per render by Landfall
   * from the VIEWER's own session plus the stored descriptor (FR-038) — a render
   * is a mint. Without one the module simply gets no data; there is no fallback
   * credential path, which is the point.
   */
  async render(req: RenderRequest, capabilityToken?: string): Promise<ExecutionResult> {
    this.renderToken = capabilityToken;
    try {
      return await this.host.render(req);
    } finally {
      this.renderToken = undefined;
    }
  }

  /**
   * Produce one widget end-to-end with the self-debug loop (US2): generate code
   * → build → run, retrying on failure up to the bounds, giving up cleanly. Uses
   * the injected generator (the deterministic stub until the Diagnosis Agent is
   * wired in a later feature).
   */
  async produceWidget(
    intent: WidgetIntent,
    scope: Scope,
    ctx: CallerContext,
    config: DescriptorConfig,
  ): Promise<SelfDebugSession> {
    const widgetType = (WIDGET_TYPES as readonly string[]).includes(intent.type)
      ? (intent.type as WidgetType)
      : 'chart';
    return runSelfDebug(intent, {
      generator: this.generator,
      build: (code) => this.build(code, scope),
      // render + validate: shape the module's numeric output into the widget
      // type's contract and validate it; contract-invalid data is turned into an
      // error result so the self-debug loop retries it (US3, T037) — it never
      // reaches the renderer as-is.
      render: async (moduleId) => {
        const result = await this.host.render({ ctx, moduleId, config });
        if (result.outcome !== 'ok' || !result.data) return result;
        const data = shapeWidgetData(widgetType, result.data.series);
        const check = validateWidgetData(widgetType, data);
        if (!check.ok) {
          return { ...result, outcome: 'error', error: { kind: 'contract-invalid', message: check.errors[0] } };
        }
        return result;
      },
      maxAttempts: 3,
      totalBudgetMs: 15_000,
      onGaveUp: (session) => {
        // core-api's dashboards module (US5) maps this to a `widget.selfdebug.gaveup`
        // timeline event; here we surface it for the caller.
        void session;
      },
    });
  }
}
