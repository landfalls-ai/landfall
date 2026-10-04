// kubernetes.plugin.ts: the `kubernetes` source (specs/20261003-020000-k8s-cluster-agent,
// task S7). One instance per Kubernetes connection, i.e. per cluster running the Landfall
// cluster agent.
//
// RAW passthrough like every other source: `invoke()` returns the agent's own bounded,
// stripped, redacted payload verbatim. Nothing is fetched here: each read is a job handed
// to the cluster's agent through the relay port, and the agent's answer comes back as a
// Source Protocol `RawResult`. A failure the agent reports (`{ code, message }`) becomes the
// envelope's `partial` + `error` string; a refusal from the relay (the cluster is not
// involved in this incident, the agent is not connected, the 15 s deadline passed) is
// thrown, and the registry folds it into the same envelope, so every caller reads one
// shape.
//
// `operations()` is the server's closed list (`operations.ts`) narrowed to what the agent
// registered, with `k8s.logs` only when the cluster was installed with logs enabled. The
// canonical capability objects ride on top of `invoke()`, as the kind contract requires:
// metrics = `k8s.resources`; logs = container logs (`namespace/pod[/container]`) when logs
// are on, the cluster's events otherwise.
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import type { LogEntry, RawSeries } from '../../model/shapes';
import type { WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import type { SourcePlugin } from '../plugin';
import { KUBERNETES_READ_TIMEOUT_MS, KUBERNETES_SOURCE, advertisedOperations } from './operations';
import type { AgentRelay, AgentResultWire } from './relay';
import { kubernetesToEntries, kubernetesToSeries } from './shapes';

export interface KubernetesPluginConfig {
  /** The tenant and connection this cluster belongs to; a read for any other tenant is refused. */
  tenantId: string;
  connectionId: string;
  clusterName: string;
  /** The operation ids the agent registered. */
  registered: readonly string[];
  /** Whether the agent was installed with container logs enabled. */
  logs: boolean;
  relay: AgentRelay;
  /** Per-read deadline, default 15 s (FR-012). */
  timeoutMs?: number;
}

/** Params bigger than this are refused before they reach a queue: no operation takes a document. */
const MAX_PARAMS_BYTES = 4 * 1024;

/** The capability objects' window vocabulary. The kind contract requires one; a cluster read
 * is "now" or "the last N seconds", so the canonical calls translate a window into `sinceSeconds`. */
const KUBERNETES_WINDOW: WindowSpec = { start: 'since', end: 'until', format: 'iso' };

/** The error codes the agent reports (contracts/agent-protocol.md); anything else reads as `internal`. */
export const AGENT_ERROR_CODES: ReadonlySet<string> = new Set(['forbidden', 'not-found', 'timeout', 'internal', 'invalid-params']);

/** The agent's `{ code, message }` as the Source Protocol's error string, `"<code>: <message>"`. */
export function agentErrorText(error: AgentResultWire['error']): string | undefined {
  if (error === undefined || error === null) return undefined;
  if (typeof error === 'string') return error;
  const code = typeof error.code === 'string' && AGENT_ERROR_CODES.has(error.code) ? error.code : 'internal';
  return error.message ? `${code}: ${error.message}` : code;
}

function sinceSecondsOf(window: { fromMs: number; toMs: number }): number {
  return Math.max(60, Math.round((Date.now() - window.fromMs) / 1000));
}

export class KubernetesSourcePlugin implements SourcePlugin, MetricsSource, LogsSource {
  readonly source = KUBERNETES_SOURCE;
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly descriptors: OperationDescriptor[];
  private readonly known: Set<string>;

  constructor(private readonly config: KubernetesPluginConfig) {
    this.descriptors = advertisedOperations(config.registered, config.logs);
    this.known = new Set(this.descriptors.map((d) => d.operation));

    this.metrics = {
      window: KUBERNETES_WINDOW,
      list: (filter, ctx) => this.invoke('k8s.resources', { kind: 'pods', ...(filter.namespace ? { namespace: filter.namespace } : {}) }, ctx),
      range: (q, ctx) => {
        const selector = q.selector ?? {};
        const kind = selector['kind'] === 'nodes' ? 'nodes' : 'pods';
        const namespace = typeof selector['namespace'] === 'string' ? selector['namespace'] : undefined;
        return this.invoke('k8s.resources', { kind, ...(namespace && kind === 'pods' ? { namespace } : {}) }, ctx);
      },
      toSeries: (raw) => KubernetesSourcePlugin.toSeries(raw),
    };
    this.logs = {
      window: KUBERNETES_WINDOW,
      streams: (filter, ctx) => this.invoke('k8s.pods', filter.prefix ? { namespace: filter.prefix } : {}, ctx),
      range: (q, ctx) => {
        // `namespace/pod[/container]` reads that container's log when logs are on;
        // anything else (a namespace, or nothing) reads the cluster's events.
        const parts = q.query.split('/').map((p) => p.trim()).filter(Boolean);
        if (this.known.has('k8s.logs') && parts.length >= 2) {
          const [namespace, pod, container] = parts;
          return this.invoke(
            'k8s.logs',
            {
              namespace,
              pod,
              ...(container ? { container } : {}),
              tailLines: Math.min(500, Math.max(1, q.limit ?? 200)),
              sinceSeconds: sinceSecondsOf(q.window),
            },
            ctx,
          );
        }
        return this.invoke('k8s.events', { ...(parts[0] ? { namespace: parts[0] } : {}), sinceSeconds: sinceSecondsOf(q.window) }, ctx);
      },
      toEntries: (raw) => KubernetesSourcePlugin.toEntries(raw),
    };
  }

  /** `k8s.resources` as series (a snapshot: one point per series). */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    return kubernetesToSeries(raw);
  }

  /** `k8s.logs` lines and `k8s.events` rows as time-ordered entries. */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    return kubernetesToEntries(raw);
  }

  /** The cluster's name, for labels. */
  get clusterName(): string {
    return this.config.clusterName;
  }

  operations(): OperationDescriptor[] {
    return this.descriptors.map((d) => ({ ...d, params: { ...d.params } }));
  }

  async invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult> {
    if (!this.known.has(operation)) {
      throw new Error(`unknown operation "${operation}" for the kubernetes source of cluster ${this.config.clusterName}`);
    }
    if (ctx.tenantId !== this.config.tenantId) throw new Error('this cluster belongs to another organization');
    if (JSON.stringify(params ?? {}).length > MAX_PARAMS_BYTES) throw new Error(`params for ${operation} are too large`);
    const outcome = await this.config.relay.invoke({
      tenantId: this.config.tenantId,
      connectionId: this.config.connectionId,
      ...(ctx.incidentId ? { incidentId: ctx.incidentId } : {}),
      operation,
      params: params ?? {},
      timeoutMs: this.config.timeoutMs ?? KUBERNETES_READ_TIMEOUT_MS,
    });
    if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`);
    const wire = outcome.result;
    const error = agentErrorText(wire.error);
    return {
      source: this.source,
      operation,
      params: params ?? {},
      fetchedAt: typeof wire.fetchedAt === 'string' && Number.isFinite(Date.parse(wire.fetchedAt)) ? wire.fetchedAt : new Date().toISOString(),
      raw: wire.raw ?? undefined,
      ...(error || wire.partial ? { partial: true } : {}),
      ...(error ? { error } : {}),
    };
  }
}
