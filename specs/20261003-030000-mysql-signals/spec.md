# Feature Specification: MySQL signals

**Feature directory**: `specs/20261003-030000-mysql-signals`
**Created**: 2026-10-03
**Status**: Draft, awaiting the senior design review
**Input**: Operator, 2026-10-03: "We should also have a solution for databases. Let's start with MySQL. If
there was a schema change that broke something, I would like to be able to observe, or maybe not to observe
but to collect internal metrics, for example a specific table or something happened. Conduct a research."
**Research**: `research.md` in this directory.
**Depends on**: `specs/20261003-020000-k8s-cluster-agent` (the agent and its outbound protocol).

## Why

The most expensive incidents are often a database change nobody connected to the symptom: a migration drops a
column, the service starts failing minutes later, and the room looks at the service. Landfall today reads
RDS only as CloudWatch numbers, and reads nothing inside a database. This feature lets the room answer
"what changed in the database, when, and what started failing right after", with the same rule as the
cluster agent: nothing leaves the customer's network until an incident needs it.

## User Scenarios & Testing

### User Story 1: Schema change broke checkout (P1)

At 14:02 a migration drops the column `orders.legacy_price`. At 14:03 checkout starts returning 500s.

**Independent test**: on the demo lab's database, apply that migration while the demo service runs; open an
incident from the service's errors; ask Beacon why checkout fails.

1. **Given** the database is connected and involved in the incident, **When** Beacon asks for schema changes
   in the incident window, **Then** it gets "orders: column legacy_price removed between 14:01:30 and
   14:02:30", the matching migration row ("20261003_drop_legacy_price, applied 14:02:11 by Flyway"), and a
   before-and-after description of the table.
2. **Given** the same window, **When** Beacon asks for error spikes, **Then** it gets "1,412 statements failed
   with 1054 Unknown column since 14:02, statement `SELECT ... legacy_price ... FROM orders`, first seen
   14:02:14".
3. **Given** both answers, **Then** Beacon can state the link with its evidence, and the room shows a
   "Schema change" entry next to the service's deploys.

### User Story 2: Something happened to a table (P1)

1. **Given** an ALTER waits for a metadata lock and every query on `orders` queues behind it, **Then** the
   lock-wait operation names the waiting and the blocking sessions, the statements, and how long they have
   waited.
2. **Given** a hot table, **Then** top statements for that table over the window show count, latency and
   errors, compared with the hour before.
3. **Given** connection exhaustion or replication lag, **Then** the sessions and replication operations show
   it.

### User Story 3: RDS basics with one policy addon, nothing to install (P1)

1. **Given** only the organization's existing read-only AWS connection, **When** an incident involves an RDS
   MySQL instance, **Then** Beacon can read its RDS events, configuration changes from CloudTrail, CloudWatch
   metrics, top SQL from Database Insights (Performance Insights API) and its error log, with no database
   credentials.
2. **Given** the AWS role lacks the Performance Insights read actions, **Then** the answer says so and names
   the actions to add.

### User Story 4: Connect a database to the agent (P1)

1. **Given** a running Landfall agent that can reach the database, **When** an administrator adds a MySQL
   connection (host, port, a secret reference, which schemas), **Then** the setup page shows the exact SQL
   to create the read-only monitoring user, and the connection turns healthy once the agent reaches it.
2. **Given** the database's `performance_schema` is off (small instance classes, t4g.medium without a manual
   parameter, or an instance created without Database Insights), **Then** the setup page says what is missing,
   what still works, and how to turn it on.
3. **Given** an administrator rotates the monitoring user's password and updates the Secret, **Then** the agent
   reconnects without a restart. **Given** a database is removed, **Then** the page prints the `DROP USER`
   statement, the agent drops its buffer, and no incident keeps it involved.
4. **Given** one agent serves several databases, **Then** each shows its own state; **given** two agents reach
   the same database, **Then** one is used and the other is shown as a duplicate.

### User Story 5: Who ran the DDL, and the fastest path (P1)

1. **Given** the customer enabled the MariaDB audit plugin (RDS) or Advanced Auditing (Aurora) with DDL
   events exported to CloudWatch Logs, **Then** schema changes also show the user and client host that ran
   them.

### Edge cases

- Online schema change tools (gh-ost, pt-online-schema-change): their helper tables and triggers are
  recognised and shown as "migration in progress on orders", not as unrelated schema changes.
- Rails and golang-migrate record no timestamp: the time comes from the schema snapshot window.
- A server restart resets the counters inside the database; the agent detects it and starts a new baseline.
- A schema with thousands of tables: snapshots are bounded and spread over time.
- Row data is never read. Only normalised statement text (`DIGEST_TEXT`) leaves; samples, running statement
  text, lock key values, column defaults and comments never do by default.
- A server restart, a truncate of the summary tables, or `performance_schema` turning on starts a new baseline.

## Requirements

### Layer 0: through the AWS connection

- **FR-001**: Through one AWS policy addon (`rds`), the AWS source gains RDS operations: instance description, RDS events, configuration changes
  (CloudTrail `Modify*` and parameter or option group changes), CloudWatch RDS metrics, top SQL and waits
  through the Performance Insights API, and the error, slow or audit log through `DownloadDBLogFilePortion`
  or CloudWatch Logs when exported.
- **FR-002**: Missing permissions produce a clear answer naming the action, never an empty result.
- **FR-003**: AWS architecture discovery learns RDS instances as data stores.

### Layer 1: inside the database, through the agent

- **FR-004**: The Landfall agent gains a MySQL module, configured per database from Landfall, using a
  read-only user whose grants are published (`PROCESS`, `REPLICATION CLIENT`, `REFERENCES` on `*.*`, `SELECT`
  on `performance_schema` and `sys`, `SELECT` on each migration table), with at most 3 connections.
- **FR-005**: The module keeps, inside the customer's network and bounded in memory, for a configurable window
  (default 2 hours): a schema snapshot (columns and indexes per table) every 60 seconds, migration history
  rows, error summary and statement digest snapshots for deltas, and metric samples.
- **FR-006**: Operations, each bounded and with literals removed from statement text:
  `mysql.schema_changes`, `mysql.describe_table` (now and at a time), `mysql.error_spikes`,
  `mysql.top_statements`, `mysql.lock_waits`, `mysql.sessions`, `mysql.replication`.
- **FR-007**: Like the cluster agent, the database is queryable only for incidents it is involved in.
  It becomes involved when the incident's hints name it (`DBInstanceIdentifier`, host), when the agent finds
  that an involved service's configuration points at it (local correlation, checked against the offered hint),
  or when a person adds it.
- **FR-008**: A schema change inside an involved incident's window appears in the room as a change entry
  beside deploys and repository changes.

### Layer 2: optional audit

- **FR-009**: When DDL audit logs are exported to CloudWatch Logs, schema changes carry the user and host.

### Integration Definition of Done

- **FR-010**: Docs with annotated screenshots for the RDS layer and the agent module, including the SQL for the
  user and the RDS parameter change; signal catalog access only; incident triggering (a sustained error
  spike or a lock pile-up, opt-in); the Integrations Architecture page; and a local mock seeded from a real
  capture on the demo lab.

## Success criteria

- **SC-001**: In the demo lab's schema-change scenario, Beacon names the dropped column and the migration as
  the cause in at least 8 of 10 runs.
- **SC-002**: A schema change is visible within 90 seconds of being applied.
- **SC-003**: No row data and no statement literal leaves the customer's network (fixture test).
- **SC-004**: The monitoring user holds only the published grants (checked on connect).
- **SC-005**: The module adds under 2% CPU on a db.t4g.medium at the demo's load.
- **SC-006**: Phase 1 alone (audit log, no agent) shows the dropped column, the user and the time in the room
  within 90 seconds of the change.

## Assumptions

- MySQL 8.0 or 8.4, RDS for MySQL, Aurora MySQL, or self-managed; `performance_schema` on for Layer 1's full
  value (the RDS default is off).
- The agent runs where it can reach the database (in the cluster, or as a container in the VPC).
