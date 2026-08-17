# Quickstart: CXI Context Driver Interface (CXI-1)

## Automated verification (what CI/local test runs prove)

1. `pnpm nx test cxi` — `libs/cxi` unit tests (pure, no infra): capability-shape checks, the in-memory driver's own conformance run.
2. `pnpm nx test:integration core-api -- --testPathPattern=postgres-context-driver` — the SAME conformance suite run against `PostgresContextDriver` via Testcontainers (real Postgres + Redis).
3. `pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame` — feature 116's own regression spec, re-run UNMODIFIED, proving `readFrame`/`readDelta`/`search` behave identically now that they go through `ContextDriver` instead of calling Prisma/Redis directly (SC-001).
4. `pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame-inmemory` — the SAME assertions as (3), but with `CONTEXT_DRIVER` overridden to `InMemoryContextDriver` via `overrideProvider` in the test module — the direct proof that the port is genuinely swappable (US1's Independent Test), not merely internally refactored.
5. Root `pnpm typecheck`/`pnpm lint`/`pnpm test` — full monorepo regression, same bar every prior feature in this session held (zero new failures beyond this feature's own pre-existing environmental flakes, if any, named explicitly).

## Manual verification (things a test run can't fully prove)

1. **A real retry, by hand**: with `core-api` running against a real Postgres, use a debugger or a temporary log line to pause `PostgresContextDriver.append()` between its idempotency-table check and its `timeline_events` insert; from a second terminal, trigger a second `append()` call with the SAME idempotency key (e.g. two `edge/join` calls with a manually-crafted duplicate key via a small script). Confirm exactly one `timeline_events` row exists afterward and both calls' HTTP responses report the same `agentInstanceId`/join outcome.
2. **Driver swap sanity check**: with `CONTEXT_DRIVER` overridden via NestJS `TestingModule.overrideProvider` to `InMemoryContextDriver` (test config ONLY — there is no environment variable or other production-reachable way to select it, per FR-014/research.md R7), join a war room and post a finding; confirm the presence list and the edge-contribution portion of `readFrame`/`readDelta` match what the same sequence produces against the real Postgres driver. This is scoped to the edge/presence surface both drivers implement (research.md R1/R6) — it does not exercise incident-lifecycle fields (title/severity/status) that only Postgres receives from other domains; see `edge-context-frame-inmemory.integration-spec.ts` for the automated version of this exact check.
3. **Cross-tenant refusal, live**: as two different organizations' sessions, attempt to read one org's incident context using the other org's session token (mirrors feature 043's adversarial battery) — confirm a byte-identical refusal/empty response for both drivers, not just in the conformance suite.

## What this feature does NOT require verifying (explicitly out of scope)

- Any gRPC/`.proto` round trip — CXI-1 ships no out-of-process transport.
- A `tacnode` or `redis-streams` driver — not built in this feature.
- Semantic/embedding search correctness — unchanged, still the existing keyword-match fallback.
