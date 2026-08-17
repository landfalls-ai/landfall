# Quickstart: CXI-2 gRPC Context Driver

**Revision note (2026-08-17)**: steps 4-5 below were split and step 6 added after an Opus review found the first draft only ever re-ran the two named integration specs with `CONTEXT_DRIVER` left UNSET — which proves SC-005 (the default is unchanged) but proves nothing at all about the gRPC form's own behavioral parity (SC-001). The review's most serious finding (B1: the gRPC server process's realtime broadcast would silently no-op with no Socket.IO server bound in-process) is exactly the class of bug a conformance-suite pass alone cannot catch, since that suite makes no realtime assertions — closing this gap needed a concrete, named test run, not just a note.

## Automated verification (what CI/local test runs prove)

1. `pnpm nx test cxi` — `libs/cxi`'s own new pure unit tests: `grpc-error-codes.spec.ts` (the error/status-code mapping table, both directions, asserted via `instanceof ContextDriverConflictError`/`instanceof ContextDriverNotFoundError` — not `.name` string equality, which would pass against a shape-compatible-but-wrong class), `grpc-payload-codec.spec.ts` (round-trip fidelity, including the values `google.protobuf.Struct` would have lost), the `ContextDriverUnavailableError` class shape.
2. `pnpm nx test core-api -- --testPathPattern=grpc-context-driver` — `GrpcContextDriver`'s own unit tests against a mocked gRPC client (fast, no process spawn); same `instanceof` discipline as (1) on every thrown-error assertion.
3. `pnpm nx test:integration core-api -- --testPathPattern=cxi-grpc-driver-conformance` — spawns a REAL `cxi-grpc-server.main.ts` subprocess wrapping a REAL `PostgresContextDriver` (Testcontainers Postgres + Redis), points `GrpcContextDriver` at it, and runs `libs/cxi/conformance/conformance-suite.ts` — UNMODIFIED — against it (SC-002).
4. `pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame` / `edge-live-investigation` — re-run UNMODIFIED with `CONTEXT_DRIVER` left unset, proving the default is byte-identical to today (SC-005, FR-005).
5. **`CXI_ENDPOINT=unix:///tmp/cxi-quickstart.sock CONTEXT_DRIVER=grpc pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame`** (the SAME spec as step 4, this time pointed at a real spawned gRPC server) — proves SC-001's edge/context-frame half concretely, not just via the conformance suite's own narrower assertions.
6. **`pnpm nx test:integration core-api -- --testPathPattern=edge-live-investigation-grpc`** — the NEW companion spec that re-runs `edge-live-investigation.integration-spec.ts`'s own cross-instance realtime-fan-out scenario against the gRPC form specifically. This is the step that actually exercises research.md R9's fix (binding `RealtimePublisher` to a `@socket.io/redis-emitter`-backed emitter in the server process) — a conformance-suite-only verification would pass with that fix entirely absent, since the suite has no realtime assertions.
7. Root `pnpm typecheck`/`pnpm lint`/`pnpm test` — full monorepo regression, including the ONE deliberately-updated pre-existing spec (`room-state-exclusivity.structural.spec.ts`, per spec.md's Assumptions section) and every other pre-existing spec passing unmodified.

## Manual verification (things a test run can't fully prove)

1. **A real two-process run, by hand**: start `pnpm nx run core-api:serve-cxi-grpc-server` (the new bootstrap entry point) pointed at a real local Postgres/Redis, then start `core-api`'s normal HTTP server with `CONTEXT_DRIVER=grpc CXI_ENDPOINT=unix:///tmp/cxi.sock` — join a war room, post a finding, confirm it behaves identically to the default in-process driver.
2. **A killed-server recovery check**: with the two-process setup above running, kill the gRPC server process mid-session, confirm the NEXT driver call fails with `ContextDriverUnavailableError` (visible as a clear error, not a hang or a generic 500 with no useful message), then restart the server process and confirm subsequent calls succeed again without restarting `core-api` (edge case from spec.md).
3. **A startup-failure check**: start `core-api` with `CONTEXT_DRIVER=grpc` pointed at a socket path with nothing listening; confirm the application fails to boot with a clear, actionable error (FR-008), rather than starting and failing confusingly on the first request.

## What this feature does NOT require verifying (explicitly out of scope)

- Any real TCP/network deployment, mTLS, or a Helm/sidecar manifest.
- A `tacnode` or any other real third-party out-of-process backend.
- Enabling `CONTEXT_DRIVER=grpc` in any real environment (`dev`/`prod`).
