# Quickstart / verification results

**Feature**: `20260825-service-extraction-roadmap` | **Recorded**: 2026-08-25 (local machine, Docker Desktop, worktree)

Honest scope note (analyze finding C1): AWS dev cutover has NOT been exercised — all cutover switches ship OFF and the Caddy handles ship commented-ready, per FR-013. What follows is what was actually verified, and how.

## Verified live, against real containers (Testcontainers: Postgres + Redis + NATS + OpenFGA + MailHog, LocalStack S3 where noted)

| Story | Evidence | Result |
|-------|----------|--------|
| US1 queue path | `diagnosis-queue-mode.integration-spec.ts`: human `POST .../diagnose` in queue mode → outbox → 1s relay → durable JetStream consumer in a REAL `WorkerAppModule` boot → `executeRun` → terminal event ordered on the timeline (1.6s end to end); back-dated redelivered job dropped with no second run | PASS (2/2) |
| US4 role ownership | `background-roles.integration-spec.ts`: `BACKGROUND_ROLES=none` API process starts no relay timer and sweep bodies issue zero queries; a role-bearing worker process starts the relay and executes the same sweeps | PASS (3/3) |
| US2 isolated ingest | `trigger-ingest-app.integration-spec.ts`: real `IngestAppModule` boot; generic token-guarded `POST /triggers` and Opsgenie secret-hash path open the same incidents (verified through core-api's own read API); unauthenticated and wrong-secret deliveries refused with nothing written | PASS (4/4) |
| US3 split realtime | `realtime-split.integration-spec.ts`: core-api booted in `REALTIME_MODE=remote` mounts NO gateway; an event appended over core-api HTTP reaches a socket.io client connected to the separately-booted gateway process via the Redis emitter/adapter pair; bad-session refusal identical to the single-process contract | PASS (3/3) |
| US5 direct upload | `artifact-grants.integration-spec.ts` (LocalStack S3): grant → client PUT direct to store → finalize verifies size/sha256/type and appends the standard `artifact.shared` (listed + openable like a base64 share); single-use (410 on reuse), nothing-uploaded 400, digest-mismatch 422 with object deletion, policy refusals at grant time | PASS (5/5) |
| US5 kill switch | `artifacts-module-registration.spec.ts` (unit, deterministic): flag off/absent/non-exact → grant controller not in module metadata (routes do not exist); exactly `'true'` mounts it | PASS (3/3) |
| Legacy byte-identity | Entire pre-existing suite runs with every switch at its default: 132 core-api unit suites + `realtime.integration-spec.ts` (in-process gateway, cross-replica fan-out) all green post-change | PASS |
| Build artifact | `nx run core-api:build` emits all four bundles (`main.js`, `worker.main.js`, `trigger-ingest.main.js`, `realtime-gateway.main.js`) — the compose `APP_ENTRY` contract is real | PASS |

## Rollback drill (SC-008)

Every switch defaults OFF and the legacy suite passing IS the drill's other half: the same binaries with unset env reproduce pre-extraction behavior (proven per-switch by the specs above toggling env per boot). Config-only reversal on AWS = SSM change + `redeploy_compose` target; Caddy handles re-commented.

## Not exercised here (deliberate, recorded)

- The full interactive UI tour (`pnpm dev:up` + browser + Ollama investigation) — the container-level specs above cover every extracted seam the tour would; the Ollama single-invocation constraint makes it a poor fit for this automated pass.
- AWS dev deploy + cutover: post-merge step per the repo's deploy flow. Checklist for the operator: merge → `deploy-aws-dev.yml` builds/starts the three new compose services (log groups already declared) → verify `/health/ready` on 3011/3012/3013 via SSM → flip switches one story at a time (SSM + `redeploy_compose`; Caddy uncomment for US2/US3) → run one signed webhook per provider and one live WS round-trip (FR-009).
- Fly/K8s: three best-effort Fly tomls added (non-gating per Clarifications); the Helm chart is single-service-shaped and was left untouched (recorded, non-gating).

## Fresh-base rebuild (2026-08-25, second pass)

`origin/dev` moved 14 commits (Keycloak enablement, request-storm fixes, the signals credential-proxy, Go-CLI ship records, `apps/landing` deletion). Per operator direction the implementation was re-applied from scratch on a branch cut from current `origin/dev`:

- Ten commits re-applied; one conflict (`.specify/feature.json`), four textual overlaps merged clean (Caddyfile, dev `main.tf`, lockfile).
- One semantic drift found and fixed (design-review F17): dev's new `IncidentResolveRevocationListener` live reactor, inside the worker's module graph via `EdgeModule → SignalsProxyGrantModule`, now carries the `reactors` role gate like its four siblings.
- Re-verified on the new base: full workspace gate green (lint+typecheck+test, 39 projects — `apps/landing` no longer exists); `core-api:build` emits all four entrypoint bundles; integration battery 28/28 — diagnosis-queue-mode 2/2, background-roles 3/3, trigger-ingest-app 4/4, realtime-split 3/3, artifact-grants 5/5, legacy realtime 3/3, diagnosis-autostart 1/1, base64 artifacts 7/7.
