// mysql/factory.ts: the `mysql` source factory (specs/20261003-030000-mysql-signals). One
// `mysql` connection is one Landfall MySQL agent, a standalone product installed next to the
// databases (docker run, or its own Helm chart) with its own token. The agent reads one or
// more databases (its targets, for example a primary and its replica) with a read-only user
// whose password never leaves the customer's network. An agent that has not registered, or
// has reported no database yet, is not listed.
//
// `requiresInvolvement`: a database is read only for an incident it is involved in, by the
// same gate (and the same relay) as a Kubernetes cluster.
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, parseStoredConfig, type BuildTarget, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { z } from 'zod';
import { MysqlSourcePlugin, type MysqlPluginConfig } from './mysql.plugin';
import { MYSQL_MODULE, MYSQL_SOURCE } from './operations';

export const mysqlCredentialSchema = z
  .object({
    name: z.string({ required_error: 'name missing' }).trim().min(1, 'name missing'),
  })
  .passthrough();

const LISTED_STATES = new Set(['connected', 'degraded', 'unreachable']);

export class MysqlSourceFactory implements SourcePluginFactory<MysqlPluginConfig> {
  readonly sourceId = MYSQL_SOURCE;
  readonly integrationId = 'mysql';
  readonly proxyKey = 'mysql';
  readonly credentialSchema = mysqlCredentialSchema;
  readonly requiresInvolvement = true;

  create(pluginConfig: MysqlPluginConfig): SourcePlugin {
    return new MysqlSourcePlugin(pluginConfig);
  }

  async buildFrom(
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    deps: FactoryDeps,
    target?: BuildTarget,
  ): Promise<SourcePlugin> {
    const { name } = parseStoredConfig(mysqlCredentialSchema, config, secrets);
    if (!deps.agentRelay) {
      throw new SourceConfigError('invalid-config', 'the agent relay is not available in this process');
    }
    if (!target?.tenantId || !target.connectionId) {
      throw new SourceConfigError('invalid-config', 'a MySQL agent connection is read by its own connection id');
    }
    const described = await deps.agentRelay.describe(target.tenantId, target.connectionId, MYSQL_MODULE);
    if (!described || !LISTED_STATES.has(described.state) || described.operations.length === 0) {
      throw new SourceConfigError('invalid-config', `the MySQL agent ${name} is ${described?.state === undefined || described.state === 'never' ? 'not registered yet' : described.state}`);
    }
    const targets = described.targets ?? [];
    if (targets.length === 0) {
      throw new SourceConfigError('invalid-config', `the MySQL agent ${name} has reported no database yet`);
    }
    return this.create({
      tenantId: target.tenantId,
      connectionId: target.connectionId,
      agentName: name,
      registered: described.operations,
      targets,
      relay: deps.agentRelay,
    });
  }

  contextHint(config: Record<string, unknown>): string | undefined {
    const name = typeof config['name'] === 'string' ? config['name'].trim() : '';
    return name
      ? `MySQL databases read by the Landfall MySQL agent ${name} with a read-only user. Name the database in each operation's target param. Statements appear only as normalized digests; no rows are read.`
      : undefined;
  }
}
