// mcp-gateway.module.ts — the remote read-only MCP gateway for mobile clients
// (feature 030). A NEW internet-facing surface, so it is CONFIG-GATED and
// default-OFF: `register()` mounts the controller + providers ONLY when
// MCP_GATEWAY_ENABLED is 'true'. When disabled the endpoint + OAuth discovery
// are not mounted at all (safe default). It imports IncidentsModule for the
// authoritative, tenant-isolated read surfaces (IncidentsService); auth
// (@landfall/auth), RLS (@landfall/persistence), audit (@landfall/observability,
// global), and the throttler are all reused, not rebuilt.
import { Module, type DynamicModule } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { McpGatewayController } from './mcp-gateway.controller';
import { McpGatewayService } from './mcp-gateway.service';
import { McpIncidentReader } from './incident-reader';

@Module({})
export class McpGatewayModule {
  static register(): DynamicModule {
    const enabled = process.env.MCP_GATEWAY_ENABLED === 'true';
    return {
      module: McpGatewayModule,
      imports: enabled ? [IncidentsModule, AuditModule] : [],
      controllers: enabled ? [McpGatewayController] : [],
      providers: enabled ? [McpGatewayService, McpIncidentReader] : [],
    };
  }
}
