// cluster-agent-protocol.module.ts: the `/agents/v1/*` routes (task S4). Mounted in the
// trigger-ingest root (`IngestAppModule`, which Caddy routes `/agents/*` to) and in
// core-api's root (so one local process speaks the protocol). A leaf over
// `ClusterAgentCoreModule`: it deliberately does not import IntegrationsModule or anything
// that pulls the integrations graph in (senior design review S11, the ingest process's
// own isolation).
import { Module } from '@nestjs/common';
import { ClusterAgentCoreModule } from './cluster-agent-core.module';
import { AgentProtocolController } from './agent-protocol.controller';
import { AgentProtocolService } from './agent-protocol.service';
import { AgentTokenGuard } from './agent-token.guard';

@Module({
  imports: [ClusterAgentCoreModule],
  controllers: [AgentProtocolController],
  providers: [AgentProtocolService, AgentTokenGuard],
})
export class ClusterAgentProtocolModule {}
