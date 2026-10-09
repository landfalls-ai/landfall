# Tasks: Landfall cluster agent, milestone 1

Milestone 1 = "installed, connected, and queryable for an incident a person involved it in". Offers and
automatic matching (plan Phase 2) follow in milestone 2; the MySQL module in milestone 3. Contract:
`contracts/agent-protocol.md`.

## Server (this repository)

- [ ] S1 Migration 0071 `cluster_agents`: table `integration_agent_tokens` (RLS, `tenant_id`, `integration_id`,
  `connection_id`, `token_hash`, `last_four`, `previous_hash`, `previous_valid_until`, `bound_identity`,
  `created_by`, `created_at`, `last_used_at`, `revoked_at`); SECURITY DEFINER `landfall_resolve_agent_token(hash)`
  returning `tenant_id, integration_id, connection_id, token_id`; `integration_configs` columns
  `last_seen_at timestamptz`, `agent_state text`, `agent_meta jsonb`.
- [ ] S2 `kubernetes` integration provider in `libs/integrations` (config: `clusterName`; `verify` reads
  last-seen, never probes); wizard copy; Edge allowlist rows for new `libs/org-ui/src/api` exports.
- [ ] S3 Token service and routes: `POST /o/:slug/integrations/kubernetes/connections/:connectionId/agent-token`
  (admin; mints or rotates; returns the token once and the `helm install` command), `DELETE` (revoke),
  `POST .../rebind` (clear `bound_identity`).
- [ ] S4 `AgentProtocolController` at `/agents/v1/*` in the `trigger-ingest` process: token guard (uniform 401),
  register (binding, 409, 426), heartbeat, poll (held up to 25 s, woken by pub/sub), results (410 after deadline,
  4 MiB), deregister. Caddyfile `handle /agents/*` above the default handle.
- [ ] S5 Liveness: last-seen in Redis, persisted on state change and at most every 5 minutes; sweep job
  (`sweeps` role) sets `unreachable` after 90 s and notifies administrators once; the Integrations card shows
  the six states and the agent and Kubernetes versions.
- [ ] S6 Jobs and relay: per-connection Redis list with `deadlineAt` and TTL, results stored under a short-TTL
  key and published on `agent-result:<jobId>`; `agentRelay` port in `FactoryDeps`, bound in core-api and the
  background-worker.
- [ ] S7 `kubernetes` `SourcePluginFactory` (`libs/signals/src/plugins/kubernetes/`) on the relay; operations from
  the registered capabilities; `toSeries` for `k8s.resources`, `toEntries` for `k8s.logs` and `k8s.events`;
  registered in `default-factories.ts`.
- [ ] S8 Involvement gate: `requiresInvolvement` on the factory; `incidentCatalog`, `checkIncidentRead`, the
  invoke route and `querySignals` refuse a `kubernetes` source for an incident without an open
  `cluster.involved` (`cluster-not-involved`); attachments untouched; a test that the room's other sources stay.
- [ ] S9 Events and routes: `cluster.involved` (server-only, reasons `person` now and `match` later) and
  `cluster.uninvolved` (human-only); `POST /o/:slug/incidents/:id/clusters/:connectionId/involve` and
  `.../uninvolve`; payload schemas; a room card "Cluster prod-eu is part of this investigation" with Remove.
- [ ] S10 Tests: unit tests for each piece; a Testcontainers integration test with a TypeScript fake agent
  (register, heartbeat, poll, a job answered, 401s, 409 binding, involvement gate) including the token
  resolver on a `landfall_app` connection; `incidentCatalog` regression test.

## Agent (repository `landfalls-ai/landfall-cluster-agent`, Go)

- [ ] G1 Repository: Go module `github.com/landfalls-ai/landfall-cluster-agent`, OCB builder manifest
  (collector v0.162) with upstream `k8sclusterreceiver`, `k8sobjectsreceiver`, `k8sattributesprocessor`,
  `memorylimiterprocessor`, `healthcheckv2extension`, and the Landfall components; Makefile; README.
- [ ] G2 `extension/landfallextension`: register, heartbeat, poll loop, job runner with the closed operation list,
  results, deregister on exit; identity from the `kube-system` UID; jittered reconnect.
- [ ] G3 `internal/k8sops`: the seven operations over client-go with informers, caps, stripping and redaction
  (gitleaks rules from the vendored `gitleaks.toml`); unit tests with fake clients and a stripping fixture.
- [ ] G4 `exporter/landfallbufferexporter`: finds the extension at `Start` and pushes metrics and logs into its
  bounded buffer (used by later milestones; v1 may keep it empty).
- [ ] G5 Container image (distroless, multi-arch amd64 and arm64) and Helm chart `charts/landfall-agent`:
  ServiceAccount, the read-only ClusterRole written out, optional logs ClusterRole, Deployment with pod
  security, Secret for the token, values for API URL and connection id, pre-delete hook.
- [ ] G6 Tests: `go test ./...`; an e2e script that runs the chart on OrbStack Kubernetes or kind against a mock
  Landfall server implementing this contract.

## Together

- [ ] T1 Local end to end: core-api from this branch on port 3002, OrbStack Kubernetes, `helm install` with a
  minted token pointed at `http://host.docker.internal:3002` (dev build), Connected in under 60 s, a person
  involves the cluster in an incident, Beacon queries `k8s.events` and `k8s.workloads.status`, Unreachable after
  scaling the agent to zero, Uninstalled after `helm uninstall`.
- [ ] T2 Constitution MINOR amendment (Go for a customer-installed CNCF distribution).
