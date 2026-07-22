# Quickstart — Feature 003: Dynamic Dashboard Engine

**Audience**: platform engineers. Shows the intended dev flow; exact commands finalized during
`/speckit-implement`. Builds on features 001 (platform) + 002 (raw-data plugins + LocalStack sim).
Reference implementation the engine is derived from:
`WorkSpacePrivate/dashboard-engine/realtime-engine`.

## Prerequisites
- Feature 001/002 dev stack (`pnpm install`, `pnpm dev:up`, Prisma client) — see root `README.md`.
- The sandbox-worker's isolation runtime available locally (microVM/Kata or a dev fallback — see
  research D2; the worker also runs modules in-process for unit tests, as the reference does).

## 1. Start the stack (adds the sandbox-worker)

```bash
pnpm dev:up                                  # base + localstack + mock-datadog (feature 002)
pnpm nx run persistence:db:generate
pnpm nx serve core-api                        # dashboard REST + orchestration
pnpm nx serve sandbox-worker                  # the isolated runtime sandbox
```

## 2. Drive the engine with the STUB code generator (no real agent)

The engine is agent-agnostic — it's driven by an injected `CodeGenerator` port. Tests/evals inject a
deterministic fixture generator, so you can build a dashboard with no LLM in the loop.

```bash
# Build a dashboard for the canonical CloudFront-5xx incident (feature-002 simulated data)
pnpm nx run simulation:run -- --scenario cloudfront-5xx     # seeds LocalStack + fires the real trigger → incident
curl -XPOST "localhost:3001/o/<slug>/incidents/<id>/dashboard" \
  -H "authorization: Bearer <SESSION>" -H 'content-type: application/json' \
  -d '{"widgets":[
        {"type":"chart","title":"5xx error rate","question":"CloudFront 5xxErrorRate over the fault window"},
        {"type":"stat","title":"Origin p99","question":"origin latency p99 vs baseline"},
        {"type":"logView","title":"eu-west-1 errors","question":"error log lines concentrated in eu-west-1"}
      ]}'
```

For each widget the engine: generates code (stub) → **build-pipeline** compiles + validates imports +
checks the export ABI + signs the manifest → publishes to the registry → the **sandbox-worker**
hash-verifies + runs it → data is fetched through the **feature-002 proxy** (tenant + scope
enforced) → `transform` shapes raw data → validated against the WidgetType contract → a new
dashboard **version** is committed and a **timeline event** appended.

## 3. Watch it live

```bash
# subscribe to the incident dashboard channel (SSE/WS, feature 001 realtime)
curl -N "localhost:3001/o/<slug>/incidents/<id>/dashboard/stream" -H "authorization: Bearer <SESSION>"
# advance the scenario (baseline→fault→recovery); widgets refresh < 2s for all viewers
```

## 4. Prove the security model (the adversarial suite)

Ported from the reference `test/e2e.test.mjs`. Each MUST hold:

```bash
pnpm nx run-many -t test:integration        # includes the dashboard-engine adversarial suite
```

| Try | Expect |
|---|---|
| Honest widget code | 200 · contract-valid data · normalized series (SC-005) |
| Module forges another tenant / an out-of-scope source | **scope-denied** at the wall (403) — server-side (SC-008) |
| Module imports a forbidden host fn (sockets/fs/`fd_write`) | **rejected at build** — never published (SC-001) |
| Tampered artifact (byte flipped) | worker refuses: `sha256 != manifest.hash` (SC-001) |
| No / invalid session | 401 |
| Code loops forever / allocates beyond the limit | killed at the limit; host healthy (SC-002) |
| Code tries fs/network/env/credential access | capability denied (SC-003) |
| Produced data violates the widget contract | rejected → routed to self-debug; never rendered raw (SC-005) |

## 5. Self-debug loop

```bash
# inject a stub generator that errors on attempt 1, succeeds on attempt 2 → widget succeeds after one retry
# inject an always-erroring generator → engine stops at maxAttempts, returns a clean "gave up" (no hang) (SC-004)
```

## 6. Replay a version

```bash
curl "localhost:3001/o/<slug>/incidents/<id>/dashboard/versions"           # list; each links a timeline event
curl "localhost:3001/o/<slug>/incidents/<id>/dashboard/versions/1"         # replay v1's layout + widget defs; live data resolves now
```

## What "done" looks like (traceability)

| Try this | Proves |
|---|---|
| Adversarial suite all green | US1, SC-001/002/003/008, FR-001..006 |
| Stub errors once then succeeds; always-errors → clean give-up | US2, SC-004, FR-007..010 |
| Chart/stat/logView render from the typed library; bad data rejected; no HTML injectable | US3, SC-005, FR-011..013 |
| Advance scenario → widgets update < 2s for all viewers; failed refresh → stale+error | US4, SC-006, FR-014/015 |
| Build → modify → retrieve v1; each version on the timeline; per-widget provenance | US5, SC-007, FR-016..018 |
| Whole flow runs with the stub generator (no LLM) on CloudFront-5xx | SC-009, FR-019/020 |
