# Implementation Plan: Platform Hardening — Config Validation, CORS/Helmet, Distributed Rate Limiting, Tracing Wiring

**Branch**: `20260819-121558-platform-hardening` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260819-121558-platform-hardening/spec.md`

## Summary

Bundles four already-diagnosed High-priority code-review findings (GitHub issues #166, #167,
#170, #171) into one coordinated hardening pass across `core-api` and `sandbox-worker` (the only
two backend apps left after `apps/gateway`/`apps/billing` were removed — verified, not assumed).
Phase 0 research (`research.md`, 21 decision points, six material corrections) found that several
of the issues' own suggested mechanisms do not survive contact with the live source — most
importantly, three of the four stories' "obvious" fixes (repoint a constant, use an existing
`AppConfigService` accessor, wrap a service method) are blocked by the same underlying constraint:
**Nest evaluates module metadata, decorator arguments, and `static register()` calls before any
injector exists**, so a class of fixes that look like simple accessor swaps are actually "resolve
this value at the one point in the boot/request lifecycle where it's mechanically reachable"
problems. This plan is written against the corrected mechanisms, not the issues' original text.

1. **Config validation** (#166): add `PORT` (dual-default-safe) and the two OTEL variables that
   actually do something (`OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER`) to the zod schema; route
   the three feature-flag modules and the OTEL bootstrap through the schema's exported `validate()`
   function (the only thing reachable pre-DI), not through `AppConfigService` (unreachable there).
2. **Tracing** (#167): extend `withSpan` to accept attributes; wrap `IncidentsService
   .appendEventInTx` and the real (detached) body of `DiagnosisService.startRun`'s investigation
   task; convert 6 real bare-`fetch` calls across 4 files (3 issue-named files + 1 the issue
   predates) to `tracedFetch`.
3. **Distributed rate limiting** (#170): a small hand-written `ThrottlerStorage` on the existing
   `ioredis` dependency (not the `@nestjs/throttler-storage-redis` package — see Constitution
   Check), reusing `SharedRateWindow`'s lazy-connect/fail-open idiom exactly; fail-open implemented
   as an explicit catch inside `increment` (the library itself has none); a `skipIf` health-probe
   exemption; two integration test helpers that reach into the old in-memory storage's internals
   rewritten against a key-prefix scheme.
4. **CORS/helmet** (#171): a pure, unit-testable allow-list function consumed by both
   `core-api/src/main.ts`'s `enableCors` and `RedisIoAdapter.createIOServer` (not the
   `@WebSocketGateway` decorator, which can't reach config); `helmet` added to `sandbox-worker`
   with default options (not core-api's SPA/Socket.IO-specific relaxations).

## Technical Context

**Language/Version**: TypeScript 5.9 (strict mode), Node.js (NestJS 11 / `@nestjs/throttler` 6.5.0 installed)
**Primary Dependencies**: `@nestjs/config` + `zod` (`libs/config`), `@opentelemetry/*` + `@nestjs/terminus` (`libs/observability`), `@nestjs/throttler` + `ioredis` (`apps/core-api`), `helmet` (new to `apps/sandbox-worker`)
**Storage**: Redis (new use: distributed rate-limit counters, via the existing `ioredis` client pattern — no new datastore)
**Testing**: Jest unit specs (bare construction + mocks, this repo's established single-service idiom) + Testcontainers integration specs (`apps/core-api/test/integration`, real Postgres/Redis/NATS)
**Target Platform**: `core-api` and `sandbox-worker`, both NestJS services on Fly.io/AWS ECS behind a load balancer
**Project Type**: Backend hardening within the existing NestJS monorepo (no new service, no new UI)
**Performance Goals**: No new latency budget beyond "a rate-limit check costs at most one Redis round trip" (already true of `SharedRateWindow`/`SloBurnRateCache` today); tracing spans must not materially lengthen the operations they wrap
**Constraints**: Must not change either service's live default port; must not stop the OpenTelemetry SDK's own `process.env.OTEL_TRACES_EXPORTER` read from working; must not break the two integration spec files that reach into the current in-memory throttler storage
**Scale/Scope**: 4 stories, 2 apps, ~10 existing files edited, 2 new small in-repo modules (a `ThrottlerStorage` implementation, a CORS allow-list function), 1 additive `withSpan` signature change — no new persisted domain entities, no new migration

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

- **I. Buy/Adopt Over Build** — PASS, with a recorded evaluation. The obvious "buy" move for Story
  3 is `@nestjs/throttler-storage-redis`. Rejected in favor of a ~40-line hand-written
  implementation of the single-method `ThrottlerStorage` interface, because: (a) this codebase
  already owns two structurally identical, working Redis coordination primitives
  (`SharedRateWindow`, `SloBurnRateCache`) using a lazy-connect/fail-open idiom the package does not
  share — adopting the package would mean running *two* different Redis connection-lifecycle
  patterns in the same service; (b) the interface to satisfy is one method
  (`increment(key, ttl, limit, blockDuration, throttlerName)`); (c) FR-013's fail-open behavior
  must live inside the storage itself (the guard has no try/catch), which means writing
  custom logic regardless of which storage class it wraps — at that point the package buys
  nothing but an extra dependency and a second connection pattern to reason about. This is the
  narrow case Principle I anticipates ("build only where a proven component doesn't fit the
  existing shape"), not a default-to-build choice. Every other piece of this feature adopts
  existing, already-adopted infrastructure (`@nestjs/throttler`, `@nestjs/config`+`zod`,
  OpenTelemetry, `helmet`, `ioredis`) with no new library category introduced.
- **II. Security & Multi-Tenant Isolation First** — PASS. Story 3 closes a real abuse-resistance
  gap (rate limiting that was divisible by replica count) on internet-facing surfaces (MCP
  connector, SNS trigger). Story 4 narrows CORS from allow-all-with-credentials to an explicit
  allow-list and adds baseline security headers to the one service with none. Neither story
  touches tenant isolation (RLS, authz) directly — this is transport/perimeter hardening, not a
  tenancy change.
- **III. Built for Scale & Statelessness From Day One** — PASS, and this is the story that most
  directly serves this principle: replacing an in-process (single-node-assumption) rate-limit
  store with a shared one is exactly "no single-node assumptions," corrected from a real violation
  the source issue identified.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A. No incident timeline, projection, or
  audit-entry shape changes. Story 2 adds *tracing* spans (operational telemetry), which is
  distinct from and does not touch the event-sourced audit trail.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. No new state-changing/remediation
  action is introduced; this feature touches bootstrap, guards, and middleware, not the
  approval-gated action surface.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Uses Nest's own `ThrottlerModule`,
  `ConfigModule`/zod validation, ready-made `helmet`/`cors` Express middleware idioms, and
  `@nestjs/terminus`-based health checks — no bespoke framework-equivalent is introduced.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows specify → clarify → plan
  (with Phase 0 research verified against live source, not assumed) → mandatory senior design
  review → tasks → analyze → implement. No published OpenAPI/SCIM/event contract changes (this
  feature adds no new endpoint and changes no request/response shape), so the "contracts kept in
  sync" gate has nothing new to update; the closest analogue — the `ThrottlerStorage` interface and
  the CORS allow-list function's signature — are recorded in `contracts/` per Phase 1 below and
  unit-tested directly.
- **Integration requirements (v1.2.0)** — N/A, and explicitly recorded as such in spec.md's
  Assumptions: this feature adds no new externally-facing integration (telemetry source, cloud
  account, comms provider, auth provider, source-control provider). It hardens wiring for
  integrations that already exist. The four-part gate does not apply.

**Result: PASS, one recorded buy-vs-build deviation (Principle I, Story 3), justified above and in
Complexity Tracking.**

## Project Structure

### Documentation (this feature)

```text
specs/20260819-121558-platform-hardening/
├── plan.md              # This file
├── research.md          # Phase 0 output — 21 decision points, verified against live source
├── data-model.md         # Phase 1 output — config schema deltas (no new persisted entities)
├── quickstart.md         # Phase 1 output — manual + automated verification steps
├── contracts/            # Phase 1 output — internal interface contracts (no new HTTP endpoints)
│   ├── throttler-storage.md
│   └── cors-allow-list.md
└── checklists/
    └── requirements.md
```

### Source Code (repository root)

No new app or library is created. This is an edit-in-place hardening pass across the existing
monorepo layout:

```text
libs/config/src/
├── config.schema.ts          # + PORT (optional), OTEL_SDK_DISABLED, OTEL_TRACES_EXPORTER
└── app-config.service.ts      # + port, otelSdkDisabled, otelTracesExporter accessors

libs/observability/src/
├── propagation.ts             # withSpan gains optional attributes param
└── telemetry.ts               # reads OTEL_* via libs/config's validate(), not raw process.env

apps/core-api/src/
├── main.ts                    # helmet unchanged; enableCors uses new allow-list fn; PORT via DI
├── app.module.ts              # ThrottlerModule.forRoot -> forRootAsync w/ Redis storage + skipIf
├── mcp-gateway/
│   ├── mcp-gateway.module.ts  # enablement via config validate(), not raw process.env
│   └── mcp-throttle.guard.ts  # handleRequest override resolves limit from AppConfigService
├── selfmon/
│   ├── selfmon.module.ts      # enablement via config validate()
│   └── selfmon.service.ts     # bare fetch -> tracedFetch
├── tenant-idp/tenant-idp.module.ts  # enablement via config validate()
├── sso/keycloak-admin.service.ts    # 3x bare fetch -> tracedFetch
├── integrations/github-repo-mapping.service.ts  # bare fetch -> tracedFetch
├── incidents/incidents.service.ts   # appendEventInTx wrapped in withSpan
├── diagnosis/diagnosis.service.ts   # startRun's inner IIFE wrapped in withSpan
├── realtime/redis-io.adapter.ts     # createIOServer applies CORS allow-list
└── cors/                            # NEW: pure allow-list builder (shared by main.ts + adapter)
    └── cors-allow-list.ts

apps/core-api/src/rate-limit/       # NEW: hand-written Redis ThrottlerStorage
└── redis-throttler-storage.ts

apps/core-api/test/integration/
├── mcp-connector.integration-spec.ts     # drainThrottle rewritten for key-prefix storage
└── opsgenie-ingest.integration-spec.ts   # drainRouteThrottle rewritten for key-prefix storage

apps/sandbox-worker/
├── package.json                # + helmet dependency
└── src/main.ts                 # + app.use(helmet())

libs/self-monitoring/src/cert.ts   # bare fetch -> tracedFetch (via the existing injectable binding)

.env.example                    # + PORT, OTEL_SDK_DISABLED, OTEL_TRACES_EXPORTER
```

**Structure Decision**: No new app, library, or top-level directory. All changes land inside
`libs/config`, `libs/observability`, `apps/core-api`, and `apps/sandbox-worker`, following each
existing project's own module/service conventions. Two small new files
(`apps/core-api/src/cors/cors-allow-list.ts`, `apps/core-api/src/rate-limit/redis-throttler-storage.ts`)
are added as plain, dependency-light modules inside `core-api` rather than new `libs/*` packages,
because neither is reused outside `core-api` today — extracting a library for a single consumer
would be premature generalization the codebase doesn't otherwise practice for feature-scoped code.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|---------------------------------------|
| Hand-written `ThrottlerStorage` instead of adopting `@nestjs/throttler-storage-redis` (Principle I) | FR-013's fail-open behavior must be custom code regardless (the guard has no try/catch around storage calls); this codebase already has two working, structurally identical Redis lazy-connect primitives to extend the pattern from | Adopting the package still requires wrapping/subclassing it to add fail-open, running a *second* Redis connection-lifecycle pattern alongside `SharedRateWindow`/`SloBurnRateCache` for no net reduction in code owned, and its own connection options don't expose the `lazyConnect`/lifecycle shape FR-014 requires matching |

## Phase 0: Outline & Research

Complete. See [research.md](./research.md) — 21 numbered decision points (R0–R20) plus a
corrections summary table, each grounded in a live-source citation (file + line). Six corrections
were material enough to change what this plan designs (R3, R4, R6, R8, R9, R15); spec.md was
updated in place to reflect all of them before this plan was written, so every FR/AS/SC referenced
below already reflects the corrected mechanism, not the original issue text.

## Phase 1: Design & Contracts

Complete. See:
- [data-model.md](./data-model.md) — no new persisted domain entities; documents the config
  schema deltas (the closest thing to "data" this feature introduces) and the shape of the two new
  small in-repo types (`ThrottlerStorage` implementation, CORS allow-list function).
- [contracts/throttler-storage.md](./contracts/throttler-storage.md) — the `ThrottlerStorage`
  interface this feature implements, its fail-open contract, and the key-prefix scheme integration
  tests depend on.
- [contracts/cors-allow-list.md](./contracts/cors-allow-list.md) — the pure allow-list function's
  signature and the two call sites (`main.ts`, `RedisIoAdapter`) that must both use it.
- [quickstart.md](./quickstart.md) — manual verification steps (malformed `PORT` boot failure,
  cross-origin rejection, replica-shared rate limit, `sandbox-worker` headers) plus the automated
  test commands this plan's tasks will run.

**Post-Phase-1 Constitution re-check**: unchanged from the pre-Phase-0 check above — Phase 1
design did not introduce any new dependency, service, or principle-relevant surface beyond what
was already evaluated (the `ThrottlerStorage` buy-vs-build call). Result stands: **PASS**, one
recorded deviation.

## Senior Design Review

*(Filled in after the constitution v1.3.0-mandated review, before `/speckit-tasks` proceeds. Do
not skip — see CLAUDE.md and the constitution's Development Workflow & Quality Gates section.)*

**Status: PENDING** — recorded here as a placeholder; this section will be replaced with the
review's findings and their resolutions once it has run.
