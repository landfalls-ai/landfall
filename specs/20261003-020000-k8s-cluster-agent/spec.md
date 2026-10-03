# Feature Specification: Landfall cluster agent for Kubernetes

**Feature directory**: `specs/20261003-020000-k8s-cluster-agent`
**Created**: 2026-10-03
**Status**: Draft, awaiting the senior design review
**Input**: Operator, 2026-10-03: "Some kind of Kubernetes agent that can be installed into a cluster. It does
not send information back, only when it recognizes that there is an investigation and the related cluster
may be involved. This agent will be able to pull information. It should have a pull polling health check so
that the organization will know that it is connected, just like every other integration. It should be like a
Datadog agent basically, which is OpenTelemetry with an extension. It should know to monitor the cluster from
within the cluster and provide metrics about it. We can run a lean version of Kubernetes locally in order to
check it, because I do not want to initiate an EKS cluster."

## Why

Incidents happen in clusters Landfall cannot see: there is no Kubernetes integration, and a cluster's API
server is rarely reachable from the internet. A responder's own agent can read it through their kubeconfig,
but then the room depends on that one laptop. A small agent inside the cluster, dialling out only, gives the
room a live, read-only view of the cluster for exactly the incidents that need it, and nothing otherwise.

Positioning (pitch/): shared context for live incidents, suggest only. The agent reads; it never changes the
cluster.

## User Scenarios & Testing

### User Story 1: Install it and see it connected (P1)

An administrator adds "Kubernetes cluster" on the Integrations page, names it `prod-eu`, copies one `helm
install` command with a one-time token, and runs it.

**Independent test**: on a local single-node cluster, install the chart; within one minute the Integrations
page shows `prod-eu` connected with the agent and Kubernetes versions and the node count.

1. **Given** the command ran, **Then** within 60 seconds the connection shows Connected, agent version,
   Kubernetes version, node count and "last heard from 20 s ago".
2. **Given** the agent stops (uninstalled, cluster down, network cut), **Then** after 3 missed heartbeats
   (90 s) the connection shows Unreachable, and administrators are told once.
3. **Given** the token is copied into a second cluster, **Then** that second agent is refused and the page
   says the token is bound to another cluster.
4. **Given** an administrator revokes or rotates the token, **Then** the agent stops being accepted within
   one heartbeat and the page shows the new state.
5. **Given** the agent is idle (no investigation involves the cluster), **Then** nothing leaves the cluster
   except heartbeats, which carry only: cluster id, agent and Kubernetes versions, node count, agent health
   and resource use.

### User Story 2: The agent recognises that an investigation involves its cluster (P1)

An alert opens "checkout 5xx in eu-west, service checkout-api". The cluster `prod-eu` runs a Deployment
`checkout-api` in namespace `shop`.

**Independent test**: open an incident naming a workload that exists in the local cluster; the room shows
that `prod-eu` is involved and why; an incident naming nothing in the cluster leaves it uninvolved.

1. **Given** an open incident, **Then** Landfall offers its identifying hints (service names, namespaces,
   hostnames, image names, cluster names, labels from the alert) to every connected cluster agent of the
   organization.
2. **Given** the agent finds matching workloads locally, **Then** it reports only "involved", with the
   matching object kinds and names, and the room shows "Cluster prod-eu may be involved: Deployment
   shop/checkout-api" with a way to dismiss.
3. **Given** nothing matches, **Then** the agent reports nothing.
4. **Given** a person adds the cluster to the room by hand, or the alert names the cluster, **Then** it is
   involved without a match.
5. **Given** the incident is resolved, **Then** the cluster stops being in scope for it.

### User Story 3: Beacon and responders' agents pull from the cluster (P1)

**Independent test**: in a room where `prod-eu` is involved, ask Beacon why checkout restarts; Beacon queries
the cluster and answers with restart counts, recent events and the rollout history, and builds a chart.

1. **Given** an involved cluster, **Then** it appears in `get_signal_catalog` for that incident with its
   operations, and `query_signals` on it returns data within 15 seconds.
2. **Given** a cluster that is not involved in this incident, **Then** a query to it is refused with the
   reason, for Beacon and for every agent.
3. **Given** a query, **Then** the agent runs only operations from a fixed read-only list, and the room's
   timeline records who asked what and how much came back.
4. **Given** the operations list, **Then** it covers at least: workload status and restarts, pod phases,
   Kubernetes events, rollout history and recent image changes, node conditions and pressure, CPU and memory
   for nodes and pods (current and the last hour), the topology from Deployment to pods to nodes and from
   Service to endpoints, and container logs (off unless the administrator enabled logs).
5. **Given** a log or event text containing a secret-shaped string, **Then** it is redacted inside the
   cluster before it leaves.
6. **Given** a query for Secrets, an exec, a port-forward or any write, **Then** it is impossible: the agent
   has no such operation and no such permission.

### User Story 4: History, so "what happened 40 minutes ago" can be answered (P2)

1. **Given** the agent runs, **Then** it keeps the last hour (configurable, bounded in memory) of cluster
   metrics and events inside the cluster, so a question about the time before the incident opened can be
   answered once the cluster is involved.
2. **Given** the buffer is full, **Then** the oldest data is dropped and the agent never exceeds its memory
   limit.

### User Story 5: Optionally, the cluster can open an incident (P3)

1. **Given** an administrator enabled it (off by default), **When** the agent sees a critical condition
   (a node NotReady for 5 minutes, a Deployment unavailable, a CrashLoopBackOff wave above a threshold),
   **Then** it sends one trigger and Landfall opens an incident through the normal trigger pipeline,
   deduplicated like other alerts.

### Edge cases

- Landfall unreachable: the agent backs off, keeps its buffer within limits, and recovers without a restart.
- Many clusters per organization: hints are offered to all; only matching clusters report.
- Large clusters (1,000 nodes, 30,000 pods): the agent's local caches stay within its limits; a query result
  is capped and says when it was cut.
- An investigator's own agent shares a snapshot from a cluster that has no Landfall agent: feature
  `20261003-010000-snapshot-connect-suggestions` suggests installing the agent.
- Clusters behind a proxy: the chart accepts an HTTPS proxy.
- Air-gapped clusters: out of scope.
- One cluster belongs to one organization; a provider serving many customers from one cluster is out of scope.
- Several clusters in one organization: each is its own connection, with its own card when involved.

## Requirements

### Install, identity and health

- **FR-001**: An administrator creates a Kubernetes connection and gets a one-time install command with a
  per-cluster agent token; the token is stored only as a hash and is shown once.
- **FR-002**: The agent connects outbound only, over HTTPS to the Landfall API. No inbound port, no public
  endpoint in the cluster. Plain HTTP is accepted only by a development build with an explicit setting, for a
  local Landfall.
- **FR-002a**: Uninstalling deregisters the agent, so the page shows Uninstalled; removing the connection
  revokes its token. The server tells the agent the minimum version it accepts.
- **FR-003**: On first contact the token is bound to the cluster's identity (the `kube-system` namespace
  UID); another cluster presenting it is refused until an administrator re-binds it.
- **FR-004**: The agent sends a heartbeat every 30 seconds carrying only the fields in story 1.5.
- **FR-005**: The connection's state shows on the Integrations page with its last-heard time: Connected,
  Degraded (heartbeats arrive but the agent reports a problem such as dropped data or API errors), Unreachable
  (3 missed heartbeats), Uninstalled, Revoked.
- **FR-006**: Tokens can be rotated and revoked; a revoked token is refused at the next request.

### Involvement

- **FR-007**: For each open, non-demo incident, Landfall offers the agent the incident's structured hints
  only (entity ids and an allow-listed set of labels: cluster, namespace, pod, deployment, statefulset,
  daemonset, service, container, image, node), never titles or chat; the agent answers only when it matches
  something. A match report is itself the first cluster data to leave (the matched workload names).
- **FR-007a**: The server accepts a match only for a hint it offered, for an offer still current, and under a
  per-incident cap; anything else is refused and logged.
- **FR-008**: A cluster becomes involved in an incident when its agent reports an accepted match, when the
  alert names it, or when a person adds it; the room shows which and why ("may be involved" for a match)
  with event `cluster.involved`. Involvement gates the cluster only: every other source in the room stays
  as it is.
- **FR-009**: A person can remove a cluster from an incident's scope.
- **FR-010**: A cluster leaves an incident's scope when the incident is resolved.

### Queries

- **FR-011**: The cluster is a source in the existing signal catalog for incidents it is in scope for, with
  operations of kind metrics, logs, changes and topology, and nowhere else.
- **FR-012**: Queries travel to the agent over its outbound long-poll and results come back over HTTPS; a
  query times out after 15 seconds with a clear reason.
- **FR-013**: The agent executes only a closed list of read-only operations; anything else is refused by the
  agent, independently of the server.
- **FR-014**: The agent's Kubernetes permissions are read-only (`get`, `list`, `watch`), exclude Secrets,
  and logs are a separate opt-in permission.
- **FR-015**: Results are bounded (rows, points, bytes). Inside the cluster, before anything leaves, every
  object loses `managedFields` and the last-applied-configuration annotation, containers lose `env` values,
  annotations are dropped except an allow-list, and secret-shaped strings are redacted.
- **FR-016**: Every query is recorded in the incident's timeline with who asked, the operation and the
  result size, as other sources are.

### Monitoring from within

- **FR-016a**: The agent discovers the cluster's Services and databases with upstream OpenTelemetry discovery
  (`receiver_creator` and the Kubernetes observer) and checks discovered Services' health endpoints with the
  upstream HTTP check receiver; results stay in the buffer like everything else.
- **FR-017**: The agent is an OpenTelemetry Collector distribution built only from upstream components plus
  one Landfall exporter and one Landfall extension: it collects cluster metrics and events
  with standard Collector receivers and keeps them in a bounded local buffer, exporting nothing by default.
- **FR-018**: An optional per-node component collects node and pod resource metrics from the kubelet.
- **FR-019**: An administrator may additionally point the agent's standard OTLP exporter at their own
  backend; Landfall does not need it.

### Triggering, docs, delivery

- **FR-020**: Opt-in incident triggering through the existing trigger pipeline (story 5), off by default.
- **FR-021**: A docs page "Kubernetes" with annotated screenshots of install, Connected state, involvement and
  a query; a "Triggering Integrations" subsection; the Integrations Architecture page updated.
- **FR-022**: The agent image is published for amd64 and arm64, signed, with an SBOM; the Helm chart is
  published to a public registry; the source is public so customers can audit what runs in their cluster.
- **FR-023**: The whole flow is testable on a local single-node cluster with no cloud account.

## Key entities

- **Cluster connection**: an integration of type `kubernetes`: name, bound cluster UID, token hash, state,
  versions, node count, last heard.
- **Agent token**: per connection, hashed, rotatable, revocable.
- **Interest offer**: an open incident's hints as offered to agents.
- **Cluster involvement**: event `cluster.involved` (and `cluster.uninvolved`) with reason and matches.
- **Agent job**: one query in flight to one agent, short-lived, not stored beyond its timeline record.

## Success criteria

- **SC-001**: From `helm install` to Connected in under 60 seconds on a local cluster.
- **SC-002**: Unreachable shown within 120 seconds of the agent stopping.
- **SC-003**: While no incident involves the cluster, the only requests leaving it are heartbeats and polls;
  their request bodies total under 1 KB per minute (measured, headers excluded).
- **SC-004**: A matching incident marks the cluster involved within 30 seconds of the incident opening.
- **SC-005**: 95% of queries return within 5 seconds on a 50-node cluster; fewer than 1% time out.
- **SC-006**: The agent stays under 128 MiB memory and 100 millicores at idle on a 50-node test cluster, and
  under its sized limit (a chart value with a sizing table) on 1,000 simulated nodes.
- **SC-007**: A penetration test of the RBAC and the operation list finds no way to write to the cluster,
  read a Secret, exec or port-forward.
- **SC-008**: Beacon answers the local CrashLoopBackOff scenario with the cause in at least 8 of 10 runs.

## Assumptions

- Customers accept an outbound HTTPS connection from the cluster to `api.landfalls.ai`.
- An incident's hints going to the customer's own cluster are not a disclosure (it is their data).
- Kubernetes 1.28 or newer; metrics-server present for current CPU and memory (otherwise the node component).
- The CLI and Edge need no change: agents reach the cluster through the existing signal tools.
