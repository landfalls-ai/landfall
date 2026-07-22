// sandbox.service.ts — wires @situ/dashboard-engine into a NestJS provider.
//
// Holds the signed module registry + the runtime PanelHost, with the credential
// wall backed by feature-002's PluginRegistry (via SignalsDataProxy) and audit
// emitted through the platform logger. `build` publishes a signed module;
// `render` runs it in the sandbox under hard limits. The Diagnosis Agent (later)
// and core-api's dashboards module (US5) drive these.
import { Injectable, Logger } from '@nestjs/common';
import { PluginRegistry } from '@situ/signals';
import {
  buildModule,
  EphemeralKeyProvider,
  ModuleRegistry,
  PanelHost,
  runSelfDebug,
  SignalsDataProxy,
  StubCodeGenerator,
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
} from '@situ/dashboard-engine';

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

  constructor(pluginRegistry: PluginRegistry) {
    this.host = new PanelHost({
      registry: this.registry,
      proxy: new SignalsDataProxy(pluginRegistry),
      audit: new LoggerAudit(),
      // Trusted tenant vocabulary — replaced by real tenant-context resolution
      // when core-api's dashboards module (US5) drives execution per session.
      tenants: [],
    });
  }

  async build(code: GeneratedCode, scope: Scope): Promise<ModuleManifest> {
    return buildModule({ code, scope }, this.keys, this.registry);
  }

  async render(req: RenderRequest): Promise<ExecutionResult> {
    return this.host.render(req);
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
    return runSelfDebug(intent, {
      generator: this.generator,
      build: (code) => this.build(code, scope),
      render: (moduleId) => this.host.render({ ctx, moduleId, config }),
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
