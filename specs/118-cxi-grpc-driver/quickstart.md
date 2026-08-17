# Quickstart: CXI-2 gRPC Context Driver

## Automated verification (what CI/local test runs prove)

1. `pnpm nx test cxi` — `libs/cxi`'s own new pure unit tests: `grpc-error-codes.spec.ts` (the error/status-code mapping table, both directions), the `ContextDriverUnavailableError` class shape.
2. `pnpm nx test core-api -- --testPathPattern=grpc-context-driver` — `GrpcContextDriver`'s own unit tests against a mocked gRPC client (fast, no process spawn).
3. `pnpm nx test:integration core-api -- --testPathPattern=cxi-grpc-driver-conformance` — spawns a REAL `cxi-grpc-server.main.ts` subprocess wrapping a REAL `PostgresContextDriver` (Testcontainers Postgres + Redis), points `GrpcContextDriver` at it, and runs `libs/cxi/conformance/conformance-suite.ts` — UNMODIFIED — against it (SC-002).
4. `pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame` / `edge-live-investigation` — re-run UNMODIFIED with `CONTEXT_DRIVER` left unset, proving the default is byte-identical to today (SC-005, FR-005).
5. Root `pnpm typecheck`/`pnpm lint`/`pnpm test` — full monorepo regression.

## Manual verification (things a test run can't fully prove)

1. **A real two-process run, by hand**: start `pnpm nx run core-api:serve-cxi-grpc-server` (the new bootstrap entry point) pointed at a real local Postgres/Redis, then start `core-api`'s normal HTTP server with `CONTEXT_DRIVER=grpc CXI_ENDPOINT=unix:///tmp/cxi.sock` — join a war room, post a finding, confirm it behaves identically to the default in-process driver.
2. **A killed-server recovery check**: with the two-process setup above running, kill the gRPC server process mid-session, confirm the NEXT driver call fails with `ContextDriverUnavailableError` (visible as a clear error, not a hang or a generic 500 with no useful message), then restart the server process and confirm subsequent calls succeed again without restarting `core-api` (edge case from spec.md).
3. **A startup-failure check**: start `core-api` with `CONTEXT_DRIVER=grpc` pointed at a socket path with nothing listening; confirm the application fails to boot with a clear, actionable error (FR-008), rather than starting and failing confusingly on the first request.

## What this feature does NOT require verifying (explicitly out of scope)

- Any real TCP/network deployment, mTLS, or a Helm/sidecar manifest.
- A `tacnode` or any other real third-party out-of-process backend.
- Enabling `CONTEXT_DRIVER=grpc` in any real environment (`dev`/`prod`).
