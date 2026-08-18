# CXI as built: the context driver interface, verified against code

Date: 2026-08-17. Status: **as-built reference, current**. Scope: `libs/cxi`, `apps/core-api/src/edge/*`'s CXI wiring, migration `0040_context_append_idempotency`.

## What this document is, and why it exists separately from the planning docs

Three earlier documents in this directory tell the *design* story, in order:

1. `context-sharing-architecture.md` (2026-08-15) — the correctness problem in the war room's context sharing (heartbeat-log flooding, brief-less joins, unranked delivery) and the "context frame" fix. Shipped as feature 116.
2. `context-sharing-interface.md` (2026-08-15) — the proposal to abstract the frame's storage layer the way Kubernetes abstracts storage: CSI's shape (a thin, capability-negotiated, idempotent driver contract, policy kept out of it, a conformance suite alongside it), applied to context sharing and named CXI.
3. `context-scaling-roadmap.md` (2026-08-15) — why building CXI now is cheap (the "reference driver" is work you're doing anyway) and why chasing Tacnode-grade robustness now is not, plus the concrete triggers that would justify it later.

All three were written **before** any of it was implemented, over one day, as the planning artifacts for what became specs `116`, `117`, and `118`. All three shipped — merged to `dev`/`main`, present in `libs/cxi` and `apps/core-api/src/edge/` today. But a design doc written before implementation is a proposal, not a record, and this one drifted from what actually got built in real, specific ways: fewer services, a smaller capability vocabulary, no space/claim lifecycle, a different error-code mapping, and a deployment story that is honestly still Testcontainers-only. Document 2's own §11 was partially back-annotated after the fact and is mostly reliable; its earlier §§3–9 describe the original, larger ambition and should be read as history, not as what runs today.

This document is the correction: everything below is checked against the actual source (file paths and the shape of the code, not paraphrase) and the actual git history (including two post-merge review passes that found and fixed real bugs), current as of 2026-08-17. Where this document and `context-sharing-interface.md` disagree, this one is right about what's running; that one is right about why the project exists at all and what a later, larger CXI could look like. Read them together — this document does not re-derive the CSI analogy or the buy-vs-build argument (§§1–2 of doc 2 remain the reference for those), only what was built from it.

## TL;DR for an architect skimming

- The war room's context store sits behind a small TypeScript port, `ContextDriver` — 5 methods, not the 6-service CSI-mirrored surface originally proposed.
- Two implementations ship: `PostgresContextDriver` (production, today's Postgres + Redis) and `InMemoryContextDriver` (tests only, refuses to construct under `NODE_ENV=production`).
- A third form, `GrpcContextDriver`, is a **client adapter** for a real out-of-process server (`cxi-grpc-server.main.ts`) that wraps `PostgresContextDriver` verbatim over gRPC. It is real, tested against a genuinely separate process under Testcontainers — and **not enabled anywhere live**. `dev`, `prod`, and local `docker compose` all run the in-process Postgres driver, unconditionally.
- A driver-agnostic conformance suite (`libs/cxi/conformance/conformance-suite.ts`) is the actual correctness bar, run against all three forms (in-process Postgres, in-memory, and the gRPC pair) with zero suite modification between runs.
- Policy — identity, tenancy resolution, vetting/quarantine, ranking, projections — stayed out of every driver, as designed. `RoomStateService` and `IncidentsService` still own all of it.
- Two post-merge review passes (internally called "Fable review" in this codebase's commit history) each found and fixed real bugs, not stylistic nits — most notably a cross-process realtime broadcast that would have silently no-op'd from the gRPC server process. Both are detailed below because the fixes are as load-bearing as the original design.

## 1. The three layers, as they actually compose

```
                              apps/core-api (in-process, always running)
  ┌────────────────────────────────────────────────────────────────────────┐
  │  EdgeController → EdgeService.append()/grant()                          │
  │  EdgeController → RoomStateService.readFrame()/readDelta()/search()     │
  │                         │ both call through the ONE injected port:      │
  │                         ▼                                               │
  │                  ContextDriver  (libs/cxi/src/driver.ts)                │
  │                    append · read · head · setPresence · listPresence    │
  │                         │                                               │
  │        DI token CONTEXT_DRIVER, resolved once at module init            │
  │        by resolve-context-driver.ts:                                    │
  │                         │                                               │
  │           ┌─────────────┴──────────────┐                                │
  │           ▼ (default)                  ▼ (CONTEXT_DRIVER=grpc)          │
  │   PostgresContextDriver         GrpcContextDriver.connect(CXI_ENDPOINT) │
  │   (Postgres + Redis,                    │ gRPC over a Unix socket       │
  │    same process)                        ▼                               │
  └──────────────────────────────────────────┼──────────────────────────────┘
                                              │
                          a SEPARATE OS process, spawned independently
                          (Testcontainers only — never in dev/prod today)
                          ┌───────────────────┴──────────────────────┐
                          │  cxi-grpc-server.main.ts                  │
                          │    ContextDriverGrpcController             │
                          │      → the SAME PostgresContextDriver      │
                          │        class, instantiated a second time   │
                          │    RealtimePublisher bound to a            │
                          │      @socket.io/redis-emitter Emitter      │
                          │      (see §5.4 — this is not automatic)    │
                          └────────────────────────────────────────────┘
```

Underneath both driver instances sits the same Postgres `timeline_events` table (the event-sourced source of truth, unchanged by any of this) and the same Redis (presence). CXI did not introduce a new store; it introduced a seam between the application and the store that already existed, and proved the seam is real by writing a second, independent implementation (`InMemoryContextDriver`) and a second, independent transport (gRPC) for the same interface.

**One layer above CXI, out of this document's scope**: `RoomStateService`'s `ContextFrame`/`FrameDelta` projection (ranking into `addressed`/`substantive`/`routine`, the established/working-theory/open brief split, quarantine/admission filtering) — that's feature 116, documented in `context-sharing-architecture.md` §5.2, and it is a *consumer* of `ContextDriver`, never part of the driver contract itself. A driver returns raw, ordered `DriverEvent`s; nothing about ranking, vetting, or "what this means" reaches the driver layer. That boundary held throughout implementation — see §6.

## 2. The `ContextDriver` interface, exactly as shipped

`libs/cxi/src/driver.ts`, in full:

```ts
export interface ContextDriver {
  readonly name: string;                 // 'postgres' | 'memory' | 'grpc' — for logs, not branching
  capabilities(): DriverCapabilities;
  append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult>;
  read(scope: ContextScope, opts?: { sinceSeq?: number; types?: readonly string[] }): Promise<DriverEvent[]>;
  head(scope: ContextScope): Promise<HeadResult>;
  setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void>;
  listPresence(scope: ContextScope): Promise<PresenceRecord[]>;
}
```

Five operations. `libs/cxi/src/types.ts`:

```ts
export interface ContextScope { readonly tenantId: string; readonly incidentId: string; }

export interface DriverEvent {
  readonly seq?: number;                     // absent on append input, always present on read
  readonly type: string;
  readonly actorType?: 'human' | 'system';
  readonly actorId?: string;
  readonly occurredAt?: string;              // ISO 8601
  readonly payload: Record<string, unknown>;
}

export interface AppendResult { readonly seq: number; readonly version: number; }  // version === seq at driver level
export interface HeadResult   { readonly seq: number; readonly version: number; readonly freshnessMs: number; } // seq -1 when empty

export type ParticipantKind = 'member' | 'guest' | 'agent';

export interface PresenceRecord {
  readonly humanActorId: string;
  readonly agentInstanceId: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly edgeAgentLabel?: string;
  readonly doing?: string;
  readonly lastActiveMs: number;
}

export interface DriverCapabilities {
  readonly logConditionalAppend: boolean;   // expectedSeq optimistic-concurrency support
  readonly presence: boolean;
  readonly nativeTenantIsolation: boolean;  // false ⇒ the app-level ContextScope check is load-bearing
}
```

`ContextScope` is deliberately just two opaque ids — no `spaceId` distinct from `incidentId`, no `spaceContext` blob, no slug, no org object, no session. The driver never learns what a tenant *is*, only that two calls sharing a scope must never see each other's data and two calls with different scopes must never leak into one another.

### Error classes — three, distinguished by `instanceof`, never by message

```ts
export class ContextDriverConflictError extends Error { /* a stale expectedSeq */ }
export class ContextDriverNotFoundError extends Error { /* unknown OR cross-tenant scope, unified */ }
export class ContextDriverUnavailableError extends Error { /* CXI-2 only: the driver process is unreachable */ }
```

`ContextDriverNotFoundError` is deliberately one error for two different-sounding conditions — "this incident does not exist" and "this incident exists but not for this tenant" — collapsed into one refusal shape on purpose, the same reasoning feature 043's adversarial isolation battery already established: a *differing* shape between "doesn't exist" and "exists but not yours" is itself an information leak (an existence oracle). `ContextDriverUnavailableError` is the newest of the three (CXI-2) and exists to answer a question the in-process form never had to ask: "did the driver refuse this, or could I not reach it at all?" An in-process driver never throws it — there is no transport to fail.

### The one non-obvious invariant: `append()`'s idempotency must be enforced by serialization, not check-then-write

The interface doc comment (`driver.ts:53-69`) is explicit about this, because an earlier internal draft got it wrong: a driver satisfies "same `(scope, idempotencyKey)` → same result, even under genuine concurrency" only by **serializing** concurrent same-key calls — holding a lock for the whole check-then-write operation — never by a plain check, then write, then reconcile. The gap in the naive version: two concurrent calls both check "does this idempotency key exist yet?", both see "no," both write. `PostgresContextDriver`'s actual implementation (§4) exists specifically to close that race with a transaction-scoped Postgres advisory lock, and the conformance suite's idempotency-under-concurrency check (§6, check 2) is what would catch a driver that reintroduces it.

### `expectedSeq` semantics

When supplied and the driver declares `logConditionalAppend`, `expectedSeq` must equal `head(scope).seq + 1` **at call time** — the seq this new event must land at, not the seq of some earlier event the caller already saw. This was left implicit in an earlier draft and made explicit in the doc comment after a post-merge review pass flagged it as underspecified and undertested.

### `read()`'s `types` filter is an optimization, not a behavior change

`read(scope, {types: ['x']})` must return **exactly** the same events as `read(scope)` filtered client-side to `type === 'x'` — cheaper for a driver that can push the filter down (a Postgres `WHERE`, an in-memory `Array.filter` either way costs the same), never a different result set. This parameter did not exist in the first CXI-1 merge; it was added in the first post-merge review pass (§7) specifically to restore a targeted-query optimization the driver-routing refactor had accidentally regressed into a full-timeline read on every heartbeat.

**Known conformance gap, not yet closed**: no test in `conformance-suite.ts` or either driver's own spec actually asserts the equivalence the doc comment requires (`read(scope,{types:[x]})` producing the identical result set as client-side filtering). It's exercised only indirectly through `EdgeService.grant()`'s real call site. Worth adding before a third driver author relies on the doc comment alone.

## 3. `ContextScope` and the deliberately absent space/claim lifecycle

`context-sharing-interface.md` §3's original analogy mapped a `PersistentVolumeClaim`/`PersistentVolume` pair onto `ContextClaim`/`ContextSpace` — a provisioning step, created explicitly when an incident opens, bound before use. **None of that shipped.** There is no `CreateSpace`/`DeleteSpace` call anywhere in the interface or either driver. A scope exists implicitly the first time anything is written to it: `InMemoryContextDriver.getOrCreateScope()` creates its in-memory record lazily on first `append()`/`setPresence()`; `PostgresContextDriver` has no analogous concept at all, because the underlying `Incident` row already exists (created by `IncidentsService`, long before anything touches CXI) and `verifyScope()` just checks it's there.

This is a real, deliberate simplification versus the original design, not an oversight: Landfall's incidents already have an unambiguous creation moment and an unambiguous owner (`IncidentsService`), so a second, CXI-owned provisioning step would have been a second source of truth for "does this scope exist" with no product need driving it. If a future driver genuinely needs an explicit provisioning RPC (a storage engine that pre-allocates resources per scope, for instance), that is real, additive, and separately-scoped work — not something CXI-1/CXI-2 pretended to already have.

## 4. `PostgresContextDriver` — the reference implementation

`apps/core-api/src/edge/postgres-context-driver.ts`. `capabilities()` returns `{ logConditionalAppend: true, presence: true, nativeTenantIsolation: true }` — the only driver claiming native tenant isolation, backed by Postgres RLS (`FORCE ROW LEVEL SECURITY` on every touched table) plus a second, explicit application-level check (below).

### Append: advisory-lock-serialized, inside the same transaction as the timeline write

The mechanism, walked through from `attemptAppend()`:

1. Open a `withTenant`-scoped Postgres transaction.
2. Re-verify the scope inline (`tx.incident.findFirst({id, tenantId})`) — throw `ContextDriverNotFoundError` if it doesn't resolve.
3. `SELECT pg_advisory_xact_lock(hashtextextended(incidentId || idempotencyKey, 0))` — a **transaction-scoped** advisory lock keyed on the `(incidentId, idempotencyKey)` pair, released automatically on commit or rollback. This is the same pattern `join-before-create.resolver.ts`'s `withDeclarationLocks` and `selfmon.service.ts`'s alarm-key lock already use elsewhere in this codebase — not a new locking primitive.
4. Inside the lock, look up `context_append_idempotency` for that key. Found → this is a **replay**: return the original `{seq, version}`, publish nothing new (the room already saw this event; a second broadcast would be a duplicate).
5. Not found → compute `nextSeq` as `MAX(seq) + 1` over the incident's timeline; if `expectedSeq` was supplied and doesn't equal `nextSeq`, throw `ContextDriverConflictError`. Otherwise call `IncidentsService.appendEventInTx()` **in the same transaction** — not a second, independent one — then insert the idempotency row.
6. A *different* idempotency key racing for the same `nextSeq` (two genuinely distinct writes, not a retry of the same one) fails the transaction with a Postgres unique-constraint violation (`P2002`), which the driver reclassifies internally as a `SeqConflict` and retries (bounded at 6 attempts, the same limit `EdgeService.append()` used before this refactor).
7. **After commit**, and only for a non-replay, publish the realtime event. This ordering matters: an earlier draft called `appendEventInTx()` directly to get the atomic-with-idempotency transaction step 3–6 requires, which bypasses `IncidentsService.appendEvent()`'s own wrapper — the *only* place the realtime publish used to live. That gap was found by actually running `edge-live-investigation.integration-spec.ts` (feature 021's own cross-instance fan-out gate) and watching it fail, not by inspection.

The idempotency table's own `INSERT ... ON CONFLICT DO UPDATE` is explicitly documented as *not* the correctness mechanism — it's a no-op write kept as defense-in-depth, the same "belt and suspenders" role `timeline_events`' own `UNIQUE(incident_id, seq)` constraint already plays. Correctness rests entirely on the advisory lock making the conflicting branch unreachable in practice.

**Named, accepted limitation**: `attemptAppend()` doesn't reproduce every side effect `appendEvent()`'s wrapper normally provides — specifically the `resolvedNotice` email (only ever fired for `status.changed`) and the `chat.message` displayName stamp. Harmless today because `EdgeService`, the only caller wired to this driver, only ever appends `edge.*`-typed events. Documented in-code rather than guarded in code, on the reasoning that a hardcoded `edge.*` prefix check inside a storage-agnostic driver would be the wrong layer to own one caller's event vocabulary — the guard belongs at a future call site if one is ever added that needs it.

### Presence: a Redis hash, with per-record expiry embedded in the value, not Redis's own TTL

Key: `presence:{tenantId}:{incidentId}` (a hash). Field: `{humanActorId}::{agentInstanceId}`. Value: `{record: PresenceRecord, expiresAtMs: Date.now() + ttlMs}` as a JSON string.

The reason the expiry lives inside the stored value rather than as a Redis field-level TTL: **Redis hashes have no per-field TTL** (only whole-key TTL). A driver that called `HEXPIRE`-equivalent logic at the key level would apply the *most recently written* participant's TTL to every other participant sharing that incident's hash — wrong the moment two participants set different TTLs, or even the same TTL at different times. `listPresence()` instead filters expired records out at read time by comparing `expiresAtMs` against `Date.now()`. The hash key does still carry a coarse Redis-level `EXPIRE` (`max(24h, ttlMs)`), but that's documented explicitly as a generous backstop against an abandoned incident's presence data living forever — not the mechanism that makes any individual record disappear on schedule. `InMemoryContextDriver` uses the identical "expiry embedded in the value, filtered at read" convention, so both drivers agree on what "TTL expiry" means for the conformance suite's presence-TTL check.

`setPresence`/`listPresence` never throw — a Redis failure is logged and degrades to a no-op write / empty read, matching the interface's documented "fail-as-miss, never fail-closed" contract (the same posture feature 116 established before CXI existed).

### The second tenant-isolation check, independent of RLS

`verifyScope()` runs an explicit `tenantId` filter in the SQL `WHERE` clause itself (`incident.findFirst({id, tenantId})`), never relying solely on RLS session-variable scoping. In production this is redundant with real RLS under the least-privilege `landfall_app` role — but it is **not** redundant in this repo's own Testcontainers integration harness, which connects as the Postgres superuser and bypasses RLS regardless of `FORCE ROW LEVEL SECURITY` (the same limitation feature 043's plan already documented: "RLS is inert on dev... the adversarial battery runs with RLS explicitly disabled"). This was caught live, not assumed: an earlier draft of this driver relied on RLS alone, and a cross-tenant `read()` call inside the test harness returned real data instead of refusing.

## 5. `InMemoryContextDriver` — the test double

`libs/cxi/src/in-memory-driver.ts`. A plain `Map<string, Scope>` keyed by `${tenantId}:${incidentId}`; each scope holds its own event array, an idempotency map, and a presence map. `capabilities()` returns `{ logConditionalAppend: true, presence: true, nativeTenantIsolation: false }` — the one driver that honestly declares it does **not** natively enforce tenant isolation, because isolation here is purely a side effect of always keying by the full `(tenantId, incidentId)` compound, not an active refusal mechanism the way Postgres RLS is.

`append()` is a synchronous check-then-write with no lock — correct for a single-process, single-threaded test double where "concurrent" calls are still serialized by the JS event loop, but it would be wrong reused as a template for a genuinely concurrent driver; the doc comment on `ContextDriver.append()` (§2) exists precisely so a future driver author doesn't copy this shortcut into a context where it matters.

**Production guard**, mirroring `InMemorySecretsBackend`'s established precedent exactly:

```ts
constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
  if (nodeEnv === 'production') {
    throw new Error('InMemoryContextDriver must never be used in production (FR-014)');
  }
}
```

Never wired in production — only reachable via `overrideProvider(CONTEXT_DRIVER)` inside a test's own `TestingModule`.

## 6. The conformance suite — what "correct" actually means here

`libs/cxi/conformance/conformance-suite.ts` exports `runContextDriverConformance(getHarness)`, one Jest `it()` per behavior, run unmodified against every driver form:

1. **Ordering** — 5 sequential appends produce strictly increasing, unique `seq`s in call order; `version === seq` on every result.
2. **Idempotency under concurrency (SC-003)** — 8 *concurrent* `append()` calls sharing one idempotency key resolve to exactly one `{seq, version}` and exactly one durable row. This is the test that would catch the check-then-write race §2 warns about.
3. **Replay with a different payload** — a repeat call reusing the same key, even with a differently-shaped event, returns the *original* result; the stored row keeps its original type, not the replay's.
4. **Stale `expectedSeq` rejected** — skipped honestly (never failed) for a driver whose `capabilities().logConditionalAppend` is false; otherwise, replaying an already-consumed `expectedSeq` must throw `ContextDriverConflictError`.
5. **Correct `expectedSeq` accepted** — added in the first post-merge review pass specifically because check 4 alone can't distinguish "honors `expectedSeq` correctly" from "rejects every conditional append unconditionally."
6. **`head()` monotonicity + presence non-interference** — `head().seq` only increases across durable appends; a presence write never moves it.
7. **Presence TTL** — a record is visible immediately after `setPresence()` and gone roughly `ttlMs` later.
8. **Cross-tenant refusal (SC-004)** — for a driver declaring `nativeTenantIsolation`, `read`/`head`/`append` against a cross-tenant scope must all reject with `ContextDriverNotFoundError`. Deliberately skipped for a driver honestly declaring `nativeTenantIsolation: false` — that class of driver has no ground truth to refuse against on its own; its isolation is proven instead by (a) this check running against the driver that *does* claim it, (b) a separate Postgres-RLS adversarial integration test, (c) the platform's own pre-existing tenant-resolution guarantee upstream of the driver.
9. **`nativeTenantIsolation` is declared, not just present** — asserts the field exists and is boolean, not any particular value.
10. **Cross-tenant `listPresence` never leaks**, unconditionally — always `[]` for a wrong-tenant scope regardless of the isolation capability, since presence is namespaced by scope in the storage key itself.
11. **`sinceSeq` filters strictly newer**, excluding the boundary event.

Gated by advertised capability throughout, mirroring CSI's own rule: an advertised capability whose test fails is a real failure; an unadvertised one is skipped, never penalized.

**The one gap already named**: no conformance check for the `types` read-filter equivalence documented in the interface itself (§2). A future driver could silently violate it and nothing would catch that today.

## 7. CXI-2: the out-of-process gRPC form

### The wire contract is smaller than originally proposed

`context-sharing-interface.md` §4 proposed six gRPC services (`Identity`, `Space`, `Log`, `State`, `Semantic`, `Feed`) mirroring CSI's `Identity`/`Controller`/`Node` three-service split. What actually shipped, `libs/cxi/proto/cxi.proto`, is **one** service with six flat RPCs — a 1:1 mirror of the TypeScript interface's five methods plus a capability probe:

```proto
service ContextDriverService {
  rpc Append(AppendRequest) returns (AppendResponse);
  rpc Read(ReadRequest) returns (ReadResponse);
  rpc Head(HeadRequest) returns (HeadResponse);
  rpc SetPresence(SetPresenceRequest) returns (google.protobuf.Empty);
  rpc ListPresence(ListPresenceRequest) returns (ListPresenceResponse);
  rpc GetCapabilities(google.protobuf.Empty) returns (DriverCapabilities);
}
```

No `Space` provisioning RPCs (§3 explains why none exist yet at all), no `Semantic.Search`, no `Feed.Subscribe`/cursor RPCs, no `Identity.Probe` health check. The file's own header states this plainly: "there is deliberately no Space/Semantic/Feed service here... those have no in-process counterpart yet." CXI-2 is exactly CXI-1's five operations, transported — nothing more was speculatively added to the wire contract ahead of an in-process interface that would need it.

### Payload encoding: plain JSON, not `google.protobuf.Struct`

`DriverEvent.payload` crosses the wire as `payload_json`, a plain string produced by `JSON.stringify`/parsed by `JSON.parse` (`libs/cxi/src/grpc/payload-codec.ts`). An earlier draft planned to use `google.protobuf.Struct`; the correction (recorded in the proto file's own comment) is that `Struct` is lossy for the actual JS values this payload carries — no representation for `undefined` keys, every number coerced to a double — and isn't meaningfully cheaper than one `JSON.stringify` call. `keepCase: true` at the `@grpc/proto-loader` layer means the proto's snake_case field names *are* the JS property names on both sides; a shared `libs/cxi/src/grpc/*-codec.ts` module translates explicitly to and from `ContextDriver`'s own camelCase shapes in exactly one place, so client and server can't drift from each other. `longs: Number` is a deliberate precision trade-off (values above 2^53 lose precision) accepted because every `int64` field on the wire is a seq, timestamp, or duration — none realistically approach that range.

### Error mapping: narrower than CSI's canonical-code table, and corrected once already

`context-sharing-interface.md` §4 proposed a CSI-style table (`INVALID_ARGUMENT`, `PERMISSION_DENIED`, `ABORTED`, `UNIMPLEMENTED`, `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED`). The shipped mapping (`libs/cxi/src/grpc/error-codes.ts`) uses exactly three outcomes:

| Driver error | gRPC status | Meaning |
|---|---|---|
| `ContextDriverConflictError` | `ABORTED` (10) | a stale conditional append |
| `ContextDriverNotFoundError` | `NOT_FOUND` (5) | unknown or cross-tenant scope, unified |
| anything else | left unmapped, propagates as-is | a genuine server-side failure — never relabeled as one of the two above |

On the client, `UNAVAILABLE`/`DEADLINE_EXCEEDED`/`CANCELLED`, or the absence of a status code at all, become `ContextDriverUnavailableError`; every other code becomes a plain `Error` carrying the server's message, deliberately not relabeled, because the request *was* evaluated by the driver — calling that "unavailable" would be wrong. Two corrections are recorded directly in this file's own header comment from a review pass: the first draft mapped *every* non-Conflict/NotFound code to Unavailable (mislabeling genuine server bugs as transport failures), and planned to reconstruct error detail from the gRPC status `details` field, which doesn't carry a structured payload here — `details` is just the plain message string.

This is a deliberately narrower table than CSI's own, and narrower than the original CXI proposal: `INVALID_ARGUMENT`/`UNIMPLEMENTED`/`UNAUTHENTICATED`/`RESOURCE_EXHAUSTED`/`PERMISSION_DENIED` appear nowhere in the shipped mapping. `NOT_FOUND` covers what the original doc assigned to `PERMISSION_DENIED` for a cross-tenant read — consistent with `ContextDriverNotFoundError`'s own unified in-process semantics (§2), not a CSI-fidelity gap so much as CXI following its own in-process contract rather than CSI's.

### Client: `connect()` is a factory, not a constructor, because capability discovery is a real RPC

`ContextDriver.capabilities()` is synchronous, but a gRPC-fronted driver's capabilities have to come from an actual `GetCapabilities` round trip. `GrpcContextDriver`'s constructor is private; the only way to get a working instance is:

```ts
static async connect(endpoint: string): Promise<GrpcContextDriver> {
  const client = buildRawClient(endpoint);
  const driver = new GrpcContextDriver(client);
  driver.cachedCapabilities = await driver.fetchCapabilities();  // a real GetCapabilities RPC
  return driver;
}
```

This doubles as the reachability proof: a caller awaiting `connect()` against a dead endpoint gets a rejected promise, never a half-working object whose first real call fails confusingly later. It's also why `resolveContextDriver()` (§8) returns `ContextDriver | Promise<ContextDriver>` from its DI factory — the async path only exists for the gRPC branch.

A real, review-caught correction here: wire encode/decode for `append()`/`read()` must happen **outside** the try/catch that wraps the actual RPC call. A local, deterministic failure — an unserializable payload, a malformed `payload_json` string in the response — must propagate as itself; the request never left or entered the process, so mislabeling it `ContextDriverUnavailableError` would be actively misleading about where the failure occurred.

### Server: a second, narrow NestJS bootstrap — deliberately not `EdgeModule`

`cxi-grpc-server.module.ts` is its own `@Module`, not a reuse of `EdgeModule`. The reason is a real dependency cycle `EdgeModule`'s own header comment documents: `EdgeModule → TriggersModule → DiagnosisModule → VettingModule → EdgeModule`. Pulling that whole cycle into a process whose only job is exposing `PostgresContextDriver` over gRPC would be needless coupling for zero benefit. Instead the module imports exactly what `PostgresContextDriver`'s real constructor (4 params) and `IncidentsService`'s real constructor (7 params) require — verified by reading those constructors, not estimated:

```ts
imports: [AppConfigModule.forRoot(), PersistenceModule, AuthModule.forRoot(), EventsModule, AnalyticsModule],
controllers: [ContextDriverGrpcController],
providers: [IncidentsService, MailerService, RealtimePublisher, PostgresContextDriver],
```

`AdmissionGateService` was named in early planning by analogy with `incidents.module.ts`'s own provider list, then confirmed — by grep, before writing the module — to be unreferenced by either `IncidentsService` or `PostgresContextDriver`, and deliberately left out. `EventsModule` also starts its own `OutboxRelayWorker` instance in this process; that's an accepted, named side effect, not a new risk, because Principle III already requires the outbox relay to tolerate multiple concurrent replicas — a second instance here is the same case the platform already has to handle.

The controller (`ContextDriverGrpcController`) is a thin `@GrpcMethod` layer with no reimplemented logic — every handler delegates straight to the injected `PostgresContextDriver`. It always throws an explicit `RpcException({code, message})`, even for the unmapped-error case, because NestJS's default `BaseRpcExceptionFilter` replaces any *non*-`RpcException` thrown value's message with a generic "Unknown exception" string — throwing a bare `Error` here would have silently discarded the real message `fromGrpcFailure` needs on the client.

### The realtime fan-out bug, and why it's worth understanding in full

This is the single most interesting defect CXI-2 surfaced, because it's a genuine cross-process correctness bug, not a style issue, and it was found by a failing test rather than by inspection.

The server process (`cxi-grpc-server.main.ts`) has **no Socket.IO server of its own**. `RealtimePublisher.publishIncidentEvent()` — the same method `PostgresContextDriver.append()` calls after every non-replay commit, in-process or not — has an existing guard, `if (!this.server) return;`, that makes a publish silently no-op when nothing has bound a Socket.IO server to it. Run inside `core-api`'s normal process, that guard never fires, because `RealtimeGateway` binds one at startup. Run inside the gRPC server process, nothing ever binds one — so every write committed by that process would broadcast to precisely nobody, with no error, no log, no signal that anything was wrong.

The fix binds `RealtimePublisher` to a `@socket.io/redis-emitter` `Emitter` instead — the documented companion package to `@socket.io/redis-adapter`, already relied on elsewhere in this codebase (`RedisIoAdapter`) for cross-replica fan-out:

```ts
const redisClient = new Redis(config.REDIS_URL, { lazyConnect: true });
await redisClient.connect();
const emitter = new Emitter(redisClient).of('/realtime');
app.get(RealtimePublisher).bind(emitter as unknown as Namespace);
// ... bound BEFORE app.listen(), so no request can be served before fan-out actually works
```

The `.of('/realtime')` call is not incidental. `RealtimeGateway` binds a **namespaced** Socket.IO server (`@WebSocketGateway({namespace: '/realtime'})`), not the root — `Emitter`'s bare constructor targets root by default, so a naive `new Emitter(redisClient)` would broadcast to a namespace nothing is actually subscribed on. This detail — root vs. `/realtime` — is exactly the kind of thing that produces a broadcast that "works" (no error, message published to Redis) while reaching zero real clients, and it was caught only because a real integration test asserted an actual client received the event and it didn't, not because anyone reading the code spotted the namespace mismatch by inspection.

### Startup behavior

Stale Unix socket files from a previous, uncleanly-terminated run are unlinked before binding (`bindAsync()` doesn't do this itself) — unconditionally, with no liveness probe first; a review pass flagged this and the response was "noted, not changed," a deliberate acceptance rather than an oversight. Misconfiguration (`CONTEXT_DRIVER` not `grpc`, or no `CXI_ENDPOINT`) throws synchronously before any bind attempt. Any bootstrap failure calls `process.exit(1)` after logging — no retry, no partial-up state.

## 8. Driver selection: how `CONTEXT_DRIVER`/`CXI_ENDPOINT` actually work

`libs/config/src/config.schema.ts`: `CONTEXT_DRIVER: z.enum(['postgres','grpc']).default('postgres')`, `CXI_ENDPOINT: z.string().default('')`. `AppConfigService.contextDriver` exposes both as one accessor. The DI factory in `edge.module.ts`:

```ts
{
  provide: CONTEXT_DRIVER,
  useFactory: resolveContextDriver,
  inject: [AppConfigService, PostgresContextDriver],
}
```

and the extracted, directly-unit-testable selection function itself, `resolve-context-driver.ts`:

```ts
export function resolveContextDriver(
  config: AppConfigService,
  postgresDriver: PostgresContextDriver,
): ContextDriver | Promise<ContextDriver> {
  const { driver, cxiEndpoint } = config.contextDriver;
  if (driver !== 'grpc') return postgresDriver;
  if (!cxiEndpoint) throw new Error('CXI_ENDPOINT is required when CONTEXT_DRIVER=grpc');
  return GrpcContextDriver.connect(cxiEndpoint);
}
```

The default — `CONTEXT_DRIVER` unset, or explicitly `postgres` — returns the already-instantiated `PostgresContextDriver` directly, byte-identical to how CXI-1 wired it before CXI-2 introduced any selection at all. `InMemoryContextDriver` is never a candidate this factory can return; it's reachable only via `overrideProvider` in a test's own module graph.

### A structural test that had to be legitimately rewritten, not just kept passing

`room-state-exclusivity.structural.spec.ts` originally asserted (CXI-1) that `CONTEXT_DRIVER` had **zero** DI-token indirection — a single compile-time binding, full stop, matching CXI-1's own FR-014 ("this feature MUST NOT introduce runtime driver selection"). CXI-2's entire point is runtime selection via `CONTEXT_DRIVER=grpc`, which necessarily supersedes that exact property. The file's own header comment records this honestly: the assertion was rewritten, not silently weakened or deleted, to guard what still actually matters — the default branch resolves to `PostgresContextDriver` directly, `InMemoryContextDriver` never appears in production wiring, and no undocumented third candidate is silently wired in alongside `GrpcContextDriver`. A small, closed, reviewable set of bindings, same intent as before, adjusted to the property that's now true instead of the one that used to be.

**One place this book-keeping had slipped, now fixed (2026-08-18)**: `context-driver.token.ts`'s own header comment used to read, verbatim, "Bound in edge.module.ts directly to PostgresContextDriver — a compile-time constant, NOT an environment-variable-selected value" — true for CXI-1, false since CXI-2 shipped. The structural spec's header was updated to match reality when CXI-2 landed; this file's wasn't, until this document's own review caught it and it was corrected to describe the real `resolveContextDriver()` factory and its two branches.

## 9. What stayed out of every driver — verified, not assumed

The design principle from `context-sharing-interface.md` §5 — identity, tenancy semantics, policy (retention, ranking, vetting, approval), and projections all stay in the application, never in a driver — held through implementation:

- **Identity and tenancy**: a driver receives only `ContextScope {tenantId, incidentId}`. Neither driver resolves an org slug, reads a session, or knows what a "member" versus a "guest" is beyond the bare `ParticipantKind` string it's handed.
- **Vetting and quarantine**: `excludeQuarantined`/`admittedOnly`/`classifyClaims` all run in `RoomStateService`, one layer above the driver, over the raw `DriverEvent[]` a driver's `read()` returns. Neither driver has ever seen those functions.
- **Ranking**: the `addressed`/`substantive`/`routine` classification (feature 116's `DeltaClass`) is computed entirely in `RoomStateService.readDelta()`. A driver's `read()` doesn't know these classes exist.
- **`RoomStateService`/`EdgeService` touch zero Prisma/Redis directly for this surface**: both inject `ContextDriver` and route every presence and durable-timeline call through it. The one exception — `EdgeService` still injects `PrismaService` directly — is for `resolveIdentity()`'s `prisma.user.findUnique()` lookup (resolving a display name for an actor id), which is an identity lookup unrelated to context/timeline/presence storage, not a violation of the boundary.

This is enforced structurally, not just by convention: `room-state-exclusivity.structural.spec.ts` scans every non-spec source file for a reference to the `presence:` Redis key namespace outside `postgres-context-driver.ts`, with a negative-control test proving the scan itself still fires on the forbidden shape.

## 10. Deployment reality: CXI-2 is real, and it is not live anywhere

This matters enough to state plainly, because the planning doc's §7 claims the out-of-process form "runs beside core-api in the compose stack (dev)" — that's false today, and worth correcting explicitly rather than letting an old doc imply otherwise:

- `deploy/aws/**` (every Terraform module and `.tftpl` template, including the ones that render environment variables and the Docker Compose file onto the running EC2 instance): **zero** references to `CONTEXT_DRIVER`, `CXI_ENDPOINT`, or `cxi-grpc-server`.
- `deploy/docker/docker-compose.yml` (the local dev stack): **zero** references.
- `.env.example` sets `CONTEXT_DRIVER=postgres`, `CXI_ENDPOINT=` (empty), with an explicit comment: "leave unset unless you are running the out-of-process gRPC form locally."
- The only place `CONTEXT_DRIVER=grpc` is ever exercised is a handful of Testcontainers integration specs that spawn `cxi-grpc-server.main.ts` as a real child process under `ts-node` — `cxi-grpc-driver-conformance.integration-spec.ts`, `edge-context-frame-grpc-boot.integration-spec.ts`, and a gRPC companion to `edge-live-investigation.integration-spec.ts`.
- There is **no production webpack build target** for the gRPC server entry point. It runs today exclusively via `ts-node`, inside tests. `apps/core-api/webpack.config.js` gaining a second config for `cxi-grpc-server.main.ts` is recorded as a real, not-yet-done task in the CXI-2 plan — a genuine build artifact still missing, not an oversight glossed over.
- `libs/cxi`'s own `package.json` is `"private": true`. There is no `landfalls-ai/cxi` public repo, no separate `cxi-driver-postgres` repo, no submodule — the publishing story `context-sharing-interface.md` §8 describes (following the `landfall-cli`/`homebrew-landfall` precedent) is aspirational, not built.

None of this means CXI-2 is unfinished in the sense of "doesn't work" — the conformance suite passes against it, a real subprocess is spawned and torn down, cross-instance realtime fan-out is specifically tested and was specifically fixed. It means CXI-2 is a proven *mechanism*, verified in the one harness built for verifying it, that nobody has yet turned on for real traffic. That is exactly the CXI-1/CXI-2 sequencing's own stated goal (`context-scaling-roadmap.md` §6): pay for the seam now, cheaply, and only spend on actually running out-of-process when one of that document's own triggers fires. None of those triggers are true today (§5 of that document); this section is the honest confirmation that the platform has acted consistently with its own stated plan rather than drifting into "we built it so we might as well flip it on."

## 11. Known gaps, consolidated

Pulled together from both post-merge review passes and this document's own verification, rather than left scattered across commit messages:

- **No conformance test for the `read()` `types` filter equivalence** (§2, §6) — the doc comment's guarantee is unverified by automation.
- **`context_append_idempotency` has no sweep** — the table grows linearly with every distinct `(incidentId, idempotencyKey)` ever appended, with no TTL or cleanup job. Judged low-urgency at review time given current volume, not fixed.
- **`PostgresContextDriver.append()` doesn't reproduce every post-commit side effect** `appendEvent()`'s normal wrapper provides (§4) — safe only because its one caller (`EdgeService`) never sends a `status.changed` or `chat.message` event; a future caller that does would silently lose the resolved-notice email or the displayName stamp.
- **Unconditional stale-socket unlink with no liveness probe** (§7) — a deliberate, reviewed, and accepted risk, not an unnoticed gap.
- **No production build target for the gRPC server entry point** (§10) — it runs only under `ts-node`, only in tests.
- **A brief "away" presence blip is possible across a deploy** that changes the stored presence value's JSON shape — named during review as a real but minor and self-healing consequence of the presence-format change CXI-1 introduced.

## 12. Drift from the original design doc, summarized as a table

For anyone who reads `context-sharing-interface.md` first: here is exactly where it describes ambition rather than the shipped system.

| Topic | `context-sharing-interface.md` proposed | What actually shipped |
|---|---|---|
| gRPC service count | 6 services (`Identity`, `Space`, `Log`, `State`, `Semantic`, `Feed`), mirroring CSI's 3-layer split | 1 service, `ContextDriverService`, 6 flat RPCs mirroring the 5 in-process methods + a capability probe |
| Scope shape | `Scope{tenant_handle, space_id, space_context}` | `ContextScope{tenantId, incidentId}` — two fields, no separate space id or opaque context blob |
| Provisioning | `ContextClaim`/`ContextSpace`, a PVC/PV-style create-then-bind lifecycle | None. A scope exists implicitly on first write; no create/delete call exists |
| Capability vocabulary | 10 flags (`LOG_CONDITIONAL_APPEND`, `PRESENCE`, `KV`, `SEMANTIC`, `CHANGE_FEED`, `CURSORS`, `SNAPSHOT`, `TIME_TRAVEL`, `RETENTION`, `NATIVE_TENANT_ISOLATION`) | 3 flags (`logConditionalAppend`, `presence`, `nativeTenantIsolation`) |
| Error codes | CSI canonical set: `INVALID_ARGUMENT`, `PERMISSION_DENIED`, `ABORTED`, `UNIMPLEMENTED`, `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED` | `ABORTED` (conflict), `NOT_FOUND` (unknown/cross-tenant, unified), `UNAVAILABLE`-family (unreachable); everything else propagates unmapped |
| `Read` filter shape | `since_seq`, `through_seq`, `filter{types, actors, limit}` | `since_seq`, `types` only — no `through_seq`, no `actors`, no `limit` |
| Health/probe | `Identity.Probe`, wired to `@nestjs/terminus` | No `Probe` RPC anywhere; no Terminus wiring for this driver |
| Deployment | "runs beside core-api in the compose stack (dev)" | Never in any compose file, Terraform template, or deployed environment — Testcontainers-spawned child process only |
| Publishing | A public `landfalls-ai/cxi` repo + a separate `cxi-driver-postgres` repo, versioned like CSI | `libs/cxi` is a private, unpublished Nx library inside this monorepo. No submodule, no public repo |
| Driver roster | `postgres`, `memory`, `tacnode`, `redis-streams`, `s3-archive`, each with a status column implying near-term reality | `postgres` and `memory` exist. `grpc` is a transport for `postgres`, not a fourth storage backend. `tacnode`/`redis-streams`/`s3-archive` are unbuilt roadmap, not in-progress work |

Doc 2's own §11 ("How it lands") was updated after CXI-1/CXI-2 shipped and is accurate for what it covers — read it alongside this document for the short version; this document is the long one.

## 13. Where things live

```
libs/cxi/
├── src/
│   ├── driver.ts                # ContextDriver interface + the three error classes
│   ├── types.ts                 # ContextScope, DriverEvent, AppendResult, HeadResult, PresenceRecord, DriverCapabilities
│   ├── in-memory-driver.ts      # InMemoryContextDriver
│   └── grpc/
│       ├── error-codes.ts       # driver-error <-> gRPC-status mapping, shared client+server
│       ├── payload-codec.ts     # payload <-> payload_json (plain JSON)
│       ├── loader-options.ts    # @grpc/proto-loader options, shared client+server
│       └── proto-path.ts        # resolves cxi.proto's filesystem path
├── proto/
│   └── cxi.proto                 # the actual @grpc/proto-loader source of truth
└── conformance/
    └── conformance-suite.ts      # runContextDriverConformance(), driver-agnostic

apps/core-api/src/edge/
├── postgres-context-driver.ts               # the production driver
├── grpc-context-driver.ts                   # the gRPC client adapter
├── resolve-context-driver.ts                # CONTEXT_DRIVER selection logic
├── context-driver.token.ts                  # the DI symbol (header comment is stale, see §8)
├── cxi-grpc-server.module.ts                # the server's own narrow NestJS module
├── cxi-grpc-server.controller.ts            # thin @GrpcMethod handlers
├── cxi-grpc-server.main.ts                  # the server's bootstrap entry point
├── room-state.port.ts                       # RoomStateService — the ContextFrame consumer, one layer above CXI
├── edge.service.ts                          # EdgeService — append()/grant(), also above CXI
├── edge.module.ts                           # CONTEXT_DRIVER DI wiring
└── room-state-exclusivity.structural.spec.ts # the structural guard for the one-owner property

libs/persistence/prisma/
├── schema.prisma                 # ContextAppendIdempotency model
└── migrations/0040_context_append_idempotency/
```

## 14. Relationship to the roadmap doc

`context-scaling-roadmap.md`'s decision triggers (§5 there) are unaffected by any of the above and remain the actual gating conditions for spending further on this: a measured (not guessed) Postgres writer saturation, a genuine multi-region freshness requirement, a customer compliance need for physically isolated storage, a missed frame-read SLO under real concurrent load, or a second product wanting to reuse the context store outside Landfall's own deployment. None of those are true today. CXI-1 and CXI-2 are the "pay for the seam, not the robustness" half of that document's recommendation, delivered; a `tacnode` driver, semantic/change-feed capabilities, and a public repo split remain exactly what that document called them — later, separately-scoped, trigger-gated work, not a queue CXI-2's completion puts anything closer to the front of by default.

## Provenance

Written 2026-08-17, verified against the working tree at that date (specs `116`, `117`, `118`, all merged) plus git history for both post-merge review passes referenced throughout (`04a839d`/`f146751` for CXI-1's review; `bf01406`/`54eb833` for CXI-2's). Every interface, type, and code excerpt quoted above was read directly from source, not reconstructed from the planning specs. Re-verify against source before relying on a specific line number or exact wording if significant time has passed since this date.
