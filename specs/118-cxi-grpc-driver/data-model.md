# Phase 1 Data Model: CXI-2 gRPC Context Driver

## The wire contract

See `contracts/cxi.proto` (checked in at `libs/cxi/proto/cxi.proto`) for the full proto3 definition. Every field maps 1:1 to `libs/cxi/src/types.ts`'s existing shapes (feature 117) — this document is the MAPPING table, not a restatement of the proto itself.

| TypeScript (`libs/cxi/src/types.ts`) | Proto (`cxi.v1`) | Note |
|---|---|---|
| `ContextScope{tenantId, incidentId}` | `ContextScope{tenant_id, incident_id}` | snake_case, standard proto3 convention |
| `DriverEvent{seq?, type, actorType?, actorId?, occurredAt?, payload}` | `DriverEvent` | `payload: Record<string,unknown>` ↔ `google.protobuf.Struct` (research.md R3) |
| `AppendResult{seq, version}` | `AppendResponse` | identical |
| `HeadResult{seq, version, freshnessMs}` | `HeadResponse` | identical |
| `PresenceRecord` | `PresenceRecord` | identical field-for-field |
| `DriverCapabilities` | `DriverCapabilities` | identical field-for-field |

## Error mapping (research.md R4)

| `ContextDriver` error (`libs/cxi/src/driver.ts`) | gRPC status code | Direction |
|---|---|---|
| `ContextDriverConflictError` | `ABORTED` (10) | Server: thrown by `PostgresContextDriver.append()` → caught by the server adapter → re-thrown as a gRPC `ABORTED` `RpcException`. Client: caught by `GrpcContextDriver` → re-thrown as `ContextDriverConflictError`, reconstructing `{scope, expectedSeq}` from the error's own `details` metadata (a small JSON blob in the gRPC status details, NOT a parsed message string — contracts/cxi-driver-interface.md's own "never by message string" rule, carried forward). |
| `ContextDriverNotFoundError` | `NOT_FOUND` (5) | Same shape, `{scope}` in details. |
| *(any other failure — network refusal, timeout, a malformed/incompatible server, a genuine crash)* | `UNAVAILABLE` (14), `DEADLINE_EXCEEDED` (4), or any code not in the two rows above | Client: `ContextDriverUnavailableError` (NEW — research.md R4) — never re-thrown as either of the two driver-specific errors above, since the driver never got a chance to actually evaluate the request. |

`error-codes.ts` (`libs/cxi/src/grpc/`) owns this table in code, imported by BOTH the server adapter and the client adapter — one mapping, never two independently-maintained copies that could drift.

## New TypeScript surface

```ts
// libs/cxi/src/driver.ts — ADDITIVE (feature 117's two existing error classes unchanged)
export class ContextDriverUnavailableError extends Error {
  constructor(scope: ContextScope, cause: unknown) { ... }
}
```

```ts
// libs/cxi/src/grpc/error-codes.ts — NEW, pure, no NestJS/grpc-js import in its own
// TYPES (the actual grpc.status enum values are plain numbers, no runtime dependency)
export const GRPC_STATUS_FOR_CONFLICT = 10; // ABORTED
export const GRPC_STATUS_FOR_NOT_FOUND = 5; // NOT_FOUND

export function grpcStatusForError(e: unknown): { code: number; details: string } | null { ... }
export function errorForGrpcFailure(scope: ContextScope, status: { code: number; details?: string }): Error { ... }
```

```ts
// libs/cxi/src/grpc/payload-codec.ts — NEW, pure
export function structFromPayload(payload: Record<string, unknown>): unknown /* google.protobuf.Struct shape */;
export function payloadFromStruct(struct: unknown): Record<string, unknown>;
```

```ts
// apps/core-api/src/edge/grpc-context-driver.ts — NEW
export class GrpcContextDriver implements ContextDriver {
  readonly name = 'grpc';
  constructor(endpoint: string) { /* builds a @grpc/grpc-js client via @nestjs/microservices' ClientGrpc, or a direct grpc-js client */ }
  capabilities(): DriverCapabilities; // cached from the LAST GetCapabilities() call — see below
  append(...): Promise<AppendResult>;
  read(...): Promise<DriverEvent[]>;
  head(...): Promise<HeadResult>;
  setPresence(...): Promise<void>;
  listPresence(...): Promise<PresenceRecord[]>;
}
```

**`capabilities()` is synchronous on the `ContextDriver` interface (feature 117) but the RPC is async.** `GrpcContextDriver` resolves this by calling `GetCapabilities()` ONCE during construction (the same call `edge.module.ts`'s startup connectivity check already makes — research.md R5) and caching the result; `capabilities()` returns the cached value synchronously thereafter. This is safe because a driver's own declared capabilities are not expected to change over its lifetime (feature 117's own two drivers both return a `const` from `capabilities()`) — a genuinely dynamic capability set is out of scope for CXI-2, same as it was for CXI-1.

## DI wiring shape (`edge.module.ts`)

```ts
{
  provide: CONTEXT_DRIVER,
  useFactory: async (config: AppConfigService, postgresDriver: PostgresContextDriver) => {
    const endpoint = config.cxiEndpoint; // reads CXI_ENDPOINT; undefined when CONTEXT_DRIVER !== 'grpc'
    if (!endpoint) return postgresDriver; // FR-005 — byte-identical default
    const driver = new GrpcContextDriver(endpoint);
    await driver.capabilities(); // research.md R5 — throws on unreachable, failing NestJS bootstrap (FR-008)
    return driver;
  },
  inject: [AppConfigService, PostgresContextDriver],
}
```

## What does NOT change

- `libs/cxi/src/types.ts`, `libs/cxi/src/in-memory-driver.ts`, `libs/cxi/conformance/conformance-suite.ts` — untouched.
- `apps/core-api/src/edge/postgres-context-driver.ts` — wrapped verbatim by the new server adapter, zero modification.
- `apps/core-api/src/edge/room-state.port.ts`, `edge.service.ts` — zero changes (FR-011); both already program against the `ContextDriver` interface, which `GrpcContextDriver` also implements.
- `RealtimePublisher`, `IncidentsService` — reused as-is by the new server bootstrap's own module wiring, not modified.
