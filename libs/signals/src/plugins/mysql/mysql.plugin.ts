// mysql.plugin.ts: the `mysql` source (specs/20261003-030000-mysql-signals, Layer 1). One
// instance per Landfall MySQL agent connection; the databases it reads are the agent's
// targets, named in every operation's `target` param.
//
// RAW passthrough, like the `kubernetes` source it shares the agent relay with:
// each read is a job handed to the agent, and the agent's bounded, redacted answer comes back
// verbatim. Nothing here connects to a database; the password never leaves the customer's
// network. A database is read only for an incident its cluster is involved in (the factory's
// `requiresInvolvement`, enforced again by the relay).
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import type { RawSeries } from '../../model/shapes';
import type { WindowSpec } from '../../model/window';
import type { MetricsCapability, MetricsSource } from '../kinds';
import type { SourcePlugin } from '../plugin';
import { agentErrorText } from '../kubernetes/kubernetes.plugin';
import type { AgentRelay, AgentTargetWire } from '../kubernetes/relay';
import { MYSQL_READ_TIMEOUT_MS, MYSQL_SOURCE, advertisedMysqlOperations } from './operations';
import { mysqlToSeries } from './shapes';

export interface MysqlPluginConfig {
  tenantId: string;
  connectionId: string;
  agentName: string;
  /** The operation ids the agent's MySQL module registered. */
  registered: readonly string[];
  /** The module's databases from the latest heartbeat. */
  targets: readonly AgentTargetWire[];
  relay: AgentRelay;
  timeoutMs?: number;
}

const MAX_PARAMS_BYTES = 4 * 1024;
const MYSQL_WINDOW: WindowSpec = { start: 'since', end: 'until', format: 'iso' };

export class MysqlSourcePlugin implements SourcePlugin, MetricsSource {
  readonly source = MYSQL_SOURCE;
  readonly metrics: MetricsCapability;

  private readonly descriptors: OperationDescriptor[];
  private readonly known: Set<string>;

  constructor(private readonly config: MysqlPluginConfig) {
    this.descriptors = advertisedMysqlOperations(
      config.registered,
      config.targets.map((t) => t.id),
    );
    this.known = new Set(this.descriptors.map((d) => d.operation));
    const sinceOf = (fromMs: number) => Math.min(7200, Math.max(60, Math.round((Date.now() - fromMs) / 1000)));
    this.metrics = {
      window: MYSQL_WINDOW,
      list: (filter, ctx) => this.invoke('mysql.status', { ...(filter.namespace ? { target: filter.namespace } : {}), sinceSeconds: 300 }, ctx),
      range: (q, ctx) => {
        const target = typeof q.selector?.['target'] === 'string' ? q.selector['target'] : undefined;
        const op = q.selector?.['errors'] === true ? 'mysql.error_spikes' : 'mysql.status';
        return this.invoke(op, { ...(target ? { target } : {}), sinceSeconds: sinceOf(q.window.fromMs) }, ctx);
      },
      toSeries: (raw) => MysqlSourcePlugin.toSeries(raw),
    };
  }

  static toSeries(raw: unknown): RawSeries[] | undefined {
    return mysqlToSeries(raw);
  }

  /** The databases, for labels and the context hint. */
  get targets(): readonly AgentTargetWire[] {
    return this.config.targets;
  }

  operations(): OperationDescriptor[] {
    return this.descriptors.map((d) => ({ ...d, params: { ...d.params } }));
  }

  async invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult> {
    if (!this.known.has(operation)) {
      throw new Error(`unknown operation "${operation}" for the mysql source of agent ${this.config.agentName}`);
    }
    if (ctx.tenantId !== this.config.tenantId) throw new Error('this database belongs to another organization');
    if (JSON.stringify(params ?? {}).length > MAX_PARAMS_BYTES) throw new Error(`params for ${operation} are too large`);
    const target = typeof params?.['target'] === 'string' ? params['target'].trim() : '';
    if (target && !this.config.targets.some((t) => t.id === target)) {
      throw new Error(
        `not-found: no database "${target}" on MySQL agent ${this.config.agentName}; it has ${this.config.targets.map((t) => t.id).join(', ') || 'none'}`,
      );
    }
    const outcome = await this.config.relay.invoke({
      tenantId: this.config.tenantId,
      integrationId: 'mysql',
      connectionId: this.config.connectionId,
      ...(ctx.incidentId ? { incidentId: ctx.incidentId } : {}),
      operation,
      params: params ?? {},
      timeoutMs: this.config.timeoutMs ?? MYSQL_READ_TIMEOUT_MS,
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
