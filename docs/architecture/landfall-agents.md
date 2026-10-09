# Landfall agents as built: outbound-only readers for what Landfall must not reach

Date: 2026-10-03. Status: **as built, verified locally.** Features
`specs/20261003-020000-k8s-cluster-agent` (milestone 1) and `specs/20261003-030000-mysql-signals`
(Layer 1, the agent). The local records are each feature's `verification-local.md`. Where this
document and the code disagree, the code is right and this document gets corrected.

## TL;DR

- Some systems should never be reachable from a SaaS: a cluster's API server, a database in a
  private network. For those Landfall ships **agents**: separate products the customer installs
  next to the system. Two exist: the **Kubernetes agent** and the **MySQL agent**.
- Each agent is its own project, its own Landfall integration (`kubernetes`, `mysql`), its own
  connection and token. They share one protocol and one Go core.
- The direction never reverses. The agent dials out over HTTPS, heartbeats every 30 s, and holds a
  long poll on a job queue Landfall keeps per connection. A read in an incident becomes a job; the
  agent answers from its own closed list of read-only operations. Nothing is pushed unasked.
- Agent sources are **involvement-gated**: listed and readable for an incident only while a person
  has added the cluster or MySQL agent to it. Beacon, agents in the room (`query_signals`) and
  widgets on the canvas all read through the same gate and the same queue.

## 1. The projects

| Repository | What it is |
| --- | --- |
| `landfalls-ai/landfall-agent-kit` | The shared Go core: the protocol client, the extension core with its `Module` plug point, the `landfallbuffer` exporter, the bounded buffer, redaction (Landfall's redactors plus gitleaks), the result finalize pass, the container identity, the mock Landfall |
| `landfalls-ai/landfall-cluster-agent` | The Kubernetes agent: an OCB-built OpenTelemetry Collector with the upstream `k8s_cluster`, `k8s_objects` and `otlp` receivers, the Kubernetes module (`internal/k8sops`, seven operations over client-go, get and list only), object stripping, the cluster identity, the Helm chart |
| `landfalls-ai/landfall-mysql-agent` | The MySQL agent: an OCB-built Collector with the upstream `mysql` and `sql_query` receivers, the MySQL module (`internal/mysqlops`, eight operations, the snapshot store, the grant check), a config provider (`--config landfall:mysql`) that renders the whole Collector config from environment variables, a Dockerfile for `docker run`, and its own Helm chart |
| this monorepo | The server: the token, the protocol routes, liveness, the job queue and relay, the involvement rule, the `kubernetes` and `mysql` sources, the Integrations panes, the room card |

All three agent repositories are private for now. The kit is a private Go module, fetched with
`GOPRIVATE=github.com/landfalls-ai/*`; image builds receive a throwaway `.netrc` as a build secret.

Images and charts are public on ECR Public (`deploy/aws/envs/agent-registry`), for `linux/amd64` and
`linux/arm64`: `public.ecr.aws/r9i3z7v6/landfall-cluster-agent`, `.../landfall-mysql-agent`, and the
charts under `.../charts/`. Each agent repository's `make publish` builds both architectures and pushes the
image and the chart.

## 2. One read, end to end

```mermaid
sequenceDiagram
    participant R as Room (Beacon, an agent, a widget)
    participant S as core-api signals
    participant Q as Redis job queue (per integration/connection)
    participant A as Agent (customer network)
    participant D as Cluster API / MySQL
    A->>S: POST /agents/v1/register (modules, operations)
    loop every 30 s
        A->>S: POST /agents/v1/heartbeat (health, targets)
    end
    A->>S: POST /agents/v1/poll (held up to 25 s)
    R->>S: invoke mysql.error_spikes for incident I
    S->>S: is (mysql, orders) involved in I? is the agent connected?
    S->>Q: enqueue job (deadline 15 s)
    Q-->>S: wake the held poll
    S-->>A: poll answer: [job]
    A->>D: read (live, or from its snapshot store)
    A->>A: cap, redact, fit 3 MiB
    A->>S: POST /agents/v1/results/:jobId
    S-->>R: RawResult
```

Measured locally: 16 to 93 ms per read, end to end, for both agents.

## 3. The protocol (Landfall Agent Protocol v1)

The wire contract is `specs/20261003-020000-k8s-cluster-agent/contracts/agent-protocol.md`
(copied as `docs/protocol.md` in the kit). The parts that matter for a second agent product:

- **Authentication.** `Authorization: Bearer lfa_<40 base62>` plus `X-Landfall-Connection`. The
  token is stored as sha256 in `integration_agent_tokens` (migration 0071; 0072 widened its
  integration check to `kubernetes` and `mysql`) and resolved by the SECURITY DEFINER
  `landfall_resolve_agent_token`. The token's row decides the tenant **and the integration**; the
  guard puts both on the principal.
- **Binding.** A token binds on first register to `cluster:<kube-system UID>` or
  `container:<agent id>`. The MySQL agent generates its agent id once and keeps it in its volume,
  or the Helm chart keeps one in its Secret.
- **Modules.** `register` lists modules with their operations. The server keeps only the
  integration's own module (`kubernetes` for a cluster token, `mysql` for a MySQL token) and only
  operation ids in its own closed list for it (`KUBERNETES_OPERATION_IDS`, `MYSQL_OPERATION_IDS`).
- **Targets.** `heartbeat` carries `modules[].targets[]`: the cluster, or each database with
  `connected | auth-failed | unreachable | degraded` and a reason. The server keeps them in the hot
  liveness record; the Integrations pane and the `mysql` source read them.

Everything keyed per connection is keyed by `agentScopeKey(integrationId, connectionId)`
(`kubernetes/prod-eu`, `mysql/orders`): Redis liveness, the job list and wake channel, involvement.
A cluster and a MySQL agent may share a connection id.

## 4. Server pieces (`apps/core-api/src/cluster-agents/`)

| File | Role |
| --- | --- |
| `agent-integrations.ts` | The two integrations, their module names, their closed operation lists, copy nouns |
| `agent-token.guard.ts` | The uniform-401 guard; the principal carries `integrationId` |
| `agent-protocol.service.ts` | register, heartbeat (with targets), poll, matches (milestone 2), results, deregister |
| `agent-liveness.ts` | Six states (never, connected, degraded, unreachable, uninstalled, revoked), hot in Redis, persisted on change or every 5 min |
| `cluster-agent-sweep.job.ts` | Marks silent agents Unreachable after 90 s, both integrations, `sweeps` role |
| `agent-relay.service.ts` | `AgentRelay`: enqueue, wait for the answer, and refuse again without involvement |
| `cluster-involvement.*` | `cluster.involved` / `cluster.uninvolved` (with `integrationId` for MySQL), the fold, the routes |
| `cluster-agent-admin.*` | Admin routes per integration: list, mint or rotate, revoke, re-bind; install commands |

Routes: `/o/:slug/integrations/{kubernetes,mysql}/agents`, `.../connections/:id/agent-token`
(and `/rebind`), `/o/:slug/incidents/:id/agents/{kubernetes,mysql}/:connectionId/{involve,uninvolve}`
(the cluster's original `/clusters/:id/...` stays).

Sources (`libs/signals/src/plugins/`): `kubernetes/` and `mysql/`, each a `SourcePluginFactory`
with `requiresInvolvement: true`, its own `integrationId`, and a shape adapter registered in
`shape-registry.ts`.

## 5. The involvement gate, and widgets

`SignalsService.listPlugins` drops a gated source's connections the incident does not involve;
`checkInvolvement` refuses a gated read in words (`cluster-not-involved`); the relay refuses a third
time. A read with no incident is always refused.

Widgets needed one change: a widget render did not carry its room's incident, so a cluster or
database widget was refused. The incident now travels the whole render path, always set
server-side, never from module input:

Beacon's canonical capability calls (`metrics.list`, `logs.streams` in
`apps/core-api/src/diagnosis/live-data.ts`) hand the plugin the incident too; a live run found they
did not. A Beacon-built chart over `mysql.error_spikes` was verified live, refreshing through the
agent's queue.

`buildAndRender(..., incidentId)` → `DashboardsEngine.renderWidgetWith(..., incidentId)` →
`CallerContext.incidentId` → `SignalsDataProxy` → `registry.invoke(ctx.incidentId)`; and for the
sandbox worker, the widget capability token's `incidentId` claim → `/widget-data` → the same read.

## 6. What the MySQL agent never sends

Statement samples and SQL text (`QUERY_SAMPLE_TEXT`, `SQL_TEXT`, `PROCESSLIST_INFO`), lock data
(`data_locks.LOCK_DATA`), column defaults, comments, CHECK and partition expressions, table rows.
Statements appear only as `performance_schema` digests. A test fails the build if any of those
columns appears in the module's queries; a live test (`LANDFALL_TEST_MYSQL_DSN`) runs every
published query against a real MySQL. The `mysql` receiver is wired into a metrics pipeline only,
so its query-sample logs are never produced. The agent's own `information_schema` scans raise
error 3554 internally on MySQL 8; the error snapshot leaves out the agent's own user.

## 7. What stayed out (verified)

- **Offers and matching** (the server offering hints so an agent can say "this cluster may be
  involved"): milestone 2. Today a person adds the cluster or database to the room.
- **A room control to add one.** Adding goes through the API; the room shows the card and Remove.
- **Triggering.** No agent opens an incident yet.
- **Discovery of in-cluster MySQL** (`receiver_creator` with `k8s_observer`): the MySQL agent reads
  databases it is told about.
