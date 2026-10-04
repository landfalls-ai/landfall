# Implementation Plan: MySQL signals

**Spec**: `spec.md`. **Research**: `research.md`. **Review**: `review.md`.
**Status**: plan, revised after the senior design review of 2026-10-03 (6 must-fix, 13 should-fix, all
applied). Next: `tasks.md`.
**Depends on**: the cluster agent (`specs/20261003-020000-k8s-cluster-agent`) for Layer 1 only.

**Revision, 2026-10-03 (operator directive): the agents are dedicated projects, installable on their
own.** Layer 1 is no longer a module inside the cluster agent. It is the **Landfall MySQL agent**,
its own repository (`landfalls-ai/landfall-mysql-agent`), its own Landfall integration (`mysql`),
connection and token, installed with `docker run` or its own Helm chart next to the databases. The
code both agents share moved to `landfalls-ai/landfall-agent-kit`. Where the Layer 1 text below says
"the agent's MySQL module", read "the MySQL agent"; container identity, targets as child records of
the connection, the grant check and the operations are as planned. A second directive the same day:
agents only ever answer jobs from Landfall's queue (outbound only), and widgets must refresh through
it too. Built and verified locally: `verification-local.md`. Architecture:
`docs/architecture/landfall-agents.md`.

## Summary

Three layers, ordered so the flagship scenario ships first and without any agent:

- **Layer 2 first (audit).** RDS for MySQL's MariaDB audit plugin with DDL events, exported to CloudWatch
  Logs, gives the statement, user, host and second of every schema change. Landfall can already read that
  log. A reactor turns it into a `schema.changed` card in the room, beside deploys, and the service's own
  "Unknown column" errors are already in its logs.
- **Layer 0 (AWS, one policy addon).** The AWS source gains RDS operations: instances, events, top SQL through
  the Performance Insights API (the data plane of Database Insights), log files.
- **Layer 1 (inside the database, through the agent).** A MySQL module in the Landfall agent keeps schema
  snapshots, migration history and in-database error and statement summaries locally, and answers bounded,
  literal-free queries only for incidents the database is involved in.

## Design

### Layer 2 and the room (Phase 1)

- **Convention**: an RDS instance's audit log group is `/aws/rds/instance/<id>/audit`. The `rds` addon
  (below) includes `logs:FilterLogEvents` on it, already core.
- **`schema.changed` reactor** (`apps/core-api/src/integrations/schema-change.service.ts`, background-worker,
  the change-card pattern): on `agent.run.started`, on involvement and on a window pin, for each RDS instance
  in the room's scope it reads DDL lines (`QUERY_DDL`) in the incident window, and appends
  `schema.changed {source: 'rds-audit' | 'mysql-agent', target: {kind: 'database', id}, schema, table,
  statement (truncated to the plugin's 1,024 bytes), user, host, at}` with optimistic concurrency, deduped on
  `{target, table, at, statement hash}`. `schema.changed` joins `SERVER_ONLY_EVENT_TYPES`
  (`libs/contracts/src/dto/incidents.ts:149`) and `ROOM_EVENT_PAYLOAD_SCHEMAS` (`room-events.ts:345`).
- **Card**: `ChangeCard.tsx` is commits-and-pulls shaped, so a new `SchemaChangeCard` in `messageRenderers.tsx`.
- **Which database is in the room**: the trigger's `DBInstanceIdentifier:<id>` hint, which the CloudWatch
  provider already emits (`apps/core-api/src/triggers/providers/cloudwatch.provider.ts:32-41`), an
  architecture-map edge from the service to an RDS `data_store` (Layer 0 discovery), or a person adding it.

### Layer 0: RDS through the AWS source (Phase 2)

- **A policy addon** `rds` (new `AddonId` in `libs/integrations/src/aws-policy-generator.ts:45-75`, a matching
  `permissionTier: 'rds'` in `libs/signals/src/model/raw.ts:94`, the drift test updated):
  `rds:DescribeDBInstances`, `rds:DescribeDBClusters`, `rds:DescribeEvents`, `rds:DescribeDBLogFiles`,
  `rds:DownloadDBLogFilePortion`, `pi:DescribeDimensionKeys`, `pi:GetResourceMetrics`,
  `pi:GetResourceMetadata`. Existing connections lack these; the docs give the re-apply step.
- **Operations**, named after the SDK commands like the rest of the plugin: `describeDBInstances`,
  `describeDBClusters`, `describeEvents` (kind `changes`), `describeDimensionKeys` (top SQL; a ranked list,
  not a series), `getResourceMetrics` (metrics), `describeDBLogFiles`, `downloadDBLogFilePortion` (logs; its
  `toEntries` splits the one `LogFileData` string into lines). Configuration changes reuse the existing
  `lookupEvents` with `EventSource=rds.amazonaws.com`. The read-only audit regex
  (`cloudwatch-read-only.spec.ts:54`) gains `Download`, deliberately, with the reason recorded.
  `@aws-sdk/client-rds` and `@aws-sdk/client-pi` join `libs/signals/package.json`; the clients share the
  plugin's endpoint-guarded `clientConfig`.
- **Permission errors** (FR-002): one mapping in `SignalsService.invoke` for every AWS source: an
  `AccessDenied` on an operation becomes `permission-denied` carrying the descriptor's `iamActions`.
- **Database Insights**: Standard (the default on new instances) gives top contributors by dimension, so
  `describeDimensionKeys` on `db.sql_tokenized` works; per-query statistics need Advanced, and the operation
  says which mode it ran in. **Not supported on db.t2, db.t3 and db.t4g micro and small**; the demo lab uses
  `db.t4g.medium` with `performance_schema=1` set by hand (automatic management is not supported there).
- **Discovery**: `aws-inference.service.ts` learns RDS instances as `data_store` elements, with a subject key
  in `subject-key.ts`.

### Layer 1: the agent's MySQL module (Phases 3 to 5)

**Identity and liveness stay with the agent** (this extends the cluster agent's v1 protocol, in its own plan):

- One token and one liveness state per agent connection, as planned. A container-only agent binds to an agent
  id it generates once and keeps in its mounted volume or Secret, shown and re-bindable like the cluster UID.
- `register` carries `modules[]` with capabilities per module; the `kubernetes` source keeps its operations
  from the cluster module.
- Database targets are child records of the agent connection, not integrations with their own token. The
  heartbeat carries `modules[].targets[].{state, reason}`: `connected`, `auth-failed`, `unreachable`,
  `degraded` (with the reason, such as `performance_schema off` or `over-privileged`).
- A target is `{host, port, role: primary | replica, replicaOf?}`; two agents claiming the same host keep one
  and show the other as a duplicate.

**Secrets**: the Helm chart's Secret `landfall-db-credentials` holds one key per target (adding a target later
is a chart upgrade); the container reads environment variables named per target. The password never reaches
Landfall. The agent re-reads the Secret on an authentication failure, which is the rotation story. TLS with the
RDS CA bundle is required (MySQL 8.4 disables `mysql_native_password`); plain connections only in a dev build.

**The user** (printed by the setup page, removal SQL printed too):
`CREATE USER landfall ... WITH MAX_USER_CONNECTIONS 3; GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.*;
GRANT SELECT ON performance_schema.*; GRANT SELECT, EXECUTE ON sys.*;` plus `SELECT` on each migration table.
`REFERENCES` makes every table's columns and indexes visible without reading rows.

**Grant check**: `SHOW GRANTS FOR CURRENT_USER() USING` every role in `information_schema.APPLICABLE_ROLES`,
flattened and compared with the published set, on connect and hourly. Anything extra: the target is
`degraded: over-privileged` with the extra grant named, and the module refuses to run.

**Upstream components, configured, not written** (operator direction, 2026-10-03):

- **Discovery**: `receiver_creator` with `k8s_observer` starts a MySQL pipeline for every endpoint matching
  `type == "port" && port == 3306` or an image matching `mysql`, or annotated with the
  `io.opentelemetry.discovery.metrics/*` hints; an RDS or other external database is a static target.
  Credentials come from the Secret by target name.
- **Metrics and statements**: `mysqlreceiver` (metrics; its `db.server.top_query` events for statements).
- **Snapshots and summaries**: `sqlqueryreceiver` running the published queries: the schema hash per table,
  migration tables, the error summary and the digest table. Its row-tracking logs path is at development
  stability; that is the accepted trade for not writing a collector.
- **Landfall's code**: only the exporter that writes into the buffer and computes deltas and schema diffs on
  the way in, and the extension that answers the operations. The grant check below runs in the extension.

**What the module collects** (in the bounded buffer, window 2 hours by default):

- schema hash per table over `COLUMNS` and `STATISTICS`, full description on change, at most 500 tables per
  60-second cycle (the "as of" time is shown per table);
- migration tables by known name (Flyway, Liquibase, Prisma, Django, Atlas, Knex, goose have an applied time;
  Rails, golang-migrate, Alembic, Laravel do not, so time comes from the snapshot);
- gh-ost and pt-osc footprints;
- error summary and digest snapshots every 30 seconds, stored as absolute values; a reset is "Uptime fell or
  any counter fell" (restart, `TRUNCATE`); the null-digest overflow row's share is reported as coverage;
- after a restart or when `performance_schema` comes on, consumers are re-checked and a new baseline starts.

**What never leaves the network** (FR fixture, SC-003): `QUERY_SAMPLE_TEXT`, `SQL_TEXT`, `PROCESSLIST_INFO`,
`data_locks.LOCK_DATA`; and by default `COLUMN_DEFAULT`, column and table comments, CHECK and partition
expressions. Lock waits and sessions report `DIGEST_TEXT` from `events_statements_current` joined by thread id
(truncated at `performance_schema_max_digest_length`, 1,024 by default; never padded from a sample).

**Operations**: `mysql.schema_changes`, `mysql.describe_table`, `mysql.error_spikes`, `mysql.top_statements`,
`mysql.lock_waits`, `mysql.sessions`, `mysql.replication` (on a replica target; Aurora readers use
`AuroraReplicaLag` from Layer 0 instead).

**Involvement**: the cluster plan's rule holds (a match must name an offered hint). Offered hints gain
`DBInstanceIdentifier` and database hosts. Because an incident opened from a service's errors names only the
service, the agent also correlates locally across its modules: the cluster module sees a Deployment's
container environment before stripping it, and a `DB_HOST`-like value equal to a configured target's host is a
local match, reported as `{hint: 'service:checkout-api', module: 'mysql', target, reason: 'env-host'}` and
checked against the offer as usual. A person can always add a database by hand.

**`changes` shape**: `toChanges` is a static adapter for `mysql` and the RDS operations only (the `toGraph`
precedent): no wire field, no capability object, no retrofit of the 30 existing `changes` operations in this
feature (recorded as deferred).

### Triggering (opt-in, Phase 5)

A sustained error spike on one digest, or a metadata-lock pile-up over a threshold, sent through the agent's
trigger route, in whatever shape the cluster agent's `kubernetes` trigger lands with.

## Phases

| Phase | Delivers | Proof on the demo lab |
|---|---|---|
| 1. Schema change in the room, no agent | audit-log convention, `schema.changed` reactor and card, database in scope from the trigger hint | the drop-column scenario shows "orders.legacy_price dropped at 14:02:11 by flyway" beside checkout's errors |
| 2. RDS layer | the `rds` addon, the operations, permission errors, discovery | top SQL on `db.t4g.medium`, events, error log with only the AWS role |
| 3. Agent module | `modules[]`, child targets, container identity, secrets, TLS, grant check | the module connects with the published user and reports per-target state |
| 4. From inside the database | snapshots, migration tables, error and digest deltas, the operations, env-host correlation | error attribution from inside; change visible within 90 s on up to 500 tables |
| 5. Locks, sessions, replication, triggering | remaining operations, opt-in triggers | the metadata-lock scenario |
| 6. Docs and mock | docs with screenshots, architecture page, local mock from a lab capture | screenshots |

## Constitution check

Read-only by construction (grant check, no write operation); the password stays in the customer's network;
tenant isolation as the cluster agent; buy over build (OpenTelemetry receivers, no AGPL code); Go only inside
the agent; Integration DoD in FR-010.

## Risks

- **Audit plugin**: adding it may cause an outage and removing it restarts the instance; customers enable it in
  a window. Without it, Phase 1 shows the service errors and Layer 1 supplies the change.
- **`performance_schema`** off on small classes; Layer 1 degrades and says why.
- **Aurora**: covered by Layer 0 and Layer 2 (Advanced Auditing); the agent module is RDS and self-managed
  MySQL first, Aurora readers through Layer 0.
- **Large schemas**: the per-cycle budget is explicit.
