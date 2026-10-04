// operations.ts: the closed list of read-only operations a `kubernetes` source may run
// (contracts/agent-protocol.md "Operations (Kubernetes module, v1)"). The agent enforces
// its own copy of this list independently (FR-013); this one decides what the catalog
// advertises and what the plugin will hand to the relay at all. An operation the agent
// registers that is not here is never advertised, so a compromised agent cannot widen
// what agents in the room are told they can ask.
import type { OperationDescriptor } from '../../model/raw';

export const KUBERNETES_SOURCE = 'kubernetes';

/** Per-call budget: a cluster read answers within 15 s or is reported as timed out (FR-012). */
export const KUBERNETES_READ_TIMEOUT_MS = 15_000;

export const KUBERNETES_OPERATIONS: readonly OperationDescriptor[] = [
  {
    operation: 'k8s.workloads.status',
    kind: 'changes',
    description:
      'Deployments, StatefulSets, DaemonSets and Jobs: replicas, ready, updated, available, conditions, restarts and images (max 200).',
    params: { namespace: 'optional namespace', name: 'optional workload name' },
  },
  {
    operation: 'k8s.events',
    kind: 'changes',
    description: 'Kubernetes events, newest first: type, reason, message, object and count (max 500).',
    params: {
      namespace: 'optional namespace',
      involvedObject: 'optional object name the events are about',
      sinceSeconds: 'how far back, in seconds (default 3600)',
    },
  },
  {
    operation: 'k8s.rollouts',
    kind: 'changes',
    description: 'A Deployment\'s rollout history: revisions with time, images, replicas and change cause (max 20).',
    params: { namespace: 'namespace (required)', deployment: 'Deployment name (required)' },
  },
  {
    operation: 'k8s.pods',
    kind: 'changes',
    description: 'Pods: phase, node, restarts, last termination reason, ready and start time (max 500).',
    params: { namespace: 'optional namespace', selector: 'optional label selector, e.g. app=checkout-api' },
  },
  {
    operation: 'k8s.topology',
    kind: 'changes',
    description: 'Deployment to ReplicaSet to Pods to Nodes, and Service to endpoints, as nodes and edges (max 300 nodes).',
    params: { namespace: 'optional namespace' },
  },
  {
    operation: 'k8s.resources',
    kind: 'metrics',
    canonical: 'range',
    description: 'Current CPU (millicores) and memory (bytes) for pods or nodes, from metrics.k8s.io.',
    params: { namespace: 'optional namespace (pods only)', kind: 'pods or nodes' },
  },
  {
    operation: 'k8s.logs',
    kind: 'logs',
    canonical: 'range',
    description: 'The last lines of one container\'s log (max 500). Only when the cluster was installed with logs enabled.',
    params: {
      namespace: 'namespace (required)',
      pod: 'pod name (required)',
      container: 'optional container name',
      tailLines: 'how many lines, max 500',
      sinceSeconds: 'optional, only lines newer than this',
    },
  },
];

export const KUBERNETES_OPERATION_IDS: ReadonlySet<string> = new Set(KUBERNETES_OPERATIONS.map((d) => d.operation));

/** The descriptors to advertise for an agent that registered `registered` (logs only when enabled). */
export function advertisedOperations(registered: readonly string[], logs: boolean): OperationDescriptor[] {
  const offered = new Set(registered);
  return KUBERNETES_OPERATIONS.filter((d) => offered.has(d.operation) && (d.operation !== 'k8s.logs' || logs)).map((d) => ({
    ...d,
    params: { ...d.params },
  }));
}
