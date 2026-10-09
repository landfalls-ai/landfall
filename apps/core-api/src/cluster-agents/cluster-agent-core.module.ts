// cluster-agent-core.module.ts: the leaf every cluster agent surface shares
// (specs/20261003-020000-k8s-cluster-agent). Liveness, the involvement reader and the agent
// relay. Imports no module: Prisma and the key-value ports (and the job queue) come from
// the global PersistenceModule and KvModule, which every root mounts. That is what lets
// TenantSignalsModule bind the relay in core-api, the background-worker and trigger-ingest
// alike, and lets the protocol routes live in trigger-ingest without IntegrationsModule.
import { Module } from '@nestjs/common';
import { AgentLivenessStore } from './agent-liveness';
import { AGENT_RELAY, AgentRelayService } from './agent-relay.service';
import { CLUSTER_INVOLVEMENT, ClusterInvolvementReader } from './cluster-involvement.reader';

@Module({
  providers: [
    AgentLivenessStore,
    ClusterInvolvementReader,
    { provide: CLUSTER_INVOLVEMENT, useExisting: ClusterInvolvementReader },
    AgentRelayService,
    { provide: AGENT_RELAY, useExisting: AgentRelayService },
  ],
  exports: [AgentLivenessStore, ClusterInvolvementReader, CLUSTER_INVOLVEMENT, AgentRelayService, AGENT_RELAY],
})
export class ClusterAgentCoreModule {}
