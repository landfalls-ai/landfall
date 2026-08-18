# CXI: a driver interface for context sharing (the Kubernetes CSI pattern, applied)

**This is the original design proposal, written before any of it was built. CXI-1 and CXI-2 have since shipped, and shipped smaller and different in specific ways than proposed here — see `cxi-as-built.md` in this same directory for the current, code-verified reference (exact interfaces, the two drivers' actual mechanics, the real gRPC bug found and fixed, what's deployed where, and a full drift table against this document). Keep reading this one for the CSI analogy and the buy-vs-build case (§§1–2); for anything else, treat `cxi-as-built.md` as authoritative.**

Date: 2026-08-15. Companion to `context-sharing-architecture.md` (the "context frame" plan). This document answers one question: can Landfall abstract its context-sharing mechanism the way Kubernetes abstracts storage, so the application asks for "context" and a pluggable driver decides how it is stored, indexed, streamed and served, and so the same mechanism can be used by other products?

Short answer: yes, and Kubernetes already worked out most of the hard rules. The trick is to copy the *shape* of CSI (a thin, capability-negotiated, idempotent driver contract with policy kept out of it and a conformance suite next to it), not its storage semantics.

## 1. How Kubernetes does it, and which parts matter

Kubernetes storage has three layers, and CSI is only the bottom one:

| Layer | Kubernetes object | Owner | What it decides |
|---|---|---|---|
| Request | `PersistentVolumeClaim` | application | "I need 20 GiB, RWO, class `fast`" |
| Policy | `StorageClass` (`provisioner: ebs.csi.aws.com`, `parameters`, `reclaimPolicy`, `volumeBindingMode`) | cluster admin | which driver, with which knobs |
| Mechanics | CSI driver (`Identity`, `Controller`, `Node` gRPC services) | vendor | how a volume is created, attached, mounted |

What the CSI spec itself gets right (from `container-storage-interface/spec`):

- **Policy is out of the interface.** "A first class message structure/field to represent 'grades of storage' (aka 'storage class')" is an explicit non-goal. So is protocol-level auth. The orchestrator owns those.
- **Responsibilities are split cleanly.** The orchestrator "is responsible for ensuring that there is no more than one call in-flight per volume"; the plugin must be idempotent so "a retried call with the same fields continues where it left off". Timeouts and retries are the caller's; there is no negotiation.
- **Capabilities are negotiated, not assumed.** `GetPluginCapabilities` / `ControllerGetCapabilities` / `NodeGetCapabilities`; an unsupported RPC returns `UNIMPLEMENTED` and the caller "MUST NOT retry" but may re-discover capabilities.
- **Three services, placed where they belong.** `Identity` (info, capabilities, `Probe` health), `Controller` (provision/attach, "MAY be run anywhere"), `Node` (stage/publish, "MUST be run on the Node whereupon a volume will be published").
- **Uniform errors and limits.** gRPC canonical codes with prescribed recovery behaviour, 128-byte strings, 4 KiB maps, secrets as a string map passed per RPC and never logged.
- **Sidecars keep drivers orchestrator-agnostic.** `external-provisioner`, `external-attacher`, `node-driver-registrar`, `livenessprobe` translate Kubernetes objects into CSI calls; the driver never imports Kubernetes.
- **Conformance is a shipped artifact.** `csi-sanity` runs against any driver socket; you cannot claim compliance without passing it.
- **Migration was staged.** In-tree cloud provisioners were kept, then shimmed to CSI drivers ("CSI migration"), then removed.

Sources: [CSI spec](https://github.com/container-storage-interface/spec/blob/master/spec.md), [Portworx CSI guide](https://portworx.com/knowledge-hub/a-complete-guide-to-kubernetes-csi/), [Velotio: CSI in action](https://www.velotio.com/engineering-blog/kubernetes-csi-in-action-explained-with-features-and-use-cases), [minimal CSI driver walkthrough](https://oneuptime.com/blog/post/2026-02-09-write-minimal-csi-driver-kubernetes/view).

## 2. Is there an existing standard to adopt instead of writing one?

No. What exists in 2026 is per-framework "memory provider" plugin points: Hermes Agent's `MemoryProvider` (eight backends: Honcho, Mem0, Hindsight, …), LangGraph's `BaseStore`, and swappable vector/graph backends inside Mem0, Letta and Cognee ([Hermes PR #4623](https://github.com/NousResearch/hermes-agent/pull/4623), [Cognee overview](https://www.cognee.ai/blog/guides/open-source-memory-frameworks-llm-agents), [memory providers compared](https://www.glukhov.org/ai-systems/memory/agent-memory-providers/)). All of them model *one agent's* memory as key/value + vector recall. None models what a war room is: a multi-participant, tenant-isolated, strictly ordered log with an ephemeral state layer, a change feed with durable per-subscriber cursors, freshness, and provenance. Tacnode sells the substrate but publishes no vendor-neutral interface for it.

So the interface has to be ours, and the buy-vs-build answer (Principle I) becomes: **adopt the CSI pattern and gRPC/proto conventions; write the contract; ship a reference driver on the Postgres + Redis + pgvector we already run; treat Tacnode, Redis Streams or anything else as drivers.**

## 3. The analogy, mapped

| Kubernetes | Landfall (proposed) | Notes |
|---|---|---|
| Container Orchestrator (CO) | core-api (`ContextService`) | owns policy, tenancy, auth, concurrency, retries |
| Storage Provider / CSI driver | **CXI driver** (`postgres`, `tacnode`, `redis`, `memory`, …) | owns durability, ordering, indexing, fan-out |
| `StorageClass` | **`ContextClass`** (`driver`, `parameters`: retention, freshness SLO, semantic on/off, residency, encryption) | admin/tenant config, not in the interface |
| `PersistentVolumeClaim` | **`ContextClaim`** (one per incident, created when the incident opens) | dynamic provisioning, like a PVC with a class |
| `PersistentVolume` | **`ContextSpace`** (bound; `space_id` + opaque `space_context`) | the driver's handle |
| CSI `Identity` service | `Identity`: `GetDriverInfo`, `GetCapabilities`, `Probe` | same |
| CSI `Controller` service | `Space`: `CreateSpace`, `DeleteSpace`, `SnapshotSpace`, `GetSpace` | provisioning, runs anywhere |
| CSI `Node` service | `Feed`: `Subscribe`, `GetCursor`, `SetCursor` | where the consumer is: core-api's realtime layer and, later, the bridge |
| (no analog: data path is POSIX) | `Log`, `State`, `Semantic` services | the data path is part of the interface here, because context is structured |
| sidecars (`external-provisioner`, `node-driver-registrar`) | `cxi-adapter` (in-process NestJS shim ↔ gRPC), `cxi-registrar` (capability publish) | keep drivers Landfall-agnostic |
| `csi-sanity` | `cxi-conformance` (Jest + Testcontainers) | shipped with the spec |
| CSI migration (in-tree → out-of-tree) | today's `IncidentsService` tables become the in-tree driver, then move behind the port | staged, reversible |
| kubelet ↔ workload | `landfall serve` (MCP) ↔ harness | unchanged: MCP stays the northbound protocol |

Two interfaces, deliberately: **MCP northbound** (harness ↔ bridge, already a standard) and **CXI southbound** (application ↔ context store). Another product can adopt either or both.

## 4. The contract (CXI v0)

Transport: proto3 over gRPC; in-process TypeScript binding generated from the same `.proto` so the default driver costs no network hop. Every RPC carries a `Scope {tenant_handle, space_id, space_context}`; the driver isolates by it and never learns what a tenant *is*.

```
service Identity   { GetDriverInfo; GetCapabilities; Probe }
service Space      { CreateSpace(claim, class_params, secrets) → space
                     DeleteSpace; GetSpace; SnapshotSpace; RestoreSpace }        // SNAPSHOT cap
service Log        { Append(scope, event, idempotency_key, expected_seq?) → {seq, version}
                     Read(scope, since_seq?, through_seq?, filter{types, actors, limit}) → events
                     Head(scope) → {seq, version, freshness_ms} }
service State      { SetPresence(scope, participant, doing, ttl_ms)               // PRESENCE cap
                     ListPresence(scope) → participants
                     Put(scope, key, value, ttl_ms) / Get / Delete }            // small KV: cursors, dedupe sets
service Semantic   { Index(scope, seq, text, metadata)                            // SEMANTIC cap
                     Search(scope, query, k, filter) → hits{seq, score, snippet} }
service Feed       { Subscribe(scope, since_version) → stream ChangeNotice{version, seq, type, priority_hint?}  // CHANGE_FEED cap
                     GetCursor(scope, subscriber) / SetCursor(scope, subscriber, seq) }   // CURSORS cap
```

Rules copied from CSI, adapted:

- **Idempotency:** `Append` with the same `idempotency_key` returns the original `{seq, version}`; `CreateSpace` for an existing claim returns the existing space; `DeleteSpace` on a missing space succeeds.
- **Concurrency:** core-api guarantees at most one in-flight `Append` per `(space, participant)`; a driver may answer `ABORTED` if it sees two.
- **Ordering:** `seq` is dense per space and assigned by the driver; `expected_seq` is optional optimistic concurrency (what `EdgeService.append()` does by hand today).
- **Version and freshness:** `version` increments on every `Append` (durable events only, never presence); `freshness_ms` is now minus the last appended `occurred_at`. This is the number the context frame reports.
- **Errors:** canonical gRPC codes with the CSI recovery table (`INVALID_ARGUMENT`, `PERMISSION_DENIED`, `ABORTED`, `UNIMPLEMENTED`, `UNAUTHENTICATED`, plus `RESOURCE_EXHAUSTED` for retention/size limits).
- **Secrets:** string map per RPC, driver documents required keys, never logged. Landfall passes them from the existing `SecretsBackend`.
- **Limits:** 128-byte strings, 4 KiB maps, 64 KiB event payload, 5 MiB artifacts by reference only (blobs stay in `ObjectStore`; the log holds the key).
- **Capabilities:** `LOG_CONDITIONAL_APPEND`, `PRESENCE`, `KV`, `SEMANTIC`, `CHANGE_FEED`, `CURSORS`, `SNAPSHOT`, `TIME_TRAVEL` (read as-of version), `RETENTION`, `NATIVE_TENANT_ISOLATION` (driver enforces per-tenant isolation itself, e.g. RLS) vs. app-enforced. Missing capability ⇒ core-api uses its fallback (keyword search for `SEMANTIC`, polling for `CHANGE_FEED`, in-process cursors for `CURSORS`) and says so in `Probe` output.
- **Versioning:** additive fields only; `alpha` annotation for experimental RPCs, mirroring CSI's `alpha_enum` options.

## 5. What must stay in core-api, never in a driver

Exactly the things CSI keeps out of the driver, translated:

- Identity and authorization (who the human is, agent grants, `humanActorId` from the session, edge-token scope).
- Tenancy semantics: mapping org → `tenant_handle`, `withTenant`; the driver receives an opaque handle and a `Scope`.
- Policy: `ContextClass` selection, retention windows, residency; the attention ranking (P0/P1/P2), the vetting rules and quorum, approval gates, redaction/DLP.
- Projections: the context frame, presence roll-ups, postmortem, org-memory extraction. Drivers supply primitives (`Read`, `Head`, `Search`), not meaning.
- The MCP surface and the hooks.

The test for any proposed driver method: would two different vendors legitimately implement it differently for performance reasons? If yes, it belongs in the interface. If it encodes a product rule, it does not.

## 6. Drivers

| Driver | Backs | Capabilities | Status |
|---|---|---|---|
| `postgres` (reference, in-process) | `incident_events` (log), Redis (presence, KV, feed via pub/sub), pgvector (semantic) | all except `TIME_TRAVEL` initially | this is today's implementation, refactored behind the port |
| `memory` | in-process maps | all, no durability | tests and `landfall serve --offline` demos; refuses to construct with `NODE_ENV=production`, like `InMemorySecretsBackend` |
| `tacnode` | one engine for log, state, semantic, feed | all incl. `TIME_TRAVEL`, `NATIVE_TENANT_ISOLATION` per their claims | the portability proof; a good first out-of-process driver |
| `redis-streams` | Streams for log + feed, keys for state | no `SEMANTIC`, no `SNAPSHOT` | cheap, single-region deployments |
| `s3-archive` | append-only object segments | `LOG` read-mostly, `SNAPSHOT` | cold retention target for closed incidents (`ContextClass.reclaimPolicy: archive`) |

`ContextClass` examples: `default` → `postgres`, `retention: 400d`, `semantic: on`; `regulated-eu` → `postgres` with EU secrets and `residency: eu`; `hot-tacnode` → `tacnode`.

## 7. Deployment forms

1. **In-process (default).** A NestJS provider bound to the `CONTEXT_DRIVER` token, selected by `CONTEXT_DRIVER=postgres|memory|grpc` (the `INTEGRATION_SECRETS_BACKEND` pattern). Zero extra hops; the generated TS interface is the same one the gRPC server implements.
2. **Out-of-process.** `CONTEXT_DRIVER=grpc` + `CXI_ENDPOINT=unix:///var/run/cxi/driver.sock` (CSI's `CSI_ENDPOINT` convention). A `cxi-adapter` in core-api speaks gRPC; the driver container runs beside core-api in the compose stack (dev) or as a sidecar/DaemonSet (Helm path). `Probe` feeds `@nestjs/terminus`.
3. **Embedded elsewhere.** Another product imports `@landfall/cxi` (types + client + conformance) and a driver package, and optionally `landfall-cli`'s bridge to serve MCP; it never needs core-api.

## 8. Publishing it so others can use it

Follow the `landfall-cli` precedent (spec 050, recorded Principle VI deviation): a public repo `landfalls-ai/cxi` holding `spec.md`, `cxi.proto`, generated TS/Go bindings, `cxi-conformance`, and the `memory` driver; a second repo `landfalls-ai/cxi-driver-postgres`. core-api pins them as dependencies. Versioned like CSI (`v0.x` additive, `v1` frozen). Docs site page under Integrations: "Bring your own context store".

## 9. Conformance (`cxi-conformance`)

Runs against any endpoint or in-process driver, gated by advertised capabilities (an advertised capability whose tests fail is a failure; an unadvertised one must return `UNIMPLEMENTED`):

- append is dense, ordered, idempotent on key replay, and `expected_seq` conflicts return `ABORTED`;
- `Head.version` never decreases and does not change on presence;
- presence expires at TTL without an event; cursors survive driver restart;
- cross-scope reads return `PERMISSION_DENIED`/empty, never another space's rows (the isolation battery, mirroring the 043 adversarial spec);
- `Search` returns only seqs that exist in `Read`; snapshot/restore round-trips byte-identical events;
- limits enforced with `RESOURCE_EXHAUSTED`; secrets never appear in `Probe` or logs.

## 10. Trade-offs, honestly

- **Abstraction tax.** Every store call crosses a port; kept near zero by the in-process default and by keeping projections in core. Do not put the frame projection in the interface just to make Tacnode look better; add `TIME_TRAVEL` and let the projection use it.
- **Lowest common denominator.** Handled the CSI way: capabilities plus fallbacks, never "the interface only has what every backend can do".
- **Atomicity across layers.** Log and state are separate services on purpose (state is not durable). Anything that must be atomic (append + version bump + cursor for the author) lives inside `Append`'s contract, not across RPCs.
- **RLS today is in the database.** The reference driver keeps `withTenant`; the interface makes tenant isolation a declared capability so a driver without it is wrapped by app-side scoping and flagged in `Probe`. This must be part of the conformance battery from day one.
- **Scope creep.** CSI took years and dozens of RPCs. CXI v0 is the six services above and nothing else; snapshots and time travel are optional capabilities, not requirements.

## 11. How it lands (fits the context-frame plan)

- **Frame plan Phase 0** is unchanged: those are correctness fixes inside today's implementation.
- **Frame plan Phase 1** introduces `libs/context-frame` **behind a `ContextStore` port** whose first implementation is the current tables and Redis. That port *is* CXI's in-process binding; write it from the `.proto` so nothing drifts.
- **CXI-1 (feature 117, shipped):** extracted `libs/cxi` (types, memory driver, conformance) and ran core-api's edge/incidents test suites against `memory` and `postgres`. Both green, zero product-rule code in the drivers.
- **CXI-2 (feature 118, shipped):** the proto3 contract for CXI-1's five operations (`libs/cxi/proto/cxi.proto`), a real gRPC server (`apps/core-api/src/edge/cxi-grpc-server.*`) wrapping `PostgresContextDriver` verbatim in a separate process, and a `GrpcContextDriver` client implementing the same `ContextDriver` interface — selected via `CONTEXT_DRIVER=grpc`/`CXI_ENDPOINT`, byte-identical default when unset. The existing driver-agnostic conformance suite passes unmodified against the gRPC pair (15/15, incl. a real killed-server-mid-session case), and a dedicated integration spec proves cross-process realtime fan-out (the server process has no Socket.IO server of its own — its `RealtimePublisher` is bound to a `@socket.io/redis-emitter` `Emitter` targeting the SAME `/realtime` namespace `RealtimeGateway` uses, a real bug a failing test caught before the fix). See `specs/118-cxi-grpc-driver/`. Not yet done: a production webpack build target for the server entry point (it runs today via `ts-node`, proven in Testcontainers) and enabling this form in any real deployed environment — both explicitly out of this feature's scope.
- **CXI-3:** a `tacnode` driver as the portability proof; publish `landfalls-ai/cxi`; docs page.

Each step is its own spec under `specs/`, and the public-repo split is a recorded Principle VI deviation like 050.
