# Implementation Plan: Landfall cluster agent for Kubernetes

**Spec**: `spec.md`. **Research**: `research.md` (decisions R1 to R8). **Review**: `review.md`.
**Status**: plan, revised after the senior design review of 2026-10-03 (6 must-fix and 12 should-fix
findings, all applied). Two operator decisions are needed before Phase 1 (below). Next: `tasks.md`.

## Summary

A small agent the customer installs with Helm. It is an OpenTelemetry Collector distribution with a Landfall
extension, and it dials out only. It heartbeats every 30 seconds so the Integrations page shows it connected,
and it long-polls Landfall for work. Landfall offers it structured hints of each open incident. The agent
matches them against its own view of the cluster and reports a match only when one exists. The server checks
that match against what it offered before the cluster becomes involved in that incident. From then on, for
that incident only, Beacon and responders' agents can query the cluster through the existing signal catalog.
The agent answers from a fixed list of read-only operations and strips and redacts inside the cluster. It
keeps a bounded recent history of cluster metrics and events in its own memory, so the time before the alert
can be read once an incident needs it.

## Decisions the operator must make first

1. **Constitution amendment, MINOR** (research R1). The constitution allows Go in "two, and only two" cases
   (`.specify/memory/constitution.md:469-473`). Add a third: "an agent a customer installs into their own
   infrastructure, built as a distribution of a CNCF project in that project's language; the server side
   stays TypeScript and the agent speaks a published protocol". Reuse Principle VI's distribution exception
   for its repository (`:433-443`).
2. **A public repository** `landfalls-ai/landfall-cluster-agent` (research R2), owned by `jhonny-landfalls`.

## Architecture

```mermaid
flowchart LR
  subgraph cluster["Customer cluster: read-only RBAC, no inbound port"]
    API[(Kubernetes API)]
    MS[(metrics-server)]
    subgraph agent["landfall-cluster-agent: one Deployment, one replica"]
      R1[k8s_cluster receiver]
      R2[k8sobjects receiver]
      EXP[landfallbuffer exporter]
      EXT["landfall extension: owns the bounded buffer, register, heartbeat, poll, query package, strip and redact"]
      R1 --> EXP
      R2 --> EXP
      EXP -- "looks the extension up at Start, pushes data in" --> EXT
    end
    NODE["landfall-node DaemonSet, optional: kubeletstats"]
    NODE -- "OTLP, inside the cluster" --> R1
    API --> R1
    API --> R2
    API --> EXT
    MS --> EXT
  end
  subgraph landfall["Landfall"]
    AR["/agents/v1 on trigger-ingest"]
    Q[(Redis: per-connection job list, results, offers)]
    REL["agent relay port: core-api and background-worker"]
    SIG["signal catalog with the involvement rule"]
    INV[involvement service]
    B["Beacon, the hosted connector, responders' agents"]
  end
  EXT -- "HTTPS, outbound only" --> AR
  AR <--> Q
  REL <--> Q
  B -- query_signals --> SIG --> REL
  INV -- offers --> Q
  AR -- "matches, checked against the offer" --> INV
```

Pipeline data in a Collector flows one way, so the extension owns the buffer and the exporter finds the
extension at `Start` (the storage-extension pattern). The query code is a Go package the extension calls, not a
Collector component.

### The protocol (Landfall Agent Protocol v1: JSON over HTTPS, bearer agent token)

| Call | Body | Answer |
|---|---|---|
| `POST /agents/v1/register` | cluster UID, cluster name, agent and Kubernetes versions, capabilities (operations, logs on, node component present) | connection id, intervals, the minimum agent version, config |
| `POST /agents/v1/heartbeat`, every 30 s | node count, agent health, memory and CPU, buffer fill | config version |
| `POST /agents/v1/poll`, held up to 25 s | the offer version it has, jobs in flight | changed offers (or the full set when the version is stale), jobs, config |
| `POST /agents/v1/matches` | `{offerVersion, incidentRef, matches: [{hint, kind, namespace, name}]}` | accepted or refused, per match |
| `POST /agents/v1/results/:jobId` | a Source Protocol `RawResult` | ack |
| `POST /agents/v1/trigger` (opt-in) | condition, object, `dedupKey` | ack |
| `POST /agents/v1/deregister` | reason | ack; the page shows Uninstalled |

Heartbeat and poll are separate, so a long poll never hides a dead agent.

**Modules (added 2026-10-03 with the MySQL plan, part of v1):** `register` carries `modules[]` (for now
`kubernetes` and `mysql`), each with its own capabilities, and the heartbeat carries
`modules[].targets[].{state, reason}`. The token, the bound identity and the four liveness states stay with
the agent connection; database targets are child records of it. An agent run as a plain container (no
cluster) binds to an agent id it generates once and keeps in its volume or Secret. See
`specs/20261003-030000-mysql-signals/plan.md`. A poll dropped by a Landfall restart
is a reconnect, not an error.

### Server side (this monorepo)

**Connection and token**

- A `kubernetes` provider in `libs/integrations` with a wizard: name the cluster, mint the token, show the
  install command.
- Its `verify` reads last-seen rather than probing, because `runHealthCheck` always calls `verify`
  (`libs/integrations/src/registry.ts:41-53`).
- Migration **0072** (0071 is the snapshot feature's) creates table `integration_agent_tokens` (RLS),
  shaped like `ApiKey` (`schema.prisma:568-588`): `token_hash`, `last_four`, `last_used_at`, `revoked_at`,
  `previous_hash`, `previous_valid_until` (both hashes accepted for 24 h after a rotation), and
  `bound_cluster_uid`.
- The same migration adds a SECURITY DEFINER resolver `landfall_resolve_agent_token(hash)` in the shape of
  migration 0039.
- Removing the connection revokes the token.

**Liveness**

- Four states:
  - **Connected**: heartbeats arrive and the agent is healthy.
  - **Degraded**: heartbeats arrive, but the agent reports a problem (the memory limiter is dropping data, or
    the API server is refusing it).
  - **Unreachable**: no heartbeat for 90 s.
  - **Uninstalled**: the agent deregistered.
- Last-seen lives in Redis and is persisted to new `integration_configs` columns `last_seen_at` and
  `agent_state` (same migration) on a state change, and at most every 5 minutes otherwise.
- A sweep job in the `sweeps` role sets Unreachable. If `ScheduledJobRegistry` cannot run every 30 s, the
  poll handler checks staleness lazily and the sweep runs every minute.
- The private `notifyStaleIntegration` becomes a shared notifier that the sweep calls, once per transition.
- `IntegrationsPanel` shows the four states. `health-freshness.ts`, a 24-hour classifier, is not used for
  this.

**Routes**

- `apps/core-api/src/cluster-agents/agent-protocol.controller.ts` is served by the `trigger-ingest` process.
  `IngestAppModule` already has Persistence, Kv, EventBus and Incidents; the token service must not pull in
  `IntegrationsModule`.
- Caddy gets a `handle /agents/*` above the default handle, rate-limited per `X-Landfall-Connection` header
  rather than per IP.

**Jobs and the relay** (research R4, revised)

- One Redis list per connection carries jobs. Each job has an absolute `deadlineAt` that the agent honours,
  and a TTL. A `PubSub` wake (`libs/kv/src/ports.ts:62-67`) frees a held poll.
- A result is stored under a short-TTL key and also published on `agent-result:<jobId>`. A caller whose
  subscriber was recycled by a deploy, or that receives a late result, still finds it.
- The implementation lives under `apps/core-api/src/kv/`, as the no-raw-Redis rule requires.
- `FactoryDeps` (`libs/signals/src/plugins/remote/factory.ts:49-100`) gains `agentRelay: { invoke(connectionId,
  job, deadline) }`. It is bound in `TenantSignalsModule` in core-api (the hosted connector, and the invoke
  route that Edge and the CLI use) and in the background-worker (Beacon runs there,
  `DIAGNOSIS_EXECUTION=queue`).
- `AgentRelaySourceClient` implements the async `SourceClient` contract (`remote/client.ts:76-85`) on that
  port.
- A widget re-execution for a `kubernetes` source always runs in-process in core-api, never in the sandbox
  worker, which has no Redis.

**The `kubernetes` source**

- A `SourcePluginFactory` in `libs/signals/src/plugins/kubernetes/`, registered in
  `libs/signals/src/registry/default-factories.ts`.
- Its operations come from the agent's registered capabilities.
- Shape adapters: `toSeries`, `toEntries`, and a new `toGraph`. `k8s.topology` is kind `changes`, because
  `SourceKindSchema` is a closed enum used in five places; adding a kind would be a protocol 1.1 change.
- A source-backed branch in the widget plan accepts `GraphData`. Today `graph` is built only from the
  architecture map (`apps/core-api/src/dashboards/topology-graph.ts`, `widget-plan.ts:472`).

**The involvement rule** (separate from attached sources)

- `kubernetes` sources are involvement-gated (`requiresInvolvement: true` on the factory).
  `incidentCatalog`, `checkIncidentRead`, the invoke route (`signals.controller.ts:178-261`) and
  `querySignals` apply that rule first: a cluster is visible and queryable for an incident only while it has
  an open `cluster.involved` without a later `cluster.uninvolved`.
- A refusal is `cluster-not-involved`.
- The attachment rule (`applyCatalogScope`) is untouched. Folding involvement into it would narrow the room
  to the cluster alone and hide every other source.
- Beacon's `buildLiveScope` (`diagnosis.service.ts:652`) must read through `incidentCatalog`; this is a test.

**Offers and matches** (the trust boundary)

- An offer holds only structured identifiers: entity kind, id and relations, and an allow-listed label set
  (cluster, namespace, pod, deployment, statefulset, daemonset, service, container, image, node). Never
  titles, chat or attachment text.
- The labels are persisted on `incident.triggered` as `payload.hints`. Today the Alertmanager normalizer keeps
  only `service:` (`alertmanager.provider.ts:86`), so the normalizer, `resolveEntityFromHints` and the trigger
  payload all change.
- Offers come from a read model of open, non-demo incidents (the `synthetic` fold in `IncidentsService`), not
  by reading each timeline per poll.
- One monotonic version per tenant (`KeyValueStore.incr`) is bumped on incident open, resolve, trigger and
  context change, and on `cluster.uninvolved`.
- `incidentRef` = a truncated sha256 of `tenantId|connectionId|incidentId`, as `remote.plugin.ts:53` does for
  tenant refs, with the reverse map in Redis. Never a UUID or a display id.
- The server accepts a match only when:
  - each matched `hint` is one it offered, by kind and exact value;
  - the offer version is not older than the incident's resolve or a person's `cluster.uninvolved`;
  - it is under the per-incident cap.
- Refused matches are logged.
- Acceptance appends `cluster.involved {connectionId, cluster, reason: 'match', matches}` once per incident
  and connection, as a server-only event (dedupe in one timeline re-read, the change-card pattern).
- The room card reads "Cluster prod-eu may be involved: Deployment shop/checkout-api matches checkout-api".
- A person can also involve a cluster through `POST /o/:slug/incidents/:id/clusters/:connectionId/involve`,
  which appends `reason: 'person'`, and remove it with `cluster.uninvolved` (human-only).
- An alert that names the cluster gives `reason: 'trigger'`.

**Triggering (opt-in)**: `/agents/v1/trigger` calls `TriggersService` directly. The source id `kubernetes`
joins `TRIGGER_PROVIDER_IDS` (`libs/contracts/src/trigger-sources.ts:25-41`), deduplicated by `dedupKey`. The
agent token is not a generic trigger auth mode, so `/triggers/kubernetes` does not exist.

**Audit**: each query is the existing `agent.query` row, with source `kubernetes:<connection>`.

**Snapshot feature**: the snapshot feature's `coverageFor` answers covered for a cluster with a registered
agent, and the bus publishes `integration.connected` for `kubernetes`.

### Upstream first (operator direction, 2026-10-03)

"When building the agent for Kubernetes or SQL we should be using publicly available tools ... if there is a
known OpenTelemetry plugin, use it ... just extend it to also discover services, and write an exporter with an
agent that calls their heartbeat health check." So every collection job is an upstream OpenTelemetry Collector
component, configured, not written. Landfall's own code is limited to two components: the **Landfall
exporter**, which writes pipeline data into the bounded buffer, and the **Landfall extension**, which speaks
Landfall's protocol (register, heartbeat, poll, results) and answers queries from the buffer.

| Need | Upstream component (collector-contrib) | Stability |
|---|---|---|
| Cluster state, events, objects | `k8sclusterreceiver`, `k8sobjectsreceiver` | metrics beta |
| Node and pod resources | `kubeletstatsreceiver` (node component) | beta |
| Metadata on everything | `k8sattributesprocessor` | beta |
| **Discovering services** | `k8s_observer` with `receiver_creator`: rules on port, image, labels, and the `io.opentelemetry.discovery.*` annotations start a receiver per discovered endpoint | receiver_creator metrics beta |
| **Calling services' health checks** | `httpcheckreceiver` started per discovered Service by `receiver_creator` (endpoint templated from the observed endpoint and the readiness probe path); status, latency and TLS expiry | alpha; per-endpoint start through `receiver_creator` is not documented and is verified in Phase 1 |
| Services' own metrics | `prometheusreceiver` for pods annotated `prometheus.io/scrape` | beta |
| MySQL (the MySQL plan) | `mysqlreceiver`, `sqlqueryreceiver`, discovered by `receiver_creator` | beta, alpha |
| Agent self-health | `healthcheckv2extension` component status, reported in Landfall's heartbeat | alpha |
| Fleet management, optional | `opampextension` for a customer's own OpAMP server | alpha |

The heartbeat to Landfall stays Landfall's own, because OpAMP has no maintained Node.js server and the server
side stays TypeScript (research R3).

Discovered endpoints also feed involvement: a discovered Service or database is matched against offered hints
like any other object.

### The agent (repository `landfall-cluster-agent`)

**Build**

- OCB v0.162 (2026-09-28), starting from the upstream `otelcol-k8s` manifest.
- Upstream components: `k8sclusterreceiver`, `k8sobjectsreceiver`, `kubeletstatsreceiver` (node component),
  `k8sattributesprocessor`, `memorylimiterprocessor` (required), `otlpreceiver`, `otlpexporter`,
  `healthcheckextension`, and an optional `opampextension`.
- Landfall components: the `landfall` extension (buffer, protocol, query package) and the `landfallbuffer`
  exporter.

**Operations** (closed list, each with row, point and byte caps)

| Operation | Kind | From |
|---|---|---|
| `k8s.workloads.status` | changes | Deployments, StatefulSets, DaemonSets, Jobs: replicas, conditions, restarts |
| `k8s.events` | changes | Kubernetes events (`events.k8s.io`), live and from the buffer |
| `k8s.rollouts` | changes | ReplicaSet revisions with images and times, Deployment conditions |
| `k8s.changes` | changes | object spec changes seen by the informers inside the buffer window |
| `k8s.topology` | changes, `toGraph` | Deployment to ReplicaSet to Pods to Nodes, Service to EndpointSlices |
| `k8s.pods.resources` | metrics | metrics.k8s.io now, the buffer for history |
| `k8s.nodes.resources` | metrics | the same for nodes, plus conditions and pressure |
| `k8s.restarts` | metrics | container restart counts over time |
| `k8s.logs` | logs | `pods/log`, only when enabled at install |

**What is stripped before anything leaves**

- Every object loses `managedFields` and the `kubectl.kubernetes.io/last-applied-configuration` annotation.
  The informers do this at cache time with `SetTransform`, which also saves memory.
- Every container loses its `env[].value`. `valueFrom` references are kept, since they are names, not values.
- Annotations are dropped except an allow-list: `deployment.kubernetes.io/revision` and
  `kubernetes.io/change-cause`.
- Then gitleaks rules run over every string, loaded from the same vendored `libs/edge-redaction/rules/
  gitleaks.toml`, with a CI check that the two copies match.

**Helm chart**

RBAC, written out:

| ClusterRole | Group | Resources | Verbs |
|---|---|---|---|
| Main | core | nodes, pods, namespaces, events, services, endpoints, replicationcontrollers, resourcequotas, persistentvolumes, persistentvolumeclaims | `get`, `list`, `watch` |
| Main | `apps` | deployments, replicasets, statefulsets, daemonsets | `get`, `list`, `watch` |
| Main | `batch` | jobs, cronjobs | `get`, `list`, `watch` |
| Main | `autoscaling` | horizontalpodautoscalers | `get`, `list`, `watch` |
| Main | `policy` | poddisruptionbudgets | `get`, `list`, `watch` |
| Main | `discovery.k8s.io` | endpointslices | `get`, `list`, `watch` |
| Main | `events.k8s.io` | events | `get`, `list`, `watch` |
| Main | `metrics.k8s.io` | nodes, pods | `get`, `list` |
| Node component only | core | `nodes/stats` | `get` |
| Second, when `logs.enabled=true` | core | `pods/log` | `get` |

The chart grants nothing on Secrets or ConfigMaps.

Pod security: non-root, a read-only root filesystem, all capabilities dropped, seccomp RuntimeDefault.

Memory: a chart value with a sizing table, with the memory limiter set below it.

| Cluster | Memory limit |
|---|---|
| Up to 50 nodes | 128 MiB |
| Up to 250 nodes | 384 MiB |
| Up to 1,000 nodes | 1 GiB |

Network: an optional NetworkPolicy that takes a CIDR list, since a NetworkPolicy cannot name a domain. For a
domain-based rule, Cilium `toFQDNs` is documented. `https_proxy` is supported.

Token: comes from a Secret.

Local development: `landfall.insecure=true` allows `http://`, and only a dev build of the agent accepts it.

**Release**: multi-arch image on GHCR, cosign keyless signature, SBOM, and the chart as an OCI artifact.

### What leaves the cluster, and when

| Situation | What is sent |
|---|---|
| Idle | heartbeats (counts, versions, agent health) and empty polls |
| An offer matches | the matched object kinds and names, which are the first workload data to leave, including on a false match |
| Involved, a query arrives | that query's bounded, stripped, redacted result |
| Opt-in triggering | one trigger per critical condition |
| The customer adds an OTLP exporter of their own | whatever they configure, to their own backend, never to Landfall |

## Constitution check

| Principle | How |
|---|---|
| Suggest only | read-only RBAC, written out; a closed operation list; SC-007 penetration-tests both |
| Tenant isolation | a SECURITY DEFINER token resolver bound to one connection; every server read in `withTenant`; offers from the token's tenant only; opaque incident refs; matches checked against offers |
| Buy over build | Collector receivers, Redis lists, gitleaks, OrbStack, kind, kwok; R1 to R8 record the alternatives |
| N-up safe | jobs in Redis, results by key and channel, the sweep under a lock, involvement deduplicated by re-read |
| Event-sourced truth | involvement, queries and triggers are timeline events; liveness is operational state |
| Integration DoD (five items) | docs with screenshots, signal catalog access, triggering, architecture page, local runnability on OrbStack |
| Go | decision 1 above |

## Phases

Involvement comes before queries, so "nothing leaves unless the cluster is involved" holds from the first
query.

| Phase | Delivers | Local proof |
|---|---|---|
| 0. Decisions | the amendment, the repository, names | none |
| 1. Connected | token table and resolver, register, heartbeat, empty poll, deregister, liveness states, Integrations card and wizard; the agent as an OCB build with only the extension; a minimal chart | `orb start k8s`; the chart pointed at `http://host.docker.internal:3002` with `landfall.insecure=true`; Connected in under 60 s; Unreachable in under 120 s after scaling the agent to zero; Uninstalled after `helm uninstall` |
| 2. Involvement | hints persisted on triggers, offers, versioning, opaque refs, matching in the agent, server-side match checks, `cluster.involved`, the by-hand route, the room card | an Alertmanager alert naming `checkout-api` involves the cluster within 30 s; an unrelated alert does not; a forged match is refused |
| 3. Queries | job lists, the relay port in both processes, the `kubernetes` source with the involvement rule, the operations, stripping and redaction | Beacon answers the CrashLoopBackOff scenario (a bad ConfigMap rollout on `checkout-api`); a query in an uninvolved room is refused |
| 4. History | the buffer in the extension fed by `k8s_cluster` and `k8sobjects`, history operations, the optional node DaemonSet | questions about the 40 minutes before the alert; memory under the sized limit with `kwok` simulating 1,000 nodes |
| 5. Logs, triggering, docs | opt-in logs, opt-in triggering, docs pages with screenshots, the architecture page, the snapshot feature's coverage rule, a Demo sandbox scenario | screenshots from the local stack |
| 6. Release hardening | signatures, SBOM, upgrade with the minimum version, a Landfall-down chaos test, an RBAC penetration test | `kind` multi-node in the agent repository's CI |

## Testing

- **Monorepo**:
  - unit tests for the token, protocol, offers, match checks and relay;
  - Testcontainers integration tests with a TypeScript fake agent (register, heartbeat, poll, a match,
    including a forged one, answering a job), with the token resolver exercised on a `landfall_app`
    connection;
  - a test that a room with an involved cluster still lists its other sources (the M1 regression).
- **Agent repository**:
  - Go unit tests per operation against client-go fake clients;
  - a stripping fixture with `last-applied-configuration`, `env` values and annotations;
  - e2e on `kind` with a mock Landfall;
  - an RBAC test that every forbidden verb fails.
- **The operator's Mac**: OrbStack Kubernetes plus the local Landfall stack, end to end.

## Risks

- **A compromised agent** can still report matches for hints it was genuinely offered. The blast radius is
  incidents whose own hints name that cluster's workloads, it is visible as "may be involved", and a person
  can remove it.
- **Capacity**: one agent is about 4.4 requests a minute, so about 70 clusters behind one egress IP before
  the API's own per-IP limit. Revisit when a customer has more.
- **False involvement** on common names: exact match on full names, a short stop-list, dismiss.
- **metrics-server missing**: current resource numbers come from the node component, or are marked
  unavailable.
- **The `kube-system` UID** changes when a cluster is rebuilt or restored with Velero; an administrator
  re-binds it (story 1.3).
- **The Caddyfile change** needs a targeted apply. The redeploy plan is drifted; use the documented recipe
  that changes only what is named.

## Out of scope

One cluster belongs to one organization; managed-service providers serving many customers from one cluster
are out of scope. Air-gapped clusters. Any write to a cluster.
