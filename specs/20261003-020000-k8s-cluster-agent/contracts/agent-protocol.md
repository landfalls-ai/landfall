# Landfall Agent Protocol v1

The contract between the Landfall agent (repository `landfalls-ai/landfall-cluster-agent`, Go) and Landfall
(`apps/core-api`, TypeScript). Both sides are built and tested against this file. JSON over HTTPS. The agent
dials out only.

## Authentication

Every call carries `Authorization: Bearer <agent token>` and `X-Landfall-Connection: <connectionId>`.

- **Agent token**: `lfa_` followed by 40 base62 characters. Minted per connection by an organization
  administrator; stored by Landfall only as `sha256(token)` hex; shown once.
- The server resolves the token to `{tenantId, integrationId: 'kubernetes', connectionId}` through a SECURITY
  DEFINER function before any tenant scope. A revoked token, an unknown token, or a token whose
  `connectionId` differs from the header: `401 {"error":"unauthorized"}`, identical body for every case.
- During a rotation, the previous token stays valid until `previous_valid_until` (24 hours).
- `401` is reserved for a bad token. A call that needs the agent to register again is `409` (below).

## Status codes and retries

| Status | Meaning | The agent |
|---|---|---|
| `200` | success (every call, including `register`) | continues |
| `400` | the body is not the protocol (`{"message":"Validation failed","issues":[...]}`) | logs, does not retry the same body |
| `401` | `{"error":"unauthorized"}`: bad, unknown, revoked or wrong-connection token | stops, reports, waits for a new token |
| `409` | `register`: `bound-elsewhere`. `heartbeat` / `poll`: `{"error":"not-registered"}` (the token is not bound yet, an administrator re-bound it, or the agent deregistered) | registers again |
| `410` | `results`: the job's deadline passed, or the job is unknown or another connection's | drops the result |
| `426` | `register`: `agent-too-old` | stops, reports |
| `429`, `502`, `503`, `504`, connection reset | a dropped call | retries after a 1 to 5 second jitter, honouring `Retry-After` |

Every response carries a standard `Date` header. The agent reads `deadlineAt` against the server
clock from it.

## Base path

`{LANDFALL_API}/agents/v1` (for example `https://api.landfalls.ai/agents/v1`). Locally
`http://localhost:3002/agents/v1`; plain HTTP is refused by a release build of the agent.

## Calls

### POST /agents/v1/register

Sent once at start and again after any `409`. Binds the token to the cluster on first use.

```json
{
  "agent": { "version": "0.1.0", "build": "release" },
  "identity": { "kind": "cluster", "clusterUid": "<kube-system namespace uid>", "clusterName": "prod-eu" },
  "kubernetes": { "version": "v1.31.4+k3s1", "nodeCount": 3 },
  "modules": [
    {
      "name": "kubernetes",
      "capabilities": {
        "operations": [ { "id": "k8s.workloads.status", "kind": "changes", "description": "...", "params": { } } ],
        "logs": false, "nodeComponent": false
      }
    }
  ]
}
```

`identity.kind` is `cluster` (bound by `clusterUid`) or `container` (bound by `agentId`, a UUID the agent
generates once and persists). Each `operations[]` entry is `{ id, kind, description, params }` with `params`
a map of parameter name to hint. The server reads only `id`: it advertises its own descriptor for each id
on its closed list (the table below) and ignores any other id. Responses:

- `200 {"connectionId":"...","heartbeatSeconds":30,"pollSeconds":25,"minAgentVersion":"0.1.0","config":{}}`
- `409 {"error":"bound-elsewhere","boundTo":"<first 8 chars of the bound uid>"}` when the token is bound to
  another identity; an administrator re-binds it in Landfall.
- `426 {"error":"agent-too-old","minAgentVersion":"..."}`.

### POST /agents/v1/heartbeat (every `heartbeatSeconds`)

```json
{
  "health": { "status": "ok" | "degraded", "reason": "optional short text" },
  "kubernetes": { "nodeCount": 3 },
  "resources": { "memoryBytes": 52428800, "cpuMillicores": 12, "bufferFillRatio": 0.1 },
  "modules": [ { "name": "kubernetes", "targets": [ { "id": "cluster", "state": "connected", "reason": null } ] } ]
}
```

`200 {"configVersion":1}`. Heartbeats carry counts and health only, never workload data.
`modules[].targets[].state` is `connected`, `degraded` or `unreachable`; `reason` may be `null`, as may
`health.reason`.

**Uninstall.** `helm uninstall` sends one extra `register` just before `deregister` (the pre-delete hook
rolls the Deployment). A `deregister` is final: the connection shows Uninstalled whatever arrived
seconds before it, and a `heartbeat` or `poll` after it is `409 not-registered`. A `register` after an
uninstall is a fresh install (the token's binding to the cluster is kept).

### POST /agents/v1/poll (held up to `pollSeconds`)

```json
{ "offerVersion": 0, "inFlight": ["<jobId>"] }
```

`200`, returned as soon as there is work or after `pollSeconds` with empty arrays:

```json
{
  "offerVersion": 7,
  "offersFull": false,
  "offers": [ { "incidentRef": "a1b2c3d4e5f6a7b8", "hints": [ { "kind": "service", "value": "checkout-api" } ] } ],
  "withdrawn": [ "incidentRef of a resolved incident" ],
  "jobs": [
    { "jobId": "uuid", "incidentRef": "a1b2...", "operation": "k8s.events", "params": { }, "deadlineAt": "2026-10-03T12:00:15Z" }
  ]
}
```

A dropped poll (connection reset, 502, 503) is a reconnect after a 1 to 5 second jitter, never an error state.
`offersFull: true` means the agent must replace its whole offer set.

Hint kinds offered (allow-list): `cluster`, `namespace`, `pod`, `deployment`, `statefulset`, `daemonset`,
`service`, `container`, `image`, `node`, `DBInstanceIdentifier`, `database_host`.

### POST /agents/v1/matches

```json
{
  "offerVersion": 7,
  "incidentRef": "a1b2c3d4e5f6a7b8",
  "matches": [ { "hint": { "kind": "service", "value": "checkout-api" }, "kind": "Deployment", "namespace": "shop", "name": "checkout-api" } ]
}
```

`200 {"accepted":[0],"refused":[{"index":1,"reason":"not-offered"}]}`. The server accepts a match only for a
hint it offered to this connection for that `incidentRef`, while the offer is current, under 20 matches per
incident and connection.

### POST /agents/v1/results/{jobId}

A Landfall Source Protocol `RawResult` (`libs/signals/src/protocol/schema.ts`):

```json
{ "source": "kubernetes", "operation": "k8s.events", "params": { }, "fetchedAt": "...", "raw": { }, "partial": false }
```

or, on failure, `{ "source": "kubernetes", "operation": "...", "params": {}, "fetchedAt": "...", "raw": null,
"partial": true, "error": { "code": "...", "message": "..." } }`. `partial` is always present.

| `error.code` | When |
|---|---|
| `forbidden` | an operation outside the list, `k8s.logs` while logs are off, or an RBAC refusal |
| `not-found` | the object or API is absent (e.g. `k8s.resources` without metrics-server) |
| `timeout` | the cluster did not answer within the job's deadline |
| `invalid-params` | the params do not fit the operation |
| `internal` | anything else; an agent may also send bad params as `internal` with a message starting `invalid params:` |

The server accepts the error object and maps it to the Source Protocol's error string,
`"<code>: <message>"`, with `partial: true`, before the result reaches the agent in the room. An
unknown code is read as `internal`.

`200 {"ok":true}` (a repeat for an already-answered job is also `200` and changes nothing); `410` when
the job's deadline passed, or the job is unknown or another connection's (the agent drops it). Body
limit 4 MiB.

### POST /agents/v1/deregister

`{"reason":"uninstall"}` on SIGTERM when the Helm release is deleted (the chart sets `LANDFALL_DEREGISTER_ON_EXIT`
from a pre-delete hook). `200`. The connection shows Uninstalled.

## Operations (Kubernetes module, v1)

Each result's `raw` is a bounded object; every object passes through stripping (no `managedFields`, no
`kubectl.kubernetes.io/last-applied-configuration`, no `env[].value`, annotations only
`deployment.kubernetes.io/revision` and `kubernetes.io/change-cause`) and secret redaction before it is sent.

| id | kind | params | raw |
|---|---|---|---|
| `k8s.workloads.status` | changes | `namespace?`, `name?` | `{ workloads: [ { kind, namespace, name, replicas, ready, updated, available, conditions[], restarts, images[] } ] }` max 200 |
| `k8s.events` | changes | `namespace?`, `involvedObject?`, `sinceSeconds` (default 3600) | `{ events: [ { at, type, reason, message, object: { kind, namespace, name }, count } ] }` max 500, newest first |
| `k8s.rollouts` | changes | `namespace`, `deployment` | `{ revisions: [ { revision, at, images[], replicas, changeCause } ] }` max 20 |
| `k8s.pods` | changes | `namespace?`, `selector?` | `{ pods: [ { namespace, name, phase, node, restarts, lastTerminationReason, ready, startedAt } ] }` max 500 |
| `k8s.topology` | changes | `namespace?` | `{ nodes: [ { id, kind, label } ], edges: [ { from, to, relation } ] }` max 300 nodes |
| `k8s.resources` | metrics | `namespace?`, `kind: pods | nodes` | `{ items: [ { kind, namespace?, name, cpuMillicores, memoryBytes } ] }` busiest first, from metrics.k8s.io; `error.code: not-found` when metrics-server is absent |
| `k8s.logs` | logs | `namespace`, `pod`, `container?`, `tailLines` (max 500), `sinceSeconds?` | `{ lines: [ { at, line } ] }`; only when `logs: true` in capabilities |

Every `at` is RFC 3339 UTC. `k8s.pods[].ready` is a boolean.

## States shown in Landfall

`connected` (heartbeat within 90 s, health ok), `degraded` (heartbeat within 90 s, health degraded),
`unreachable` (no heartbeat for 90 s), `uninstalled` (deregistered), `revoked` (token revoked), `never`
(no register yet).
