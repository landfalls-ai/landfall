# MySQL agent, verified locally (2026-10-03)

The Landfall MySQL agent run exactly as a customer would run it: `docker run` with the command
Landfall prints, next to a real MySQL 8.4 (Docker), against core-api from this branch on port 3022.
No AWS, no RDS. The Kubernetes agent, rebuilt on the shared agent kit, ran in the same incident
from the local MiniStack EKS cluster.

## Steps and results

| Check | Result |
| --- | --- |
| Create the `mysql` connection and mint its token through the admin routes | Pass; the answer carries the `docker run` and `helm install` commands |
| Create the published user on MySQL 8.4 (`docs/mysql-user.sql` in the agent repo) | Pass |
| Run the agent with the printed command (endpoint, password, `skip-verify` filled in) | Registers in seconds; Integrations shows the agent Connected and its database Connected from the heartbeat |
| A read for an incident the database is not part of | Refused: `cluster-not-involved: the orders database is not part of this investigation` |
| Involve it (`POST /incidents/:id/agents/mysql/orders/involve`) | `cluster.involved` with `integrationId: mysql`; the room card reads "MySQL orders prod is part of this investigation" |
| Workload reading `orders.legacy_price`, then a migration drops it (Flyway row V2) while a transaction holds the table | `mysql.lock_waits`: the `ALTER` waiting for an exclusive metadata lock behind a shared read, and the app's reads queued behind the `ALTER`, normalized statements on both sides |
| `mysql.schema_changes` | The dropped column, between two 60 s snapshots, and Flyway V2 with its applied time |
| `mysql.error_spikes`, `mysql.top_statements` by errors | 1054 Unknown column errors, and the app's own `SELECT ... legacy_price ...` digest leading the errors ranking |
| `mysql.describe_table`, `mysql.sessions`, `mysql.status`, `mysql.replication` | Answer; replication says the database is not a replica |
| The Kubernetes agent on the kit, same incident | Reconnects; `k8s.pods` answers next to the MySQL reads |
| Latency | 24 to 93 ms per read, end to end |

## Found and fixed during the run

- **The connection limit.** The published `MAX_USER_CONNECTIONS 5` was too low: the SQL query
  receiver holds one connection per query (four), the metrics receiver one, the agent's own reads
  one. The published limit is 10.
- **The agent counted its own footprint.** On MySQL 8 every `information_schema` scan by a user
  without data-dictionary access raises 3554 internally, so the global error summary reported the
  agent's own snapshots as an error spike. The error snapshot now reads the per-user summary and
  leaves out the agent's user.
- **A MySQL quirk.** `JSON_OBJECT` over `SUM()` inside a parenthesized `UNION` branch returned wrong
  names and null sums on 8.4. The aggregate moved into a derived table, and a live test
  (`LANDFALL_TEST_MYSQL_DSN`) now runs every published query against a real MySQL.
- **The printed commands** now include the TLS setting.

The 1064 parse errors in the screenshots come from the test's own `mysql` client, not the agent.

## Screenshots

`screenshots/06` the MySQL pane, `07` the room with the MySQL agent and the cluster, `08` the raw
answers, `09` the docs page, `11` the architecture section, `12` Beacon's live MySQL chart.

## Beacon and a live widget (local Ollama, `qwen3-coder:30b`)

Beacon, focused on the checkout 500s, read the MySQL agent five ways (`error_spikes`,
`schema_changes`, `top_statements`, `status`, and the logs capability) and the cluster's `k8s.pods`,
all through the agent queues. It raised a finding and a hypothesis naming the 1054 and 1064 error
spikes, and built a chart widget from `mysql.error_spikes`. The chart renders on the canvas and
refreshes live every 15 s through the agent's queue (`screenshots/12`). The run then hit its
10-minute limit without concluding, which is the local model's speed.

**A bug the run found, fixed:** Beacon's canonical capability calls (`metrics.list`,
`logs.streams`) handed the plugin a context without the incident, so an involved cluster refused
them as "this read names no incident". `apps/core-api/src/diagnosis/live-data.ts` now passes the
incident; a regression test fails on the old code.

Noted, not fixed here: the chart's y-axis showed the unit where the numbers should be, which looks
like the existing renderer clipping a long unit label.

## Not covered here

- RDS specifics (the CA bundle, Performance Insights, the audit log of Layer 2): the demo lab.
- Offers and automatic matching, a room control to add a database, triggering: later milestones.
