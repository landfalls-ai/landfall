# Milestone 1, verified locally (2026-10-03)

A real run of the agent against a local core-api, with no AWS account and no EKS bill. The
cluster is MiniStack's emulated EKS (a real k3s v1.31.4 inside Docker), the agent is the
`landfall-cluster-agent` dev image loaded into it, and core-api runs from this branch on
port 3022. The org is the local investigation harness org.

## What was checked

| Check | Result |
| --- | --- |
| Agent registers and the Integrations card reads Connected, with agent and Kubernetes versions and node count | Pass, 3 s after install |
| An incident the cluster is not part of cannot read it | Pass, `cluster-not-involved`, with or without a connection id |
| A person adds the cluster to the room | Pass, `cluster.involved` row credited to that person |
| `k8s.pods`, `k8s.workloads.status`, `k8s.events` against a crash-looping Deployment | Pass, 27 to 70 ms each, real restart counts and BackOff events |
| `k8s.logs` while logs are off | Refused, as designed |
| Agent scaled to zero | Unreachable after about 90 s; a query answers `agent-not-connected` |
| Agent pointed at a dead address | Fixed in the agent: it now warns with the address and the retry wait from the second failed register (it logged only at debug before) |
| Helm release deleted | Uninstalled within 10 s (the agent deregisters on shutdown) |
| Reinstall with the same token | Connected again, same cluster binding |

The earlier `unknown-source` refusal was the test addressing the source as
`kubernetes:orbstack`. The source is `kubernetes`, and the cluster is the `connectionId` in
the invoke body.

## Screenshots

`screenshots/01` to `05`: the connected card, the room row, the raw query answers, the
unreachable card and the uninstalled card. They were taken after the polish pass that moved
the pane and the room card onto the shared detail-pane markup and design-system buttons.

## Not covered here

- Beacon itself driving these queries (local Ollama was not running).
- Widgets reading a cluster: refused, because a widget read carries no incident. Deferred.
- The catalog listing for this org, which fails on an unrelated broken local AWS connection.
- Every heartbeat and poll writes an audit row. Whether to exempt them is an open decision.
- The provider tile in the grid says Configured even while a cluster is unreachable.
