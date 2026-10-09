# Research: Landfall cluster agent

Each decision records what was evaluated, as the constitution requires before building anything
infrastructure-shaped (v2.2.1, buy over build).

## R1. What the agent is built from

**Decision**: an OpenTelemetry Collector distribution built with the Collector Builder (OCB v0.162,
2026-09-28), starting from the upstream `otelcol-k8s` manifest, plus two Landfall components: the `landfall`
extension, which owns the bounded buffer, the protocol and a Go query package over client-go, and the
`landfallbuffer` exporter, which finds the extension at `Start` and pushes pipeline data into it (pipeline
data flows one way; this is the storage-extension pattern).

**Why**: the operator asked for "a Datadog agent, OpenTelemetry with an extension". The Collector already
solves in-cluster collection (`k8s_cluster`, `k8sobjects`, `kubeletstats`, `k8sattributes` receivers and
processors, `memory_limiter`), is CNCF, and is what customers already trust in clusters. A customer can also
point its standard OTLP exporter at their own backend.

**Alternatives**: a plain Go program with client-go only (smaller, but rebuilds what the Collector's
receivers do and loses the OTLP ecosystem); the Datadog Agent or Grafana Alloy as a base (vendor-owned, large,
licences and release cadence not ours); a Node agent (no client-go equivalent of the same maturity, larger
image, and the Collector ecosystem is Go).

**Constitution**: Go is permitted only for a profiled hot path or a distributed CLI (constitution :469-473).
A Collector distribution is neither as written. This plan proposes a MINOR amendment adding a third case:
"an agent a customer installs into their own infrastructure, built as a distribution of a CNCF project in
that project's language", with the same distribution rationale as the CLI (its own public repository,
:433-443). **Operator decision required before Phase 1.**

**Revision (operator, 2026-10-03): upstream first.** Collection is done only by upstream components:
`receiver_creator` with `k8s_observer` for discovery, `httpcheckreceiver` for services' health checks,
`prometheusreceiver`, `mysqlreceiver`, `sqlqueryreceiver`, `k8sclusterreceiver`, `k8sobjectsreceiver`,
`kubeletstatsreceiver`. The Landfall exporter and the Landfall extension are the only custom code.

## R2. Where the code lives

**Decision**: a new public repository `landfalls-ai/landfall-cluster-agent` (Go: OCB manifest, the three
components, the Helm chart, release workflow). The server side lives in this monorepo.

**Why**: customers audit what runs in their cluster, the image and chart are distributed artifacts, and Go
does not belong in the pnpm/Nx workspace. Same rhythm as the CLI: server change on `dev` first, then the agent
repository. Monorepo tests use a TypeScript fake agent that speaks the protocol, so no Go is needed here.

## R3. The channel between agent and Landfall

**Decision**: a small JSON-over-HTTPS protocol, outbound from the agent only, "Landfall Agent Protocol v1":
`register`, `heartbeat`, `poll` (long-poll, held up to 25 s, returns interest offers, jobs and config) and
`result`. Query payloads reuse the Landfall Source Protocol schemas (`libs/signals/src/protocol/schema.ts`:
`InvokeRequest`, `RawResult`, `OperationDescriptor`, `kind`), so the agent is a remote source whose transport
is reversed.

**Alternatives evaluated**:

| Option | Verdict |
|---|---|
| OpAMP (CNCF, `opampextension`, HTTP polling transport) | Right for health and remote config, and its custom messages could carry queries, but the spec is Beta, there is no maintained Node server, and implementing its protobuf server in NestJS is building. Kept as an option: the chart can enable the upstream `opampextension` for customers who run their own OpAMP server. |
| WebSocket to the existing realtime gateway | Works outbound, but long-lived sockets through corporate proxies fail more often than long-poll, and the gateway is sized for browsers. Revisit if latency matters. |
| gRPC bidirectional stream | Best latency, worst behaviour through proxies and Caddy; rejected for v1. |
| Landfall calls the cluster (existing remote source, `HttpSourceClient`) | Requires an inbound endpoint in the cluster; the operator ruled it out. |

## R4. Work queue for jobs to agents

**Decision (revised by the review)**: one Redis list per connection with a TTL, an absolute `deadlineAt` on
every job, and a `PubSub` wake for held polls. There is exactly one agent per connection, so consumer groups
and redelivery solve a problem this design does not have (and must never redeliver a job past its
deadline). Results are stored under a short-TTL key and published on `agent-result:<jobId>`, so any process
can hand a result to any waiting caller (N-up safe), and a caller recycled by a deploy can still read it.
Redis Streams were the first choice and are kept as the upgrade if several agents per cluster ever share work.

**Alternatives**: NATS JetStream through the existing `EventBus` (durable, but per-connection subjects and
leasing for a request/response with a 15 s deadline are awkward and add load to the bus the timeline uses);
Postgres `SELECT ... FOR UPDATE SKIP LOCKED` (durable but a write per job and polling); BullMQ (a library on
Redis Streams, heavier than needed for one queue shape).

## R5. Agent identity and credentials

**Decision**: a new per-connection agent token, shaped like `ApiKey` (SHA-256 at rest, prefix, last four,
`lastUsedAt`, `revokedAt`) but keyed to the connection, resolved by a SECURITY DEFINER function shaped like
`landfall_resolve_org_by_ingest_token`, with a rotation overlap (`previous_hash` valid for 24 h, the
`previous_hash` plus `previous_valid_until`; unlike `McpGrant.previousRefreshHash`, which exists to detect
reuse and revoke, both hashes are accepted during the overlap). Bound to the cluster's `kube-system` namespace UID on first
`register`.

**Alternatives**: the org ingest token (one per org, any agent could impersonate any other, no overlap on
rotation); a user API key (dies when the user leaves); mTLS client certificates (strong, but issuing and
rotating them is a PKI we would build; possible later).

## R6. Telling the agent that an incident involves its cluster

**Decision**: interest offers. Each poll response carries the organization's open, non-demo incidents as
`{incidentRef, hints}` (opaque per-connection ref, entity ids and labels, cluster, namespace, service,
workload and image names from the trigger, and context a person attached). The agent matches hints against
its own informer caches by exact name and reports only matches. Nothing about the cluster's workloads leaves
it unless something matches.

**Alternatives**: the agent uploads an inventory of names so Landfall matches (simpler matching, but sends
cluster data while no investigation exists, which the operator ruled out); Beacon asks every cluster (sends
queries to uninvolved clusters and costs latency).

**Risk**: false positives on common names; exact full-name match only, a short stop-list, and a person can
dismiss the involvement.

## R7. Local testing without a cloud cluster

**Decision**: OrbStack's built-in single-node Kubernetes (already installed on the operator's Mac, started
with `orb start k8s`; locally built images are usable without a registry; services reachable from the Mac)
for day-to-day work, `kind` on the same Docker engine for multi-node and DaemonSet tests, and `kwok`
(kubernetes-sigs, simulated nodes and pods) for the 1,000-node scale target without real nodes. The agent
repository's CI runs `kind` on a hosted Linux runner. No EKS.

## R8. Secrets in logs and events

**Decision**: redact inside the cluster with gitleaks' own Go detection rules, the same rule set that
`libs/edge-redaction/src/gitleaks.generated.ts` is generated from, so both sides agree. Secrets objects are
never readable (no RBAC), environment variable values are stripped from any object summary.
