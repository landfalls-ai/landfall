// sandbox.service.ts — wires @landfall/dashboard-engine into a NestJS provider.
//
// Holds the signed module registry + the runtime PanelHost. `publish` adopts a
// compiled, signed module core-api built; `render` runs it in the sandbox under
// hard limits. core-api's `SandboxWorkerWidgetExecutor` drives both over HTTP
// (`sandbox.controller.ts`).
//
// Pluggable-core (T059, research.md R13): this worker NEVER generates code. The
// `StubCodeGenerator` and the intent-driven `build`/`produceWidget` path that used
// to live here are gone: codegen stays where the agent is (core-api), and what
// arrives here is the finished artifact plus its manifest, re-validated and
// re-signed on adoption (`adoptModule`).
//
// Feature 046 (FR-040): the credential wall here is a NETWORK BOUNDARY, not a
// function call. This service holds a `CapabilityTokenDataProxy` that calls
// Landfall with the token issued for the render. There is no credential in this
// process to leak, and no route from here to any cloud provider.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { CapabilityTokenDataProxy } from './capability-token-proxy';
import {
  EphemeralKeyProvider,
  InProcessWidgetExecutor,
  ModuleRegistry,
  type RenderAuditSink,
  type ExecutionAudit,
  type ExecutionResult,
  type KeyProvider,
  type ModulePublication,
  type RenderRequest,
  type WidgetExecutorCapabilities,
} from '@landfall/dashboard-engine';

class LoggerAudit implements RenderAuditSink {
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
  private readonly executor: InProcessWidgetExecutor;

  /**
   * The capability token for the render currently in flight.
   *
   * Held for the duration of ONE render and cleared in a `finally`, so nothing
   * durable in this process ever holds one (FR-035). It is deliberately not a map
   * keyed by module: a stale entry would be a token outliving its render, which
   * is the standing-credential shape this feature removes.
   */
  private renderToken?: string;

  constructor(config: AppConfigService) {
    this.executor = new InProcessWidgetExecutor({
      registry: this.registry,
      keys: this.keys,
      proxy: new CapabilityTokenDataProxy(
        // Landfall's widget-data endpoint. The ONLY egress this app has.
        config.widgetDataEndpoint,
        () => this.renderToken,
      ),
      audit: new LoggerAudit(),
    });
  }

  capabilities(): WidgetExecutorCapabilities {
    // What this process really provides is the engine's in-process isolation; the
    // `worker` boundary is what core-api sees from the OTHER side of the HTTP call
    // (SandboxWorkerWidgetExecutor reports it). No microVM claim (R13).
    return this.executor.capabilities();
  }

  /** Adopt a compiled, signed module received from core-api. */
  publish(publication: ModulePublication): Promise<{ moduleId: string }> {
    return this.executor.publish(publication);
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
      return await this.executor.render(req);
    } finally {
      this.renderToken = undefined;
    }
  }
}
