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

libs/observability/
├── package.json                # + @landfall/config dependency (new, acyclic — see research.md R3)
└── src/
    ├── propagation.ts          # withSpan gains optional attributes param
    └── telemetry.ts            # reads OTEL_* via libs/config's validate(), not raw process.env;
                                 # still leaves process.env.OTEL_TRACES_EXPORTER populated for the
                                 # OTel SDK's own internal read in the 'none' branch (FR-005)

libs/self-monitoring/
├── package.json                # + @landfall/observability dependency (new, acyclic)
└── src/cert.ts                 # bare fetch -> tracedFetch (direct edit, not the binding-site
                                 # alternative research.md R10 also considered — see research.md's
                                 # Senior Design Review Corrections §7 for why the plan picks one)

apps/core-api/src/
├── main.ts                     # helmet unchanged; enableCors uses new allow-list fn; PORT via DI;
│                                # MCP OAuth-routes CORS exemption mounted ahead of enableCors
├── app.module.ts               # ThrottlerModule.forRoot -> forRootAsync w/ Redis storage + skipIf
│                                # (skipIf guards on context.getType() === 'http' — see contract)
├── mcp-gateway/
│   ├── mcp-gateway.module.ts   # enablement via config validate(), not raw process.env
│   ├── mcp-gateway.controller.ts  # MCP routes get their own named throttler + are exempted from
│   │                               # the global default throttler (FR-003a — closes the
│   │                               # double-guard gap the senior design review found)
│   └── mcp-throttle.guard.ts   # handleRequest override resolves limit from AppConfigService;
│                                # constructor explicitly re-applies @InjectThrottlerOptions()/
│                                # @InjectThrottlerStorage() (see contracts/throttler-storage.md)
├── selfmon/
│   ├── selfmon.module.ts       # enablement via config validate()
│   └── selfmon.service.ts      # bare fetch -> tracedFetch
├── tenant-idp/tenant-idp.module.ts  # enablement via config validate()
├── sso/keycloak-admin.service.ts    # 3x bare fetch -> tracedFetch
├── integrations/github-repo-mapping.service.ts  # bare fetch -> tracedFetch
├── incidents/incidents.service.ts   # appendEventInTx wrapped in withSpan
├── diagnosis/diagnosis.service.ts   # startRun's inner IIFE wrapped in withSpan; its existing
│                                     # catch also marks the active span as errored before
│                                     # swallowing (FR-008 correction — wrapping alone isn't enough)
├── realtime/redis-io.adapter.ts     # createIOServer applies CORS allow-list
└── cors/                            # NEW: pure allow-list builder (shared by main.ts + adapter),
    ├── cors-allow-list.ts           # plus the MCP OAuth-routes uncredentialed exemption
    └── mcp-oauth-cors.ts            # NEW: small path-scoped CORS exemption for the MCP OAuth
                                      # discovery/registration/token routes (FR-016 correction)

apps/core-api/src/rate-limit/       # NEW: hand-written Redis ThrottlerStorage (fixed-window —
└── redis-throttler-storage.ts      # see contracts/throttler-storage.md's Semantics section)

apps/core-api/src/edge/session-throttle.guard.ts  # NO code change — inherits shared storage and
                                                    # fail-open automatically (noted, not edited)

apps/core-api/test/integration/
├── mcp-connector.integration-spec.ts     # drainThrottle rewritten (3 call sites) for per-instance
│                                          # key-prefix storage
└── opsgenie-ingest.integration-spec.ts   # drainRouteThrottle rewritten (5 call sites) likewise —
                                           # 8 call sites total across both files, not 6

apps/sandbox-worker/
├── package.json                # + helmet dependency (not in root or apps/core-api's range only)
└── src/main.ts                 # + app.use(helmet()) with DEFAULT options (no CSP/CORP relaxation)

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
| Fixed-window (not sliding-window) semantics in the hand-written storage (added after senior design review) | A correct distributed sliding window needs a per-hit sorted-set scheme or a Lua script for atomicity — meaningfully more code than the one-method interface this pass's storage exists to satisfy | Matching the in-memory default's exact sliding-window behavior was rejected as scope creep for a hardening pass whose point is "shared, not per-node" — not "identical algorithmic behavior, shared." The semantic difference is documented (contracts/throttler-storage.md) and the two integration spec files whose comments were tuned against the old behavior are re-verified, not silently left stale, as part of FR-015 |
| A second, path-scoped CORS exemption for `McpGatewayController`'s public OAuth routes, alongside the general allow-list (added after senior design review) | The general credentialed allow-list would otherwise silently break third-party MCP client OAuth discovery/registration/token exchange, which is public-by-design and does not use credentials | Widening the general allow-list back toward permissive would defeat Story 4's entire purpose; a route-scoped, uncredentialed, wildcard-origin exemption keeps the general policy's credentialed promise intact while not regressing an existing, intentionally-public surface |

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

Performed by an Opus-model review of spec.md + research.md + plan.md + data-model.md +
`contracts/*.md` against live source, per constitution v1.3.0 (binding, before `/speckit.tasks`
proceeds). **Initial verdict: DID NOT PASS as drafted** — 5 must-fix, 6 should-fix, 6 nit. All 17
resolved below; none deferred. Full findings text: `research.md`'s "Senior Design Review
Corrections" section (added after this review, cross-referenced from every corrected FR).

The reviewer independently re-verified ~25 of research.md's own file:line citations against live
source and found them accurate (R0, R1, R3, R4's decorator sites, R6, R7, R9, R11, R12, R14's class
shape, R16, R17, R18, R19 all held up) — the failures it found were in a different place: three
mechanism claims contradicted the *installed packages' actual runtime behavior*
(`@nestjs/config`'s `ConfigService.get`, `@nestjs/throttler`'s global-guard/decorator interaction,
Jest+shared-Redis test isolation), and one contradicted the exact control flow of the code it
proposed to wrap. This is exactly the class of error constitution v1.3.0 exists to catch — each was
internally consistent and confidently written, and each was simply wrong against source.

**Must-fix (5), all resolved:**

1. **`AppConfigService` is boot-frozen, not live-mutable.** `@nestjs/config`'s `ConfigService.get`
   resolves from a validated snapshot captured once at boot (`getFromValidatedEnv`), never
   `process.env`, for any key the schema declares. FR-003/AS-3/SC-002's "without a process restart"
   claim was false. **Resolved**: restated FR-003/AS-3/SC-002 to the real, achievable benefit
   (validation + DI-testability, not live mutability); dropped the unachievable claim.
2. **The global `ThrottlerGuard` double-enforces the MCP routes' stale decorator constant.**
   `@Throttle(...)` metadata on the three MCP routes is read by *both* guards; the global guard's
   copy is the unvalidated import-time constant, capping the effective limit below whatever FR-003's
   live config allows. **Resolved**: added FR-003a — MCP routes get their own named throttler and
   are exempted from the global default throttler, so only `McpThrottlerGuard` enforces a limit on
   them. `mcp-gateway.controller.ts` added to Project Structure.
3. **The test-isolation discriminator was the wrong granularity.** A per-CI-run prefix would merge
   ~85 integration spec files (everything using the shared `onboardUser` helper, which hits an
   already-throttled route) into one shared budget, not just the two files originally named.
   **Resolved**: corrected FR-015/SC-008 and contracts/throttler-storage.md to a per-booted-instance
   discriminator (generated once in the storage's own constructor), with the SC-005 multi-instance
   test explicitly opting into a shared prefix rather than relying on default isolation.
4. **Wrapping the diagnosis IIFE alone doesn't record failure.** The IIFE's existing `catch`
   swallows the error (converts it to a timeline append) rather than rethrowing, so `withSpan`'s own
   error-recording path — which only fires from its *own* catch — never sees it; a failed/timed-out
   run would produce a span that is long but always marked OK, defeating the story's stated purpose.
   **Resolved**: corrected FR-008 to require both changes together — wrapping the body AND having
   the existing catch explicitly mark the active span as errored before swallowing.
5. **`McpThrottlerGuard`'s new constructor needs exact parameter-decorator re-application.** A
   subclass constructor doesn't inherit `@InjectThrottlerOptions()`/`@InjectThrottlerStorage()`
   metadata from the base class; omitting it is a hard boot-time DI failure, not a silent bug (and
   not limited to storage, as research.md's original R14 framing implied). **Resolved**: FR-003 and
   contracts/throttler-storage.md now state the exact required constructor shape. Also verified
   safe: the new `handleRequest` override does not disturb the guard's existing `getTracker`
   override — confirmed independent.

**Should-fix (6), all resolved:**

6. R2's ordering claim was backwards — `ConfigModule.forRoot()` synchronously loads and validates
   `.env` *before* the three `register()` calls run (it's placed first in `AppModule.imports`), not
   after. The chosen mechanism (`validate()`) still works, but for a different reason than stated.
   **Resolved**: noted as a load-bearing ordering invariant (`AppConfigModule.forRoot()` must stay
   first in imports) rather than left uncorrected.
7. Two missing dependency-edge files: `libs/observability/package.json` gains `@landfall/config`
   (FR-005), `libs/self-monitoring/package.json` gains `@landfall/observability` (FR-009) — neither
   was in the original Project Structure list, and the list self-contradicted on whether `cert.ts`
   is edited directly or via a binding-site wrapper. **Resolved**: both package.json files added to
   Project Structure; the direct-edit approach is the one this plan commits to (the binding-site
   alternative would duplicate `cert.ts`'s timeout/redirect logic outside the file that owns it).
8. A second `ThrottlerGuard` subclass, `SessionThrottlerGuard`, was never mentioned. **Resolved**:
   noted in FR-012 and Project Structure — no code change needed (same `getTracker`-only shape as
   the MCP guard before FR-003's override), but now an explicit, verified fact rather than an
   omission.
9. The storage's semantic equivalence to the in-memory default was overstated — fixed-window vs.
   the default's per-hit sliding-window. **Resolved**: documented explicitly as a deliberate
   simplification (contracts/throttler-storage.md's Semantics section, Complexity Tracking), with
   the two integration files' burst-tolerance comments flagged for re-verification, not just rekey.
10. CORS narrowing's blast radius was only checked against in-repo SPAs, not `McpGatewayController`'s
    public OAuth surface (reachable cross-origin today only because of `origin: true`, needed by
    third-party MCP clients, uncredentialed by design). **Resolved**: added a scoped, uncredentialed
    CORS exemption for those five specific routes (FR-016 correction, contracts/cors-allow-list.md,
    Complexity Tracking, quickstart.md).
11. `skipIf` runs for non-HTTP execution contexts too (WebSocket `@SubscribeMessage` handlers under
    the same global guard), and a naive path-matching implementation would throw there. **Resolved**:
    FR-015a and the contract now specify the `context.getType() !== 'http'` guard explicitly.

**Nits (6), all resolved:**

12. `data-model.md`'s and `contracts/cors-allow-list.md`'s `buildCorsOriginCheck` signatures had
    drifted apart. **Resolved**: `data-model.md` aligned to the contract's (correct, testable) shape.
13. "Six call sites" underclaimed — the real count across both rewritten test files is eight.
    **Resolved**: corrected everywhere (FR-015, both contracts, Project Structure) with the full
    line-number enumeration.
14. `quickstart.md` curled a route (`/api/whoami`) that belonged to the already-removed
    `apps/gateway`. **Resolved**: replaced with `/health/live`, which exists on `core-api` today.
15. `noUnusedLocals` will turn the rewritten test files' now-unused `ThrottlerStorageService` type
    imports into typecheck errors. **Resolved**: noted for the implementing task so it isn't
    discovered as a surprise red `typecheck`.
16. `PORT=''` would silently coerce to `0` under a bare `z.coerce.number()`. **Resolved**: FR-001
    and data-model.md now specify `.positive()` on the schema.
17. The storage's provider lifecycle (why constructing it inside the `forRootAsync` factory, not as
    a separate provider, is load-bearing for both `onModuleDestroy` teardown and the test helpers'
    `app.get(ThrottlerStorage, ...)` resolution) was implicit. **Resolved**: made explicit in
    contracts/throttler-storage.md's new "Provider lifecycle" section.

**What the reviewer verified as correct and did not need to change** (so this isn't mistaken for an
unreviewed pass): `validate()`'s standalone callability; `withSpan`'s and `tracedFetch`'s current
signatures; `appendEventInTx` as the correct seam (including its only two callers); the
`ThrottlerModuleOptions` object form's `storage`/`skipIf` support in the actually-installed 6.5.0;
`RedisIoAdapter.createIOServer`'s CORS-merge precedence (verified against `IoAdapter.create`'s real
behavior — the concern that the decorator might win instead was investigated and found
unfounded); `sandbox-worker`'s complete absence of `helmet`; `getTracer()`'s safety pre-init; R3's
OTEL analysis in full; the `observability -> config` dependency edge's acyclicity; and the
buy-vs-build evaluation for Principle I.

**Result: all 17 findings resolved. Proceeding to `/speckit.tasks`.**
