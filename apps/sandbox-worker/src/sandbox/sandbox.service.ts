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
  SignalsDataProxy,
  StubCodeGenerator,
  type AuditSink,
  type ExecutionAudit,
  type ExecutionResult,
  type GeneratedCode,
  type KeyProvider,
  type ModuleManifest,
  type RenderRequest,
  type Scope,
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
}
