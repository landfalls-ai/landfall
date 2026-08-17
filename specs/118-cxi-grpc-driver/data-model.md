# Phase 1 Data Model: CXI-2 gRPC Context Driver

**Revision note (2026-08-17)**: substantially rewritten after an Opus review found the first draft's DI-wiring snippet, error-mapping table, and `capabilities()` caching design each had a real bug (see `research.md`'s own revision note for the full account). This version reflects the corrected design.

## The wire contract

See `contracts/cxi.proto` (checked in at `libs/cxi/proto/cxi.proto`). Field mapping to `libs/cxi/src/types.ts` (feature 117):

| TypeScript | Proto (`cxi.v1`) | Note |
|---|---|---|
| `ContextScope{tenantId, incidentId}` | `ContextScope{tenant_id, incident_id}` | `keepCase: true` (research.md R6) — the codec translates casing explicitly |
| `DriverEvent{seq?, type, actorType?, actorId?, occurredAt?, payload}` | `DriverEvent` | `payload: Record<string,unknown>` ↔ `payload_json: string` (research.md R3 — corrected from an earlier `Struct`-based draft) |
| `AppendResult{seq, version}` | `AppendResponse` | `int64` fields arrive as `number`, not `Long`/string (research.md R6 — `longs: Number`) |
| `HeadResult{seq, version, freshnessMs}` | `HeadResponse` | same |
| `PresenceRecord` | `PresenceRecord` | field-for-field |
| `DriverCapabilities` | `DriverCapabilities` | field-for-field |

## Error mapping (research.md R4 — corrected)

| `ContextDriver` error | gRPC status | Reconstruction |
|---|---|---|
| `ContextDriverConflictError` | `ABORTED` (10) | Client reconstructs `new ContextDriverConflictError(scope, expectedSeq)` from ITS OWN request arguments — no data is read off the wire beyond the status code itself. |
| `ContextDriverNotFoundError` | `NOT_FOUND` (5) | Client reconstructs `new ContextDriverNotFoundError(scope)`, same principle. |
| `ContextDriverUnavailableError` (NEW) | `UNAVAILABLE` (14) / `DEADLINE_EXCEEDED` (4) / `CANCELLED` (1) / no status at all (a channel-level connect failure) | The driver never evaluated the request. |
| *(anything else — `UNKNOWN`, `INTERNAL`, `RESOURCE_EXHAUSTED`, …)* | — | Re-thrown as a plain `Error` carrying the server's message, UNCHANGED in shape from how `PostgresContextDriver` already lets a genuine non-driver-specific failure propagate. Never relabeled `ContextDriverUnavailableError` — the request WAS evaluated. |

`libs/cxi/src/grpc/error-codes.ts` owns this table in code (one shared module, imported by both the server adapter, which maps a caught `Error` → a gRPC status/`RpcException`, and the client adapter, which maps a caught gRPC failure → the correct `ContextDriver` error).

**Per-RPC exception, matching `libs/cxi/src/driver.ts`'s own contract (research.md's B4 finding)**: `setPresence`/`listPresence` on `GrpcContextDriver` do NOT apply the table above at all — `setPresence` catches ANY gRPC failure, logs it, and resolves (never throws, matching `PostgresContextDriver.setPresence`'s own existing "log and swallow" behavior and the interface's own documented "MUST NOT throw on a transient store failure" contract); `listPresence` catches ANY gRPC failure and resolves `[]` (matching the interface's "presence unknown, not nobody active" contract). Only `append`/`read`/`head` apply the error-mapping table and can throw. An earlier draft of this document mapped every RPC uniformly, which would have turned a transient driver-process hiccup into a thrown error on every heartbeat — a real behavioral change `RoomStateService`/`EdgeService` do not expect and FR-011 forbids.

## `GrpcContextDriver` — async construction (research.md R5 — corrected)

```ts
// apps/core-api/src/edge/grpc-context-driver.ts
export class GrpcContextDriver implements ContextDriver {
  readonly name = 'grpc';
  private cachedCapabilities?: DriverCapabilities;
  private constructor(private readonly client: ContextDriverGrpcClient) {}

  /** The ONLY way to obtain a working instance — performs the one real RPC
   * (GetCapabilities) that both proves the endpoint is reachable (FR-008)
   * and populates capabilities()'s synchronous cache. Throws
   * ContextDriverUnavailableError on any failure. */
  static async connect(endpoint: string): Promise<GrpcContextDriver> {
    const client = buildGrpcClient(endpoint); // channel construction only — no RPC yet
    const driver = new GrpcContextDriver(client);
    driver.cachedCapabilities = await driver.fetchCapabilities();
    return driver;
  }

  capabilities(): DriverCapabilities {
    if (!this.cachedCapabilities) throw new Error('GrpcContextDriver.capabilities() called before connect() resolved');
    return this.cachedCapabilities;
  }

  append(scope, event, idempotencyKey, expectedSeq?): Promise<AppendResult> { /* maps errors per the table above */ }
  read(scope, opts?): Promise<DriverEvent[]> { /* same */ }
  head(scope): Promise<HeadResult> { /* same */ }
  setPresence(scope, record, ttlMs): Promise<void> { /* never throws — see above */ }
  listPresence(scope): Promise<PresenceRecord[]> { /* never throws — resolves [] on failure */ }
}
```

**Channel options** (both client and server): `grpc.max_send_message_length`/`grpc.max_receive_message_length` pinned to 16 MiB (research.md R4's message-size note — spec.md's own "a very large read must not silently truncate" edge case); `CXI_PROTO_LOADER_OPTIONS` (research.md R6) applied identically on both sides.

## DI wiring (`edge.module.ts`, corrected)

```ts
{
  provide: CONTEXT_DRIVER,
  useFactory: async (config: AppConfigService, postgresDriver: PostgresContextDriver) => {
    if (config.contextDriver !== 'grpc') return postgresDriver; // FR-005 — byte-identical default; PostgresContextDriver is injected either way (its constructor has no side effects — a plain reference store, Redis lazily connected behind a getter), but is only ever RETURNED on this branch.
    if (!config.cxiEndpoint) {
      throw new Error('CXI_ENDPOINT is required when CONTEXT_DRIVER=grpc'); // research.md R10 — an explicit misconfiguration, never a silent fallback
    }
    return GrpcContextDriver.connect(config.cxiEndpoint); // throws ContextDriverUnavailableError -> fails NestJS bootstrap (FR-008)
  },
  inject: [AppConfigService, PostgresContextDriver],
}
```

`AppConfigService` gains `contextDriver: 'postgres' | 'grpc'` (reads `CONTEXT_DRIVER`, default `'postgres'`) and `cxiEndpoint: string | undefined` (reads `CXI_ENDPOINT`) — research.md R10.

## The server side (`apps/core-api/src/edge/`)

```text
cxi-grpc-server.module.ts    # CxiGrpcServerModule (research.md R1's exact import/provider list)
cxi-grpc-server.controller.ts # ContextDriverGrpcController — @GrpcMethod-decorated, delegates to the injected PostgresContextDriver; catches its errors and maps them to RpcException via error-codes.ts
cxi-grpc-server.main.ts       # NestFactory.createMicroservice(CxiGrpcServerModule, {transport: Transport.GRPC, options: {...}}); unlinks a stale unix socket file before bindAsync (research.md R7); binds RealtimePublisher to a Redis-backed Emitter BEFORE accepting requests (research.md R9)
```

## What does NOT change

- `libs/cxi/src/types.ts`, `libs/cxi/src/in-memory-driver.ts`, `libs/cxi/conformance/conformance-suite.ts` — untouched (SC-002's own "zero modification to the suite").
- `apps/core-api/src/edge/postgres-context-driver.ts` — wrapped verbatim, zero modification.
- `apps/core-api/src/edge/room-state.port.ts`, `edge.service.ts` — zero changes (FR-011).
- `apps/core-api/src/edge/edge.module.ts` — the ONE existing file genuinely modified above the driver boundary, and only its `CONTEXT_DRIVER` provider factory; every OTHER provider/import in that module is untouched.

## What DOES change beyond the first draft's own list (closing gap M1/M2)

- `apps/core-api/webpack.config.js` — a SECOND webpack config (its own `main: cxi-grpc-server.main.ts`, its own `output.path`, its own `generatePackageJson`) is needed for a genuine PRODUCTION build of the server entry point; NOT needed for this feature's own Testcontainers verification, which spawns the server via `ts-node` directly (research.md R8) — recorded as a real, separate task (tasks.md), not silently assumed to fall out of "add a target."
- `libs/cxi/proto/cxi.proto` needs a resolvable filesystem path at runtime for BOTH the ts-node-spawned test server and (later, for a real build) the webpack-bundled one; `libs/cxi/src/grpc/proto-path.ts` exports one resolution helper both consult, handling the `__dirname` difference between a `ts-node`-run source file and a bundled output (research.md, M2).
