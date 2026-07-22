# Implementation Plan: Incident Trigger Gateway + Read-Only Telemetry & Simulation Harness

**Branch**: `002-trigger-telemetry-sim` | **Date**: 2026-07-22 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/002-trigger-telemetry-sim/spec.md`

## Summary

Build the Phase 0 substrate on top of the existing base platform (feature 001): a **trigger gateway** that turns a Datadog/CloudWatch-alarm payload (or a manual trigger) into a tenant-scoped incident seeded on the event-sourced timeline; a **read-only, credential-proxied data-access layer** (per-source **plugins** returning **raw** provider data + a thin envelope; no normalization) that callers — and, later, feature 003's sandboxed dashboard code — query without ever holding source credentials; and a **LocalStack simulation harness** (scenario engine + telemetry simulator) that drives the canonical **CloudFront 5xx / origin-rollback** story through baseline → fault → recovery, doubling as a deterministic **eval suite**. Strictly **read-only** — no writes/remediation (constitution Principle V). New capability is added as NestJS modules in `core-api` plus two new libs (`@landfall/signals`, `@landfall/simulation`); AWS is emulated by **LocalStack** with the adapter reaching it via endpoint config only (no prod creds).

## Technical Context

**Language/Version**: TypeScript 5 on Node.js 22 (NestJS 11) — same toolchain as feature 001
**Primary Dependencies**: `@aws-sdk/client-cloudwatch`, `-cloudwatch-logs`, `-elastic-load-balancing-v2`, `-ecs`, `-cloudfront`, `-cloudtrail` (read APIs, endpoint-configurable → LocalStack); `@datadog/datadog-api-client` (read APIs, base-URL-configurable → mock); reuse `@landfall/persistence` (incidents/timeline), `@landfall/events` (outbox/CQRS), `@landfall/auth` (tenant context), `@landfall/observability` (audit, tracing), `@landfall/contracts`, `@landfall/config`
**Storage**: PostgreSQL (existing incident/timeline/audit tables; new: per-tenant **ingest token** on Organization, and scenario/eval run records). No new datastore.
**Testing**: Jest + integration via **Testcontainers** incl. the **LocalStack** module (`@testcontainers/localstack`); scenarios run as evals in the existing `test:integration` target/CI job
**Target Platform**: Linux containers; local dev adds a **LocalStack** container (+ a mock Datadog HTTP endpoint) to `deploy/docker`
**Project Type**: Web-application backend (adds modules to `core-api` + shared libs); no new frontend in this feature
**Performance Goals**: trigger → incident < 5 s (SC-001); timeline event → realtime client < 2 s (SC-010); scenario runs deterministically/repeatably (SC-008)
**Constraints**: **read-only** everywhere (no external mutation reachable — FR-007/FR-022); **credential-proxied** source access (callers never hold source/prod creds — FR-008); tenant-scoped + audited; **no production AWS/credentials** — LocalStack only (SC-006)
**Scale/Scope**: Phase 0 = one incident type (CloudFront 5xx), two adapters (Datadog, CloudWatch/AWS); designed so more adapters (Coralogix, Grafana/Prometheus) and scenarios are additive

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.* Constitution **v1.0.0** (ratified).

| Principle | Status | How this plan complies |
|---|---|---|
| **I. Buy/adopt over build (CNCF-first)** | ✅ | Adopt **LocalStack** (AWS emulation), the **AWS SDK** + **Datadog API client** (source access), **Testcontainers** (integration/eval). We build only Landfall's core: the raw-data plugins + registry, the credential-proxy, trigger normalization, and the scenario/eval engine. `research.md` records options. |
| **II. Security & multi-tenant isolation first** | ✅ | Ingest tokens are per-tenant + hashed (reuse SCIM-token pattern); triggers scoped to tenant, cross-tenant rejected + audited; **credential-proxied** source access (FR-008) so no caller/sandbox holds prod creds; data access tenant-scoped + auditable. |
| **III. Built for scale & statelessness** | ✅ | Trigger + query paths stateless; work off the existing event backbone + outbox; adapters are stateless clients; the sim harness is dev/CI-only. |
| **IV. Event-sourced truth & auditability** | ✅ | Trigger + threshold/change events append to the incident's append-only timeline with actor + **provenance** (FR-020/021); source access is audited. |
| **V. Human-in-the-loop / agents propose-not-write** | ✅ | **Read-only is a hard guardrail** (FR-007, FR-022) — no remediation/write path exists. Strongest fit: the whole feature is investigation-only. |
| **VI. Monorepo & NestJS discipline** | ✅ | New libs `@landfall/signals`, `@landfall/simulation`; new `core-api` modules (triggers, signals, timeline-watcher) using Guards/Interceptors/config as usual. |
| **VII. Spec-driven, test-backed; scenarios-as-evals** | ✅ | Scenarios are deterministic evals in CI (FR-018/019, SC-008/009) — exactly the §13 / Principle VII "scenarios double as evals" mandate. |

**Post-Phase-1 re-check:** PASS (see end). No violations; nothing outside Landfall's core is hand-built.

## Project Structure

### Documentation (this feature)

```text
specs/002-trigger-telemetry-sim/
├── plan.md              # this file
├── research.md          # Phase 0 — technology decisions (LocalStack, AWS SDK, DD client, testcontainers)
├── data-model.md        # Phase 1 — entities (Trigger, EntityRef, SignalQuery/Result, ChangeEvent, Scenario, run/eval, IngestToken)
├── quickstart.md        # Phase 1 — run the CloudFront 5xx scenario locally + as an eval
├── contracts/           # Phase 1 — trigger API, signals-query interface, scenario, timeline event types
│   ├── trigger-api.yaml
│   ├── signals-query.md
│   ├── scenario.md
│   └── timeline-events.md
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── triggers/            # ingest endpoint (POST /triggers), ingest-token guard, payload normalization
│                        #   (Datadog/CloudWatch alarm + manual) → entity + severity → create incident + first event
├── signals/             # signals-query module: in-process SignalsService (read metrics/logs/changes) +
│                        #   a tenant-scoped read endpoint; wraps @landfall/signals with tenant context + audit
└── incidents/watcher/   # timeline-watcher: threshold-crossing / change detection during a scenario →
                         #   append attributed, provenance-carrying timeline events (+ realtime)

libs/
├── signals/             # @landfall/signals — the read-only, credential-proxied data-access layer
│   ├── model/           #   RawResult envelope + EntityRef (NO cross-provider normalization)
│   ├── proxy/           #   credential-proxy: resolves source creds from the secret store; callers pass queries only
│   ├── registry/        #   plugin registry (enumerate connected plugins; route invoke)
│   └── plugins/         #   datadog/ (read API → mock), cloudwatch/ (CloudWatch, Logs, ELBv2, ECS, CloudTrail → LocalStack) — return RAW
└── simulation/          # @landfall/simulation — scenario engine + telemetry simulator + eval assertions
    ├── scenarios/       #   cloudfront-5xx.ts (baseline→fault→recovery definition)
    ├── simulator/       #   drives LocalStack (PutMetricData, log events, ALB target health, CloudTrail deploy) on a timeline
    ├── runner/          #   deterministic phase runner (replayable, parameterized)
    └── evals/           #   golden-scenario assertions (entity, root-cause signals, recovery)

deploy/docker/
└── docker-compose.yml   # add `localstack` (CloudFront/CloudWatch/ELBv2/ECS/WAF/CloudTrail/S3) + a mock Datadog HTTP endpoint

apps/core-api/test/integration/
├── trigger.integration-spec.ts    # trigger → incident + first event; ingest-token auth; cross-tenant reject
├── signals.integration-spec.ts    # RAW read via both plugins (against LocalStack); read-only + credential-proxy
└── cloudfront-5xx.eval-spec.ts     # run the scenario as an eval (baseline→fault→recovery assertions)
```

**Structure Decision**: Extend `core-api` with three modules (triggers, signals, timeline-watcher) and add two libs — `@landfall/signals` (the credential-proxied read layer, production runtime) and `@landfall/simulation` (the harness/evals, dev/CI-only). This keeps the integration-test harness (single `core-api` app + Testcontainers) working, matches monorepo discipline, and separates the reusable read library from the dev-only simulation code. The read layer is a **lib, not a service**, so feature 003's engine can consume it in-process through the proxy; a thin read endpoint is added for the frontend/clients.

## Complexity Tracking

No constitution violations. One deliberate scoping note:

| Deviation | Why | Simpler alternative rejected because |
|---|---|---|
| Two libs (`@landfall/signals` + `@landfall/simulation`) rather than one | The read layer is production runtime code consumed by future features; the simulation harness is dev/CI-only and must never ship in a prod path | One lib would entangle dev-only simulation code (and its LocalStack assumptions) with the production read path. |

## Post-Design Constitution Re-Check

**PASS.** Read-only is enforced structurally (the `@landfall/signals` public surface exposes only queries; adapters instantiate SDK **read** clients only). The credential-proxy keeps source creds in the secret store, never in caller/sandbox scope. Trigger + threshold events append to the existing append-only timeline with provenance. Scenarios run as deterministic CI evals. Nothing outside Landfall's core is hand-built (LocalStack / AWS SDK / DD client / Testcontainers adopted).

## Phase 2 note

`/speckit-tasks` will slice by the spec's user-story priorities: US1 (trigger→room) → US2 (raw-data plugins + registry) → US3 (sim harness/scenario) → US4 (evals) → US5 (timeline enrichment/realtime). `@landfall/signals` (US2) and the LocalStack simulator (US3) are the critical path; US1 can proceed in parallel against the existing incident backbone.
