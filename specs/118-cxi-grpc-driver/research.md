# Phase 0 Research: CXI-2 gRPC Context Driver

**Revision note (2026-08-17)**: this document was substantially rewritten after an Opus review found the first draft's central feasibility claims did not hold against the actual code (a silently-broken realtime fan-out, an impossible synchronous-cache design for an async capability check, and a DI-graph cost estimate that undercounted what `IncidentsService` actually requires). Every decision below was re-verified by reading the real module/provider graph, not re-derived from the first draft's assumptions. The review's own findings are cited by number (B1-B5, H1-H6, M1-M6) so the corrected reasoning is traceable to what prompted it.

## R1: The server is a second bootstrap entry point inside `apps/core-api`, importing a deliberately narrow module — NOT `EdgeModule`, and NOT a new Nx app

**Decision**: `apps/core-api/src/edge/cxi-grpc-server.main.ts` bootstraps a NEW, narrow `CxiGrpcServerModule` (`apps/core-api/src/edge/cxi-grpc-server.module.ts`) — verified against the real provider graph, its full import list is:

```ts
@Module({
  imports: [
    AppConfigModule.forRoot(),  // @Global, libs/config — env/zod config, needed fresh in this independent process
    PersistenceModule,          // @Global, libs/persistence — PrismaService
    AuthModule.forRoot(),       // @Global, libs/auth — OpenFgaService
    EventsModule,                // @Global, libs/events — OutboxService (+ OutboxRelayWorker, see below)
    AnalyticsModule,             // @Global — AnalyticsService (IncidentsService's own real dependency)
  ],
  providers: [
    IncidentsService,
    // Provided directly, NOT imported from OnboardingModule/VettingModule —
    // the EXACT pattern incidents.module.ts's own header comment already
    // documents for the identical reason (those modules import
    // IncidentsModule, so importing them back would be a cycle; each is a
    // stateless leaf over global providers, so a second instance is
    // semantically identical, not a second source of truth).
    MailerService,
    AdmissionGateService,
    // A dependency-free leaf (RealtimePublisher's own class comment) —
    // provided directly here rather than via RealtimeModule, deliberately
    // (R9 below): RealtimeModule also provides RealtimeGateway, a
    // @WebSocketGateway with no defined behavior in a createMicroservice()
    // bootstrap with no HTTP adapter attached — untested and unnecessary,
    // since this process needs the PUBLISHER, never a gateway of its own.
    RealtimePublisher,
    PostgresContextDriver,
    ContextDriverGrpcController, // the @GrpcMethod adapter — see R2
  ],
})
export class CxiGrpcServerModule {}
```

`EdgeModule` is deliberately NOT imported — it would pull in `TriggersModule` → `DiagnosisModule` → `VettingModule` (the cycle `edge.module.ts`'s own header comment documents) purely to reach `PostgresContextDriver`, none of which that class needs.

**Rationale**: The first draft of this research document estimated this second bootstrap as cheap based on `IncidentsModule`'s own file having "no imports" — true, but incomplete: `IncidentsModule` provides `MailerService`/`AdmissionGateService` DIRECTLY (confirmed by reading `incidents.module.ts` in full) precisely so it needs no imports for those two, but `IncidentsService`'s own constructor (confirmed by reading `incidents.service.ts:114-122`) additionally requires `PrismaService`, `OutboxService`, `OpenFgaService`, `RealtimePublisher`, and `AnalyticsService` — five genuinely external, `@Global`-module-provided dependencies the first draft did not account for. The review's Question A finding that "the DI graph forces booting most of core-api anyway" does NOT hold once the import list is `IncidentsModule`'s OWN five global dependencies rather than `EdgeModule` (which drags in three more whole feature modules for nothing this class needs) — five `@Global` modules, each providing one focused capability (config, Prisma, OpenFGA, the outbox, analytics), is a materially different and much narrower cost than "reconstruct AppModule's globals list."

**Named, accepted side effect**: `EventsModule` unconditionally also provides `OutboxRelayWorker` (confirmed: `libs/events/src/events.module.ts`'s own `providers` array) — the driver server process therefore runs a SECOND, independent outbox-relay loop alongside `core-api`'s own. This is accepted, not avoided: Constitution Principle III already requires the outbox relay to be safe under multiple concurrent replicas (any horizontally-scaled `core-api` deployment already runs one `OutboxRelayWorker` per HTTP replica), so a second instance here is a duplicate of an already-required-to-be-safe pattern, not a new risk this feature introduces. `AnalyticsModule`'s own `IncidentAnalyticsListener` is a similar duplicate-consumer case; unlike the relay it is NOT already proven duplicate-safe (a second listener could double-count a product-analytics event) — but `AnalyticsService` already has a documented, already-exercised inert mode ("product analytics disabled (no key and/or no ANALYTICS_ID_SALT)", confirmed live in this session's own test output) that this feature's own Testcontainers scope relies on by simply not configuring analytics credentials for the driver server process — a real deployment enabling analytics would need to consciously decide whether the driver process should also run it, recorded here as a named follow-up decision, not solved now.

**Alternatives considered** (unchanged conclusion from the first draft, re-verified): a genuinely separate Nx app requiring `IncidentsService`/`RealtimePublisher` extraction into a shared library — still rejected as disproportionate; `app.connectMicroservice()` attached to the EXISTING `main.ts`'s own process — still rejected as not out-of-process at all (this was a straw-man framing in the first draft per the review's own note; the corrected framing is simply that a `connectMicroservice()` NEVER calling `.listen()` on the SAME bootstrap as the HTTP server would share the HTTP server's process, which is what makes it non-separate — a distinct entry file, per R1's actual decision, is what makes the two genuinely separate processes).

## R2: `@nestjs/microservices`' gRPC transport (unchanged from the first draft) — buy-vs-build

**Decision**: unchanged — `Transport.GRPC` via `@nestjs/microservices`, backed by `@grpc/grpc-js`/`@grpc/proto-loader`. The server side exposes `ContextDriverGrpcController` (a plain NestJS provider with `@GrpcMethod('ContextDriverService', 'Append')`-decorated methods, one per RPC) that delegates to the injected `PostgresContextDriver`.

**Rationale**: unchanged from the first draft — the Constitution names `@nestjs/microservices` explicitly as an adopt-don't-reinvent building block.

**Version pin (M6)**: `@grpc/grpc-js@1.14.4` and `@grpc/proto-loader@0.8.1` are ALREADY present in `pnpm-lock.yaml` as `@nestjs/terminus`'s own transitive peers (verified) — `apps/core-api/package.json` pins the SAME versions explicitly rather than letting a fresh resolution risk a second, divergent copy in the store.

## R3: Payload crosses the wire as a JSON string, NOT `google.protobuf.Struct` — corrected from the first draft

**Decision**: `DriverEvent.payload` is `string payload_json` in the proto contract (a JSON-stringified `Record<string, unknown>`), encoded/decoded by one shared `libs/cxi/src/grpc/payload-codec.ts` module (`JSON.stringify`/`JSON.parse`, nothing more).

**Rationale**: The first draft chose `google.protobuf.Struct` reasoning it was "zero extra serialization work" and avoided "two encoding layers" — both claims were wrong (the review's H5 finding, verified independently: `Struct`'s own per-key recursive message encoding is not cheaper than one `JSON.stringify`, and it is LOSSY for `Record<string, unknown>` — every number becomes a double with no integer/float distinction, `undefined`-valued keys are dropped, and `Date`/`Buffer`/`BigInt`/`NaN`/`Infinity` have no representation in the Struct↔JSON mapping at all). Today's in-process drivers store payloads exactly as `JSON.stringify`/a Prisma JSON column would produce them; `Struct` would silently change that fidelity for the gRPC form alone, and the conformance suite's own payload shapes (`{text: string}`) are far too simple to ever catch the difference. A plain JSON string is lossless, requires one `JSON.stringify`/`JSON.parse` pair (fewer total operations than `Struct`'s field-by-field conversion), and needs no well-known-types dependency.

**Alternatives considered**: `google.protobuf.Struct` (the first draft's choice) — rejected per the above, a real correctness regression risk for a claimed performance benefit that does not exist. A custom typed proto message enumerating every known `edge.*` payload shape — rejected as scope creep: `DriverEvent.payload` is deliberately opaque at the `ContextDriver` interface level (CXI-1's own design), and a driver-level contract has no business knowing what an `edge.finding` vs. an `edge.hypothesis` payload looks like.

## R4: `ContextDriverUnavailableError` (unchanged), plus a precise, corrected status-code mapping (H1/H2)

**Decision**: `libs/cxi/src/driver.ts` gains `ContextDriverUnavailableError` (unchanged from the first draft). The mapping (`libs/cxi/src/grpc/error-codes.ts`, shared by client and server) is corrected to THREE explicit cases, not the first draft's "everything else is Unavailable":

| gRPC status | Client-side result |
|---|---|
| `ABORTED` (10) | `new ContextDriverConflictError(scope, expectedSeq)` — reconstructed from the CLIENT's OWN request arguments (the values it already holds, having sent them), never parsed off the wire. |
| `NOT_FOUND` (5) | `new ContextDriverNotFoundError(scope)` — same: reconstructed from the client's own request scope. |
| `UNAVAILABLE` (14), `DEADLINE_EXCEEDED` (4), `CANCELLED` (1), or a channel-level connect failure with no status at all | `new ContextDriverUnavailableError(scope, cause)` — the driver never got a chance to evaluate the request. |
| Any other code (`UNKNOWN` (2), `INTERNAL` (13), `RESOURCE_EXHAUSTED` (8), …) | Re-thrown as a plain `Error` carrying the server's own message, UNCHANGED shape-wise from how `PostgresContextDriver`'s own "any OTHER error propagates as-is, never mis-labeled" rule already treats a genuine DB failure (`postgres-context-driver.ts`'s own `read()` catch block) — NOT relabeled `ContextDriverUnavailableError`, because the request WAS evaluated and genuinely failed; calling that "unreachable" would falsely invite an unsafe blind retry. |

**Rationale — corrects two real bugs in the first draft** (H1, H2): (1) The first draft proposed reconstructing `{scope, expectedSeq}` from "a small JSON blob in the gRPC status details" — verified against `@grpc/grpc-js`'s actual API: `ServiceError.details` IS the plain status message string, there is no structured-details channel `@nestjs/microservices`/`grpc-js` populate automatically, so this mechanism as described does not exist. It is also unnecessary: the CLIENT already holds `scope` and `expectedSeq` — they were its own call's arguments — so no wire-level reconstruction is needed at all; the fix is simpler than the original design, not more complex. (2) The first draft's "every other status code → Unavailable" would have mislabeled a genuine server-side failure (e.g. a real Postgres error inside the wrapped driver) as "the driver could not be reached," inverting FR-007's actual intent (distinguishing a refused request from an unreached one) for exactly the failure case where getting this right matters most.

**Message-size limit (H3)**: both the server (`ContextDriverGrpcController`'s microservice options) and the client (`GrpcContextDriver`'s channel options) pin `grpc.max_send_message_length`/`grpc.max_receive_message_length` explicitly to 16 MiB (matching this codebase's own already-established artifact/body-size ceiling elsewhere, not `@grpc/grpc-js`'s 4 MiB default) — spec.md's own edge case ("a very large read... must not silently truncate") is directly addressed by this pin plus a `RESOURCE_EXHAUSTED` status mapping to a distinct, honest error (falling into the "any other code" row above — re-thrown as a plain `Error`, never silently swallowed as a truncated success).

## R5: `GrpcContextDriver` construction is async — an explicit `connect()` factory, not a synchronous constructor with a same-tick cache (corrects a real bug, B2)

**Decision**: `GrpcContextDriver` has NO public constructor performing I/O. Construction is:

```ts
export class GrpcContextDriver implements ContextDriver {
  readonly name = 'grpc';
  private cachedCapabilities?: DriverCapabilities;
  private constructor(private readonly client: ContextDriverGrpcClient) {}

  static async connect(endpoint: string): Promise<GrpcContextDriver> {
    const client = buildGrpcClient(endpoint); // channel construction only, no RPC yet
    const driver = new GrpcContextDriver(client);
    driver.cachedCapabilities = await driver.fetchCapabilities(); // the ONE real RPC; throws ContextDriverUnavailableError on failure
    return driver;
  }

  capabilities(): DriverCapabilities {
    if (!this.cachedCapabilities) throw new Error('GrpcContextDriver.capabilities() called before connect() resolved');
    return this.cachedCapabilities;
  }
  // append/read/head/setPresence/listPresence unchanged in shape from the first draft
}
```

`edge.module.ts`'s DI factory becomes `await GrpcContextDriver.connect(endpoint)` (FR-008's fail-fast IS this call — a rejected promise fails the factory, which fails NestJS bootstrap, exactly as intended). The conformance-suite harness (R8) uses the SAME `connect()` factory, never a bare `new`.

**Rationale**: The first draft's `new GrpcContextDriver(endpoint); await driver.capabilities();` cannot work — `capabilities()` is synchronous on the `ContextDriver` interface (feature 117), so `await`-ing its return value awaits a non-Promise and resolves on the next microtask having thrown or returned nothing meaningful; the async `GetCapabilities` RPC the design actually needs to run has no `await` point in that snippet at all (confirmed by re-reading `libs/cxi/src/driver.ts`'s own interface: `capabilities(): DriverCapabilities`, not `Promise<DriverCapabilities>`). A private constructor plus a static async factory is the standard TypeScript idiom for "this object cannot exist in a valid state without an async step" — it makes "call `capabilities()` before `connect()` resolves" a compile-time impossibility for any caller going through the public API, and the one remaining runtime case (a caller holding a reference across an interleaved failure) throws a clear, diagnosable error rather than returning `undefined`.

## R6: proto-loader options are pinned explicitly and shared (H4)

**Decision**: One exported constant, `libs/cxi/src/grpc/loader-options.ts`:

```ts
export const CXI_PROTO_LOADER_OPTIONS = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true } as const;
```

imported by BOTH the server's `@nestjs/microservices` options and the client's `@grpc/proto-loader` call — never independently re-specified.

**Rationale**: `@grpc/proto-loader` does not default to JS-native `number`/snake_case — without `longs: Number`, every `int64` field (`seq`, `version`, `freshness_ms`, `ttl_ms`, `last_active_ms`, `expected_seq`, `since_seq` — seven fields, confirmed by re-reading `contracts/cxi.proto`) arrives as a `Long` object or a string, and the conformance suite's own numeric comparisons (`expect(seqs[i]).toBeGreaterThan(seqs[i-1])`, `(e.seq ?? -1) > a.seq`) would silently do STRING comparison instead of numeric — `"10" < "9"` — a real, previously-unaddressed correctness bug the review caught (H4). `longs: Number`'s own precision ceiling (`Number.MAX_SAFE_INTEGER`, 2^53) is accepted deliberately — the SAME ceiling `TimelineEvent.seq` already crosses over the existing REST API today (a JS `number`, per `@landfall/contracts`), so this is not a new limitation CXI-2 introduces, merely the same one made explicit here. `keepCase: true` avoids a second, undocumented naming translation between the checked-in `snake_case` proto and the `camelCase` TypeScript field names the codec modules already handle explicitly.

## R7: Unix domain socket endpoint — confirmed to work, with two operational notes added (Question F)

**Decision**: unchanged from the first draft — `CXI_ENDPOINT=unix:///path/to/socket.sock`, passed through verbatim to `@grpc/grpc-js`'s `Server.bindAsync()`/`Client` constructor, both of which resolve `unix:` URIs natively (confirmed: no blocking limitation found).

**Two operational notes, added per the review** (not blockers, but real and previously unrecorded): (1) `bindAsync()` does NOT unlink a stale socket file left behind by a crashed prior process — `cxi-grpc-server.main.ts`'s own startup sequence unlinks the target path (if it exists) before binding, and the Testcontainers harness (R8) does the same in its own teardown/setup, so a stale file from a previous test run can never wedge the next one. (2) `ServerCredentials.createInsecure()` over a Unix socket means filesystem permissions ARE the entire access-control boundary for this form — recorded here explicitly, alongside the Constitution Check's existing mTLS-deferred note for a real TCP deployment, since this is the actual security boundary the form THIS feature builds relies on.

## R8: the integration harness's real-subprocess spawn, corrected to the actual runtime shape needed (M3)

**Decision**: `apps/core-api/test/integration/cxi-grpc-server-process.ts` spawns the server via `ts-node`'s transpile-only mode against the real TypeScript source — NOT a prebuilt bundle (`cxi-grpc-server.main.ts` has no build output to spawn against in the fast local/CI test loop) — matching how this monorepo already runs TypeScript entry points without a separate compile step elsewhere in its Jest/ts-node tooling:

```
process.execPath, ['-r', 'ts-node/register/transpile-only', '-r', 'tsconfig-paths/register', 'apps/core-api/src/edge/cxi-grpc-server.main.ts'],
{ env: { ...process.env, TS_NODE_PROJECT: 'apps/core-api/tsconfig.app.json', CXI_ENDPOINT: `unix://${socketPath}` } }
```

inheriting the SAME Testcontainers-derived environment variables (`DATABASE_URL`, `REDIS_URL`, and whatever else `bootstrap.ts` already writes into `process.env` for the main app under test) so the spawned server process talks to the identical ephemeral Postgres/Redis instances the calling spec's own `core-api` app does.

**Rationale**: The first draft's "structurally mirrors `McpProcess`" (R8, unchanged decision to reuse ITS shape: spawn, wait-for-ready, capture stdout/stderr, clean teardown) was correct in spirit but glossed over a real difference the review caught (M3): `McpProcess` spawns a PREBUILT `.mjs` from a published npm package (`landfall-cli`), which needs no runtime transpilation; `cxi-grpc-server.main.ts` is TypeScript inside a project using `emitDecoratorMetadata` (NestJS's own requirement) and `tsconfig-paths`-based module resolution, neither of which a plain `node` invocation of the raw `.ts` file would handle. `ts-node/register/transpile-only` (already a monorepo devDependency, used elsewhere in this repo's own tooling) is the correct, already-available mechanism — no new dependency, no build step, and "transpile-only" is deliberately chosen over full type-checking to keep the process startup fast in a test loop that already type-checks the same source via `pnpm typecheck` separately. Readiness is judged by the first successful `GetCapabilities()` call (mirroring R5's own startup-check semantics) with a generous timeout (60s, matching `McpProcess`'s own bound) since a full NestJS microservice boot under `ts-node` is slower than `McpProcess`'s much smaller target program.

## R9: `RealtimePublisher` in the driver server process is bound to a Redis-backed emitter, not left unbound — closes a silent realtime-fan-out failure (B1, the review's most serious finding)

**Decision**: `cxi-grpc-server.main.ts`'s own bootstrap sequence, after the Nest application context is created, constructs a fresh `ioredis` connection from the SAME `AppConfigService.redisUrl` this process already has, wraps it in `@socket.io/redis-emitter`'s `Emitter` class, and calls `app.get(RealtimePublisher).bind(emitter)` — BEFORE the gRPC microservice starts accepting requests. `PostgresContextDriver.append()`'s existing post-commit `this.realtime.publishIncidentEvent(...)` call (feature 117's own R12d fix) is untouched; it now reaches a real, working publish path instead of the `if (!this.server) return;` silent no-op it would otherwise hit in a process with no bound Socket.IO server.

**Rationale — this closes a genuine, review-found regression, not a hypothetical one**: verified directly against `apps/core-api/src/realtime/realtime.publisher.ts` — `publishIncidentEvent`'s FIRST line is `if (!this.server) { return; }`, and `this.server` is set ONLY by `RealtimeGateway.afterInit()`, which only ever runs in a process that boots a real Socket.IO namespace. The driver server process (R1) deliberately does NOT do that (no `RealtimeGateway`, no HTTP adapter). Left unfixed, EVERY `append()` routed through the gRPC driver would silently lose its realtime broadcast — directly falsifying spec.md's own SC-001 and US1's first Acceptance Scenario ("every existing edge/context-frame behavior... works exactly as it does against the in-process driver"), and would fail `edge-live-investigation.integration-spec.ts`'s own live-fan-out assertion the moment that spec is run against the gRPC form (added to this feature's own verification scope specifically to catch this — see quickstart.md).

`@socket.io/redis-emitter` is the deliberate choice, not an improvised one: it is the companion package to `@socket.io/redis-adapter`, which `RedisIoAdapter` (`apps/core-api/src/realtime/redis-io.adapter.ts`) already wires into the REAL core-api HTTP process's own Socket.IO server, using the DEFAULT key/channel convention (no custom `key` option passed) — confirmed by reading that file. `Emitter`'s public API (`.to(room).emit(event, payload)`) is the exact chainable shape `RealtimePublisher.bind()`'s type signature (`Server | Namespace`) expects and the ONLY methods `publishIncidentEvent`/`publishPresenceUpdated` actually call — so an `Emitter` instance satisfies the calling code's real runtime contract even though it is not literally a Socket.IO `Server`. Because both packages share the SAME default Redis key convention, an event emitted from the driver process's `Emitter` is received by ANY replica's `RedisAdapter`-backed real Socket.IO server with zero extra configuration — this is exactly the pattern the two packages are published to support, not a novel integration.

**Alternatives considered**: add the appended event to `AppendResponse` and have `GrpcContextDriver` (the CLIENT, inside the real HTTP process) publish it — rejected: requires a proto change, duplicates the "is this a genuinely new write, not a replay" branching logic `PostgresContextDriver.attemptAppend()` already gets right (feature 117 R12d), and moves a projection/fan-out decision back into client code the interface boundary is supposed to keep out of. Scoping realtime fan-out out of CXI-2 entirely and amending SC-001 to admit it — rejected: this would silently ship a feature that satisfies its own written success criteria on paper while failing the exact live-collaboration behavior (see a finding land on every participant's screen in real time) this whole platform exists to provide; closing it for real, at the cost documented above, is not disproportionate to what it protects.

## R10: `libs/config`'s `AppConfigService` gains two new accessors, and the two configuration keys' interaction is specified (M4)

**Decision**: `AppConfigService` gains `contextDriver: 'postgres' | 'grpc'` (reads `CONTEXT_DRIVER`, defaulting to `'postgres'`) and `cxiEndpoint: string | undefined` (reads `CXI_ENDPOINT`). `edge.module.ts`'s factory branches on `contextDriver === 'grpc'` explicitly, NOT on "is `cxiEndpoint` set" alone — so `CONTEXT_DRIVER=grpc` with no `CXI_ENDPOINT` set is a CONFIGURATION ERROR (the factory throws a clear "CXI_ENDPOINT is required when CONTEXT_DRIVER=grpc" error at bootstrap, satisfying FR-008's "fail fast and clearly"), rather than silently falling back to the in-process driver as the first draft's `cxiEndpoint`-only branch would have done.

**Rationale**: the first draft's data-model.md keyed the branch ENTIRELY off `cxiEndpoint`'s presence, which the review correctly noted means a typo'd or half-configured `CONTEXT_DRIVER=grpc` (with `CXI_ENDPOINT` accidentally unset) would silently and successfully boot against the in-process driver — the OPPOSITE of what an operator setting `CONTEXT_DRIVER=grpc` actually asked for, and a real production footgun this feature's own FR-008 exists to prevent for the "endpoint unreachable" case; the "endpoint unspecified" case deserves the identical fail-fast treatment, not a silent fallback.
