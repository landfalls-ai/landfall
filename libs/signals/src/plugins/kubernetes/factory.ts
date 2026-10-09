// kubernetes/factory.ts: the `kubernetes` source factory (task S7). A Kubernetes connection
// stores only the cluster's name; what the cluster can be asked comes from what its agent
// registered, read through the relay port (`deps.agentRelay.describe`). No registration
// means no catalog entry: the connection is refused here rather than listed with nothing
// to ask, the same posture the remote source takes without captured capabilities.
//
// `requiresInvolvement`: a cluster is visible and queryable for an incident only while it
// is involved in that incident (task S8). The rule is read generically by core-api's
// signals service from this flag, never from the source id.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, parseStoredConfig, type BuildTarget, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { KubernetesSourcePlugin, type KubernetesPluginConfig } from './kubernetes.plugin';
import { KUBERNETES_SOURCE } from './operations';

export const kubernetesCredentialSchema = z
  .object({
    clusterName: z.string({ required_error: 'clusterName missing' }).trim().min(1, 'clusterName missing'),
  })
  .passthrough();

/** Agent states whose cluster is still listed (reads may fail until it is heard from again). */
const LISTED_STATES = new Set(['connected', 'degraded', 'unreachable']);

export class KubernetesSourceFactory implements SourcePluginFactory<KubernetesPluginConfig> {
  readonly sourceId = KUBERNETES_SOURCE;
  readonly integrationId = 'kubernetes';
  readonly proxyKey = 'kubernetes';
  readonly credentialSchema = kubernetesCredentialSchema;
  readonly requiresInvolvement = true;

  create(pluginConfig: KubernetesPluginConfig): SourcePlugin {
    return new KubernetesSourcePlugin(pluginConfig);
  }

  async buildFrom(
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    deps: FactoryDeps,
    target?: BuildTarget,
  ): Promise<SourcePlugin> {
    const { clusterName } = parseStoredConfig(kubernetesCredentialSchema, config, secrets);
    if (!deps.agentRelay) {
      throw new SourceConfigError('invalid-config', 'the cluster agent relay is not available in this process');
    }
    if (!target?.tenantId || !target.connectionId) {
      throw new SourceConfigError('invalid-config', 'a cluster connection is read by its own connection id');
    }
    const described = await deps.agentRelay.describe(target.tenantId, target.connectionId);
    if (!described || !LISTED_STATES.has(described.state) || described.operations.length === 0) {
      const state = described?.state ?? 'never';
      throw new SourceConfigError('invalid-config', `the cluster agent for ${clusterName} is ${state === 'never' ? 'not registered yet' : state}`);
    }
    return this.create({
      tenantId: target.tenantId,
      connectionId: target.connectionId,
      clusterName,
      registered: described.operations,
      logs: described.logs,
      relay: deps.agentRelay,
    });
  }

  contextHint(config: Record<string, unknown>): string | undefined {
    const name = typeof config['clusterName'] === 'string' ? config['clusterName'].trim() : '';
    return name
      ? `Kubernetes cluster ${name}, read through the Landfall cluster agent inside it. Read-only, and only for incidents the cluster is involved in.`
      : undefined;
  }
}
