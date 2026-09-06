// mcp-gateway.module.ts — the hosted manager connector (feature 042,
// superseding feature 030's remote gateway).
//
// ⚠️ THE KILL SWITCH IS THIS FILE (FR-039, SC-017).
//
// `register()` mounts the controller and providers ONLY when
// `MCP_GATEWAY_ENABLED === 'true'`. When it is false, the OAuth endpoints, the
// discovery documents and the transport route DO NOT EXIST — every path 404s.
// That is a stronger posture for a public, self-registration-accepting surface
// than a runtime 403, and it is the single documented operator action that
// makes the whole feature unreachable.
//
// The lesson of feature 030 is the other half of the same fact: a default-off,
// never-enabled, internet-facing surface is indistinguishable from an unbuilt
// one. This flag is why 030 shipped nothing, so US5 requires turning it on and
// verifying by OBSERVATION rather than assuming from configuration.
//
// Everything else is reuse, not rebuild (Principle I): the MCP SDK's
// authorization server, `@landfall/auth`'s session guard for the consent
// decision, `@landfall/persistence`'s RLS path, `@nestjs/throttler`, the global
// audit interceptor, and the vetting/on-call/dual-track/edge projections.
import { Module, type DynamicModule } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from '@landfall/observability';
import { validatedFlag } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { VettingModule } from '../vetting/vetting.module';
import { OrgMemoryModule } from '../org-memory/org-memory.module';
import { SignalsModule } from '../signals/signals.module';
import { McpGatewayController } from './mcp-gateway.controller';
import { McpGatewayService } from './mcp-gateway.service';
import { McpIncidentReader } from './incident-reader';
import { McpOAuthClientsStore } from './oauth-clients.store';
import { McpOAuthProvider } from './oauth-provider';
import { McpTokenService } from './mcp-token.service';
import { McpAssistantsController } from './assistants.controller';
import { McpSweepService } from './mcp-sweep.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

@Module({})
export class McpGatewayModule {
  static register(): DynamicModule {
    // Hardening pass (issue #166): reads the schema-validated result instead of
    // an unvalidated raw process.env comparison. Still resolved at module-
    // composition time (`AppConfigService` cannot be injected here — see
    // `validatedFlag`'s docblock) — this is a validation/typo-safety
    // improvement, not a switch to DI.
    const enabled = validatedFlag('MCP_GATEWAY_ENABLED');
    return {
      module: McpGatewayModule,
      // 20260906-204144-data-source-sdk (T027): `SignalsModule` exports the
      // `SignalsService` the reader's two signal tools go through. No cycle:
      // `SignalsModule` imports `IncidentsModule`, which does not import this
      // module (`module-exports.spec.ts` is the static check).
      imports: enabled
        ? [ScheduleModule.forRoot(), IncidentsModule, VettingModule, AuditModule, OrgMemoryModule, SignalsModule]
        : [],
      controllers: enabled ? [McpGatewayController, McpAssistantsController] : [],
      providers: enabled
        ? [
            McpGatewayService,
            McpIncidentReader,
            McpOAuthClientsStore,
            McpOAuthProvider,
            McpTokenService,
            McpSweepService,
            SessionAuthGuard,
          ]
        : [],
    };
  }
}
