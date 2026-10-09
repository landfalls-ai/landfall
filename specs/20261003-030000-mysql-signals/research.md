# Research: MySQL signals (2026-10-03)

Primary sources checked the same day; links in the research notes of the session and summarised here.

## Detecting a schema change

| Method | Needs | Gives |
|---|---|---|
| Hash of `information_schema.COLUMNS` and `STATISTICS` per table, polled | read-only user | what changed, within the polling interval; the only reliable read-only signal |
| Migration history tables (Flyway, Liquibase, Prisma, Django, Atlas have timestamps; Rails and golang-migrate do not) | `SELECT` on those tables | intent and, for most tools, the time |
| gh-ost and pt-osc helper tables and triggers | read-only | a migration in progress |
| MariaDB Audit Plugin `QUERY_DDL` (RDS for MySQL), Advanced Auditing (Aurora) | option or parameter group; adding the plugin may restart | user, host, statement |
| Binlog QUERY events | backups on, retention set, `REPLICATION SLAVE` | exact DDL text, seconds |
| RDS Events, EventBridge, CloudTrail | AWS read | control plane only, no in-database DDL |
| `CREATE_TIME`, `UPDATE_TIME` | read-only | hints only (stats cached 24 h, DML only, lost on restart) |

**Decision**: snapshot hash plus migration tables plus online-schema-change footprints in Layer 1; audit logs
optional in Layer 2; binlog reading not in this feature.

## Tying the change to breakage

- `performance_schema.events_errors_summary_global_by_error` (on by default) counts each error number with
  first and last seen; `events_statements_summary_by_digest` gives normalised statement text with errors,
  counts, latency quantiles and first seen. A digest first seen after the change with errors is the strongest
  link available inside the database. Both count since server restart, so the agent snapshots and diffs.
- Error numbers: 1054 unknown column, 1146 no such table, 1364 no default for a NOT NULL column, 1048 NULL into
  NOT NULL, 1176 index hint on a dropped index, 1205 lock wait timeout, 1213 deadlock; connection exhaustion
  from the `Connection_errors_max_connections` status variable. A dropped index shows as latency, not errors.
- Locks: `performance_schema.data_lock_waits`, `metadata_locks` (on by default in 8.0 and 8.4),
  `sys.innodb_lock_waits`, `sys.schema_table_lock_waits`. `lock_wait_timeout` defaults to a year, which is
  why an ALTER waiting for a metadata lock queues every query behind it.

## Collectors

- OpenTelemetry `mysqlreceiver` (contrib, v0.162.0): metrics beta (25 default, 46 optional); top-query,
  query-sample and query-plan events at development stability; no schema collection; looking for maintainers.
- `sqlqueryreceiver` (contrib): metrics alpha, its row-tracking logs path at development stability. Not used:
  the Landfall extension runs the snapshot queries itself through `database/sql`.
- Percona PMM (AGPL-3.0): reference design only; cannot be embedded.
- Datadog Database Monitoring: the model for the monitoring user, the grants, `MAX_USER_CONNECTIONS`, and
  re-enabling performance_schema consumers after restart; schema collection off by default, every 600 s.
- `mysqld_exporter` (Apache-2.0, v0.20.0): an alternative metrics source through the Prometheus receiver.

**Decision (revised 2026-10-03, upstream first)**: `mysqlreceiver` for metrics and statements, `sqlqueryreceiver`
for snapshots, migration tables and summaries, `receiver_creator` for discovery; Landfall writes only the
exporter and the extension; nothing AGPL.

## AWS-native, no database credentials

- CloudWatch `AWS/RDS` metrics; Enhanced Monitoring; RDS Events; CloudTrail for configuration changes.
- Performance Insights reached end of life on 31 July 2026 in favour of CloudWatch Database Insights, but the
  Performance Insights API remains the data plane (`DescribeDimensionKeys`, `GetResourceMetrics`). For
  MySQL: top SQL, waits, per-query statistics; no lock analysis or plans.
- Logs: error, slow, general, audit; export to CloudWatch Logs needs `log_output=FILE` (default TABLE);
  `DownloadDBLogFilePortion` otherwise.
- The AWS managed `ReadOnlyAccess` policy includes `rds:Describe*`, `rds:Download*`, CloudWatch and Logs reads
  and `pi:` reads; `ViewOnlyAccess` and `AmazonRDSReadOnlyAccess` lack `pi:`.
- New RDS instances get Database Insights Standard by default, which turns `performance_schema` on and manages
  it (only `SHOW GLOBAL VARIABLES` shows it). It stays off on db.t2, db.t3 and db.t4g micro and small (Database
  Insights is not supported there), on db.t4g.medium unless set by hand, and on instances created without
  Database Insights. Standard gives top contributors by dimension; per-query statistics need Advanced.
