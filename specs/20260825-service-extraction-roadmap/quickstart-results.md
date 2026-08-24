# Quickstart / verification results

**Feature**: `20260825-service-extraction-roadmap` | **Recorded**: 2026-08-25 (local machine, Docker Desktop, worktree)

Honest scope note (analyze finding C1; superseded by the "PR #2008 review round" section below): as of review round 1 the template ships the ACTIVE extracted topology — the live-route verification remains the post-merge deploy step, evidenced in the deployment log appended after it runs. What follows is what was actually verified, and how.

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
- AWS dev deploy + cutover — VALIDATED against the actual deploy mechanics (2026-08-25, pre-PR): `deploy-aws-dev.yml` is a lightweight redeploy that explicitly re-renders NOTHING (its own comment: "no .env, no docker-compose.yml/Caddyfile fetch") — so the merge alone ships the new image but does NOT start the three services. Two pre-existing blockers were found and fixed during this validation:
  1. The rendered compose SSM parameter would have exceeded its HARD 8192-char Advanced-tier ceiling (9216 stripped chars) — the cutover apply would have failed outright. Fixed permanently: the parameter is now stored gzip+base64 (9216 → 2752 chars) with symmetric decode in both consumers (`redeploy_compose` provisioner + `user_data` first-boot fetch); `terraform validate` green.
  2. Because `user_data_replace_on_change = true`, the user_data decode change marks the dev INSTANCE for replacement on the next UNTARGETED apply — deliberate, survivable post-RDS (DB/cache managed), but the plan must be read before any full apply; the cutover below never touches the instance.

  Operator checklist, in order:
  1. Merge → `deploy-aws-dev.yml` builds/pushes the core-api image (4 bundles) and restarts the EXISTING services.
  2. One targeted apply (never untargeted here): `terraform apply -target=module.logging -target='module.app_instance.aws_ssm_parameter.docker_compose' -target='module.app_instance.null_resource.redeploy_compose'` — creates the 3 log groups, writes the gzipped compose, re-renders on the box, `compose up -d` starts background-worker/trigger-ingest/realtime-gateway (switches still OFF; core-api behavior unchanged).
  3. Verify `/health/ready` on 3011/3012/3013 via SSM.
  4. Flip switches one story at a time (SSM + the same redeploy target; Caddy uncomment for US2/US3), with one signed webhook per provider and one live WS round-trip (FR-009).
- Fly/K8s: three best-effort Fly tomls added (non-gating per Clarifications); the Helm chart is single-service-shaped and was left untouched (recorded, non-gating).

## Fresh-base rebuild (2026-08-25, second pass)

`origin/dev` moved 14 commits (Keycloak enablement, request-storm fixes, the signals credential-proxy, Go-CLI ship records, `apps/landing` deletion). Per operator direction the implementation was re-applied from scratch on a branch cut from current `origin/dev`:

- Ten commits re-applied; one conflict (`.specify/feature.json`), four textual overlaps merged clean (Caddyfile, dev `main.tf`, lockfile).
- One semantic drift found and fixed (design-review F17): dev's new `IncidentResolveRevocationListener` live reactor, inside the worker's module graph via `EdgeModule → SignalsProxyGrantModule`, now carries the `reactors` role gate like its four siblings.
- Re-verified on the new base: full workspace gate green (lint+typecheck+test, 39 projects — `apps/landing` no longer exists); `core-api:build` emits all four entrypoint bundles; integration battery 28/28 — diagnosis-queue-mode 2/2, background-roles 3/3, trigger-ingest-app 4/4, realtime-split 3/3, artifact-grants 5/5, legacy realtime 3/3, diagnosis-autostart 1/1, base64 artifacts 7/7.


## Observability-offload cross-check (2026-08-25, pre-PR, operator question)

Asked whether the observability stack (otel-collector, prometheus, alertmanager, loki, promtail, grafana) was already offloaded to a dedicated EC2 by the keycloak-on-rds session: **no trace of it exists in git anywhere** — not on `origin/dev`, not on `origin/keycloak-on-rds` (its only delta is the already-merged #2004 Keycloak enablement), and the local keycloak-on-rds worktree is clean with no relevant stash. The observability containers are still services of the app-instance compose template on every branch. If that session changed live AWS without committing, the next `redeploy_compose` would REVERT it (the SSM-rendered compose is authoritative); verifying live AWS state needs the operator-gated AWS CLI. An actual offload would also relieve the compose-size ceiling permanently — it composes well with this feature but is its own spec.


## US7 addendum to the operator checklist (2026-08-25)

The cutover apply now ALSO creates the observability instance. Amended step 2, still never untargeted:
`terraform apply -target=module.network -target=module.logging -target=module.observability -target='module.app_instance.aws_ssm_parameter.docker_compose' -target='module.app_instance.aws_ssm_parameter.promtail_config' -target='module.app_instance.null_resource.redeploy_compose'`
READ THE PLAN before approving: anything that pulls `aws_instance.app` into the graph replaces the app instance (its user_data changed twice this feature — gzip decode + removed fetches — and the scrape SG attaches via `extra_security_group_ids`). The SG attachment and the instance replacement can be taken deliberately as their own step. Then verify: the five containers healthy on the obs instance (SSM), `/health/ready` on 3011/3012/3013, one signed webhook per provider, one live WS round-trip, and every URL check against `https://api.landfalls.ai` (canonical; never `api-dev.`).


## PR #2008 review round — deploy posture change (2026-08-25)

The independent review enforced FR-009/SC-007 literally, so the staged flag-flip plan is gone: the deployed template IS the extracted topology (Caddy routes active; core-api pinned to BACKGROUND_ROLES=none / REALTIME_MODE=remote / DIAGNOSIS_EXECUTION=queue; both public entrypoints pinned to BACKGROUND_ROLES=none). The operator checklist simplifies to: merge → deploy workflow ships images → ONE targeted apply (network SGs + logging + observability module + compose/promtail params + redeploy; read the plan — anything pulling `aws_instance.app` replaces it; if it does, include `-target='module.app_instance.aws_eip.app'` in the SAME apply so api-dev's address re-associates — review round 2's follow-up) → verify. Verification set unchanged: five obs containers healthy, /health/ready on 3011/3012/3013, one signed webhook per provider through the LIVE Caddy route, one live WS round-trip through the LIVE /socket.io route, all against https://api.landfalls.ai. Rollback of any story: revert its template lines + redeploy_compose (config-only, no rebuild).
