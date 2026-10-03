// operations.ts: the closed list of read-only operations a `mysql` source may run
// (specs/20261003-030000-mysql-signals, Layer 1; contracts/agent-protocol.md "Operations
// (MySQL module)"). The agent enforces its own copy; this one decides what the catalog
// advertises and what the plugin hands to the relay at all, so an agent registering an
// operation that is not here can never widen what agents in the room are told they can ask.
import type { OperationDescriptor } from '../../model/raw';

export const MYSQL_SOURCE = 'mysql';
/** The module name the agent registers and heartbeats under. */
export const MYSQL_MODULE = 'mysql';

/** Per-call budget: a database read answers within 15 s or is reported as timed out. */
export const MYSQL_READ_TIMEOUT_MS = 15_000;

const TARGET = 'the database, as the agent names it (see the source label); optional when the cluster has one';
const SINCE = 'how far back in seconds, default 3600, max 7200';

export const MYSQL_OPERATIONS: readonly OperationDescriptor[] = [
  {
    operation: 'mysql.schema_changes',
    kind: 'changes',
    description:
      'Tables created, altered or dropped, with columns and indexes before and after, from 60 s schema snapshots, plus rows applied in known migration tables (Flyway, Liquibase, Prisma, Django, Atlas, Knex, goose; Rails, golang-migrate and Alembic without times). Newest first.',
    params: { target: TARGET, sinceSeconds: SINCE },
  },
  {
    operation: 'mysql.describe_table',
    kind: 'changes',
    description: "One table's columns (name, type, nullability, key) and indexes as they are now. No defaults, comments or rows.",
    params: { target: TARGET, schema: 'schema (required)', table: 'table (required)' },
  },
  {
    operation: 'mysql.error_spikes',
    kind: 'metrics',
    description:
      'MySQL errors raised over the window by error number and name (for example 1054 ER_BAD_FIELD_ERROR, "Unknown column"), from the server\'s error summary, with a 30 s series for the top five.',
    params: { target: TARGET, sinceSeconds: SINCE },
  },
  {
    operation: 'mysql.top_statements',
    kind: 'metrics',
    description:
      'The statements that did the most work over the window, as normalized digests with literals replaced by ?: calls, total and average time, errors, rows examined and sent (max 25).',
    params: { target: TARGET, sinceSeconds: SINCE, orderBy: 'optional: time, calls, errors or rowsExamined' },
  },
  {
    operation: 'mysql.sessions',
    kind: 'changes',
    description: 'Active sessions now: user, host, database, command, state, seconds running and the normalized statement (max 200).',
    params: { target: TARGET },
  },
  {
    operation: 'mysql.lock_waits',
    kind: 'changes',
    description: 'Who waits on whom now: InnoDB row lock waits and metadata lock waits, with the normalized statements on both sides (max 200).',
    params: { target: TARGET },
  },
  {
    operation: 'mysql.status',
    kind: 'metrics',
    description:
      "The server's own metrics over the window from the MySQL receiver: threads, connections, operations, commands, row locks, buffer pool, temporary resources. Counters as per-second rates.",
    params: { target: TARGET, sinceSeconds: SINCE },
  },
  {
    operation: 'mysql.replication',
    kind: 'changes',
    description: "A replica's replication threads, seconds behind its source and last errors.",
    params: { target: TARGET },
  },
];

export const MYSQL_OPERATION_IDS: ReadonlySet<string> = new Set(MYSQL_OPERATIONS.map((d) => d.operation));

/** The descriptors to advertise for an agent that registered `registered`, naming its databases. */
export function advertisedMysqlOperations(registered: readonly string[], targets: readonly string[]): OperationDescriptor[] {
  const offered = new Set(registered);
  const names = targets.length ? `: ${targets.join(', ')}` : '';
  return MYSQL_OPERATIONS.filter((d) => offered.has(d.operation)).map((d) => ({
    ...d,
    params: { ...d.params, ...(d.params['target'] ? { target: `${d.params['target']}${names}` } : {}) },
  }));
}
