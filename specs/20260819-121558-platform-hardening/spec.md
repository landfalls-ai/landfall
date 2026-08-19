# Feature Specification: Platform Hardening — Config Validation, CORS/Helmet, Distributed Rate Limiting, Tracing Wiring

**Feature Branch**: `20260819-121558-platform-hardening`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "Bundle GitHub issues #166, #167, #170, #171 (landfalls-ai/landfall) into one hardening spec, one story per issue — centralized config completeness, tracing pattern wiring, distributed rate limiting, CORS allow-list + missing helmet."

**Source**: GitHub issues [#166](https://github.com/landfalls-ai/landfall/issues/166), [#167](https://github.com/landfalls-ai/landfall/issues/167), [#170](https://github.com/landfalls-ai/landfall/issues/170), [#171](https://github.com/landfalls-ai/landfall/issues/171) — all `bug`, `nestjs-review`, `priority:p1`, already diagnosed in a prior code-review pass, tracked in the monday.com Bugs Queue with status "Awaiting Review". This spec bundles all four into a single hardening pass because they touch overlapping surfaces (`main.ts` bootstraps, `libs/config`, the guard/module layer) and ship together more safely as one coordinated change than as four interleaved PRs.

**Scope correction (verified against live source, not assumed from the issues as filed)**: Issues #166, #170, and #171 were filed against a state of the codebase that included `apps/gateway` and `apps/billing`. Per this repo's own `CLAUDE.md` ("What this repo is" section) and confirmed directly with `find apps -maxdepth 1 -type d`, **both apps no longer exist** — `gateway` was a demo scaffold (one `/whoami` route), `billing` was an empty `@Module({})`; core-api now owns the entire REST surface and the Socket.IO `/realtime` namespace. Every requirement below is rescoped to the apps that actually exist today: `core-api`, `sandbox-worker`, and the three Vite SPAs (`web`/`marketing`/`landing`, none of which are in scope for this backend-only hardening pass). Any fix that the original issue described as needed in `apps/gateway` or `apps/billing` is dropped as moot, not resurrected.

## Clarifications

### Session 2026-08-19

*(Run autonomously per explicit operator authorization to execute specify→clarify→plan→tasks→analyze→implement without pausing for interactive confirmation. Each answer below is this session's own deliberate decision — reasoned and recorded, not skipped — since no live user is present to consult mid-pipeline.)*

- Q: When the Redis-backed rate-limit store is unreachable, should `core-api`'s general API limiter and the MCP gateway's guard fail open (allow the request, log the failure) or fail closed (reject the request), and should the two surfaces differ? → A: Fail open, uniformly, for this pass. Reasoning: this is an incident-response tool — locking responders out of a war room because Redis blipped is a worse failure than a temporary lapse in rate limiting. The MCP connector and SNS trigger endpoint both already have independent, Redis-independent defenses (registration/webhook-guard checks, cost-ascending string comparisons) that don't disappear during a Redis outage, so losing only the rate-limit layer briefly is a degraded state, not an open door. A differentiated fail-closed policy for those two surfaces specifically is recorded as a deferred follow-up (see Assumptions) rather than attempted in this pass, since it would require its own per-guard exception handling and security sign-off distinct from the mechanical "add a shared store" change this story is scoped to.
- Q: Should the `/health/live` and `/health/ready` probe exemption from the rate limiter (issue #170's "also worth adding") be included in this pass or deferred? → A: Included. It is small (a route-level `@SkipThrottle()`/decorator-equivalent exclusion), directly named by the source issue, and closes a real gap the same change would otherwise leave open (a shared Redis-backed store makes a probe's contribution to a client's budget consistent — and therefore *more* likely to matter in practice — across replicas, where the old in-memory store's reset-on-deploy behavior had accidentally been masking it).
- Q: Should the newly-schema'd `OTEL_TRACES_EXPORTER`/`OTEL_METRICS_EXPORTER` values be validated against a fixed enum of exporter names `telemetry.ts` actually understands, or accepted as any non-empty string? → A: Fixed enum, matching exactly the exporter names `telemetry.ts`'s own conditional logic already branches on today (Phase 0 research confirms the literal set from source before the schema is written) — an unsupported exporter name should fail validation at boot with a named key, not silently fall through `telemetry.ts`'s existing logic to whatever its default branch does.

## User Scenarios & Testing *(mandatory)*

<!--
  This is an internal platform-hardening feature. Its "users" are the people and
  systems that depend on the backend being correctly configured, observable, and
  resistant to abuse: the on-call operator who has to debug a misconfigured
  deployment, the responder whose incident investigation produces a trace, and
  the platform itself under multi-replica load or a hostile request.
-->

### User Story 1 - Config validation catches operator mistakes at boot, not at runtime (Priority: P1)

An operator changes an environment variable (e.g. `PORT`, an `OTEL_*` exporter setting, or one of the three feature-flag kill switches) in a deployment config. Today, several of these variables are read raw from `process.env` in scattered locations, bypassing the centralized, zod-validated `AppConfigService` — so a typo or malformed value either silently falls back to a default deep inside a module's `static register()`, or reaches a runtime call (`app.listen()`, an OTEL exporter) without ever being validated. The operator wants a bad value to fail loudly and specifically at service boot, from one authoritative source, not to be discovered later as a confusing runtime symptom.

**Why this priority**: This is the foundation the other three stories build on — Story 3's rate-limit config and Story 4's CORS allow-list both already depend on `AppConfigService` accessors; completing that pattern for the remaining raw `process.env` reads is what makes the rest of this pass consistent rather than adding a fifth ad hoc config path. It's also the lowest-risk, most mechanical of the four stories, and unblocks catching a real misconfiguration class (three feature flags whose defaults silently depend on `undefined !== 'true'` coincidentally matching intent) before it reaches production.

**Independent Test**: Can be fully tested by starting `core-api` with a deliberately malformed `PORT` or `OTEL_TRACES_EXPORTER` value and confirming the process fails fast with a named-key validation error instead of starting with a silently wrong default; and by asserting (via existing module unit tests) that `mcp-gateway`, `selfmon`, and `tenant-idp`'s enablement now comes from `AppConfigService`, not `process.env`, so it can be overridden through `ConfigModule` in a test without mutating `process.env` directly.

**Acceptance Scenarios**:

1. **Given** `core-api` is starting with `PORT=not-a-number` set, **When** the process boots, **Then** it fails validation at startup with an error naming `PORT`, rather than passing the invalid value through to `app.listen()`.
2. **Given** the `mcp-gateway`, `selfmon`, and `tenant-idp` modules, **When** their enablement is read during module composition, **Then** each reads its already-existing `AppConfigService` accessor (`mcpGateway.enabled`, `selfMonitoring.enabled`, `tenantIdp.enabled`) instead of a raw `process.env` comparison.
3. **Given** the MCP gateway's rate-limit guard, **When** a request is throttled, **Then** the limit applied is read live from `AppConfigService`'s `mcpGateway.rateLimit` accessor, not from a constant frozen at module-import time.
4. **Given** `core-api`'s and `sandbox-worker`'s OTEL bootstrap (`telemetry.ts`), **When** it reads `OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER`, or `OTEL_EXPORTER_OTLP_ENDPOINT`, **Then** each is declared in the shared config schema (with a documented default) and `.env.example`, and `telemetry.ts` reads the parsed/validated result rather than raw `process.env`.

---

### User Story 2 - A slow or failed investigation step is visible on a trace (Priority: P2)

A responder is investigating why an incident's diagnosis run or timeline update was slow. Today, every trace in the product is generic HTTP/DB auto-instrumentation with no span describing what the product actually did — `withSpan` and `tracedFetch` exist in `libs/observability`, fully built and exported, but have zero real call sites. The responder (or an engineer debugging the platform itself) wants at least the highest-value operations — appending to an incident's timeline, and running the diagnosis agent — to show up as their own named spans, and wants outbound calls the platform makes to third-party services to be traced deliberately rather than depending on whether an auto-instrumentation bundle happens to cover Node's global `fetch`.

**Why this priority**: Valuable for operability but not a correctness or security gap — nothing is broken today, tracing is simply flat. It's second priority because it's the story with the least urgency (a "prove the pattern" pass, explicitly not exhaustive coverage) and the most latitude in scope.

**Independent Test**: Can be fully tested by triggering an incident timeline append and a diagnosis run against local tracing/telemetry tooling (or an integration test asserting span emission) and confirming named spans appear for those two operations; and by confirming the fetch call sites named in the issue now go through `tracedFetch` and therefore carry `traceparent` propagation and status-code recording regardless of the auto-instrumentation bundle's contents.

**Acceptance Scenarios**:

1. **Given** an incident timeline append (`IncidentsService`'s append path), **When** it executes, **Then** it is wrapped in a named `withSpan` carrying `incident.id` and `tenant.id` attributes.
2. **Given** a diagnosis agent run (`DiagnosisService`'s run path), **When** it executes, **Then** it is wrapped in a named `withSpan` carrying the same tenant/incident attributes, so an unusually slow or failed run is identifiable on a trace.
3. **Given** the bare-`fetch` call sites named in the issue that live in surviving apps/libs (`keycloak-admin.service.ts`, `selfmon.service.ts`, `libs/self-monitoring/src/cert.ts`, `libs/mcp-gateway/src/registration-policy.ts`, `libs/dashboard-engine`'s proxy/host/ports files), **When** they make an outbound HTTP call, **Then** they use `tracedFetch` instead of the global `fetch`.
4. **Given** this pass does not attempt exhaustive span coverage, **When** the work is reported as complete, **Then** the remaining known gaps (full `DashboardsEngine`/`McpGatewayController`/`SloEvaluatorService` coverage, the `LoggerModule`/`TraceContextMiddleware` dead-code decision) are recorded as an explicit, honest follow-up rather than silently dropped.

---

### User Story 3 - The rate limit means the same thing regardless of which replica answers (Priority: P1)

`core-api` runs behind a load balancer with more than one replica. Today its rate limiter (`ThrottlerModule`, and the MCP gateway's guard that extends it) stores counters in each replica's own process memory, so a client's effective budget is multiplied by however many replicas are running, and every deploy silently resets everyone's counter to zero. This defeats the actual purpose of the limiter on the surfaces that most need it to hold: the public, dynamically-registerable MCP connector endpoint, and the public SNS-triggered incident endpoint, both of which were explicitly designed to resist abuse. An operator wants one rate-limit budget that is enforced consistently no matter which replica, or how many, answer a given request.

**Why this priority**: This is the one story with a real security/abuse-resistance consequence (the other three are correctness/observability), and it directly contradicts a stated engineering foundation (PRODUCT_PLAN §14: "no single-node assumptions"). Tied for top priority with Story 1 because, unlike Story 2's polish, an under-enforced public rate limit is an active exposure today.

**Independent Test**: Can be fully tested by running two co-located instances of the throttler against a shared Redis store in an integration test and confirming a client's combined request count across both instances trips the limit at the configured threshold — not at threshold-times-replica-count; and by confirming a deliberately failed Redis connection does not crash request handling (validating whichever of fail-open/fail-closed this spec's clarified decision selects).

**Acceptance Scenarios**:

1. **Given** two replicas of `core-api` sharing one Redis-backed rate-limit store, **When** a single client issues requests split across both replicas, **Then** the combined count against that client is what determines throttling — not twice the configured limit.
2. **Given** a rolling deploy of `core-api`, **When** a new replica starts, **Then** an existing client's rate-limit counter is preserved (read from the shared store), not reset to zero.
3. **Given** the MCP gateway's dedicated guard (which extends the shared `ThrottlerGuard`), **When** it evaluates a request, **Then** it uses the same shared store as the general API limiter, with no separate in-memory state of its own.
4. **Given** the shared Redis store becomes unreachable, **When** a request arrives, **Then** the limiter behaves per this spec's documented fail-open/fail-closed decision (see Clarifications) rather than either silently allowing unlimited traffic by accident or hard-failing every request by accident.
5. **Given** a health-check probe hitting `/health/live` or `/health/ready`, **When** it is issued repeatedly, **Then** it does not consume a client's rate-limit budget (in scope for this pass, per Clarifications).

---

### User Story 4 - Only the platform's own known origins can drive the API with credentials, and every service sends baseline security headers (Priority: P1)

Today `core-api`'s CORS configuration (`origin: true` on both the REST bootstrap and the Socket.IO realtime gateway) reflects back whatever `Origin` header a caller sends, combined with `credentials: true`. This isn't currently exploitable as classic CSRF (the platform authenticates with bearer tokens, not cookies), but it is a standing promise the API's auth model doesn't need, and it means any origin — including a malicious page — can drive the API or open a long-lived, tenant-scoped WebSocket channel using a token obtained by other means. Separately, `sandbox-worker` — the service that executes untrusted, agent-generated WASM widget modules — sends no baseline security headers (`helmet`) at all, unlike `core-api`. A platform operator wants CORS restricted to the platform's own known front-end origins, and every still-existing backend service sending baseline security headers by default.

**Why this priority**: Tied for top priority with Story 1 and Story 3 — CORS-reflects-any-origin-with-credentials and a completely bare-headers service are both standing exposures on internet-facing surfaces, even though the issue's own analysis notes the CSRF path specifically is not currently open given the bearer-token auth model.

**Independent Test**: Can be fully tested by sending a cross-origin request from an origin not in the allow-list and confirming the API does not echo it back in `Access-Control-Allow-Origin`; by connecting to the Socket.IO `/realtime` namespace from an unlisted origin and confirming it is rejected at the transport/CORS layer; and by inspecting `sandbox-worker`'s response headers for the same baseline `helmet` headers `core-api` already sends.

**Acceptance Scenarios**:

1. **Given** `core-api`'s REST API, **When** a request arrives with an `Origin` header not in the configured allow-list (built from `WEB_BASE_URL`/`PUBLIC_BASE_URL`), **Then** the response does not grant that origin cross-origin access.
2. **Given** the Socket.IO `/realtime` gateway, **When** a client attempts to connect from an origin not in the same allow-list, **Then** the connection's CORS check rejects it, exactly mirroring the REST allow-list rather than a separate, wider policy.
3. **Given** `core-api`'s own known front-end origin(s), **When** a request or socket connection arrives from one of them, **Then** it is allowed exactly as before — this change narrows the allow-list, it does not break the legitimate SPA.
4. **Given** `sandbox-worker`, **When** it responds to any request, **Then** its response headers include the same baseline `helmet` protections `core-api` already applies (adapted as appropriate for a service with no browser-facing HTML/CSP needs of its own).

### Edge Cases

- What happens when an operator sets an `OTEL_*` variable to a value outside the schema's allowed set (e.g. an unsupported exporter name)? The service must fail validation at boot with a message naming the offending key, not silently disable tracing.
- How does the system handle a completely unset `WEB_BASE_URL`/`PUBLIC_BASE_URL` in a fresh environment (e.g. CI, a first-time local dev boot)? The CORS allow-list must degrade to a safe, documented default (e.g. same-origin/no cross-origin access) rather than the module failing to construct or silently reopening to `origin: true`.
- How does the shared rate-limit store behave the first time it is queried after a cold start, before any client has been seen? Must not throw or reject the first legitimate request.
- What happens to an in-flight request if the Redis-backed rate-limit store becomes unreachable mid-request (not just unreachable at connect time)? Must resolve to the same fail-open/fail-closed decision as a connect-time failure, not a different, undocumented behavior.
- What happens to existing integration tests that assume a generous, effectively-unenforced rate limit within a single CI run, once the store is shared and limits actually bind across the whole test run? Must be addressed (e.g. a per-test-run key prefix or a raised limit under `NODE_ENV=test`) so the hardening pass does not itself destabilize CI.
- What happens to a request whose `Origin` header is absent entirely (a non-browser client, a same-origin request, or a server-to-server call)? Must be allowed through the CORS layer — the allow-list is about the credentialed-browser threat model, not about blocking non-browser callers.

## Requirements *(mandatory)*

### Functional Requirements

**Story 1 — Config validation completeness**

- **FR-001**: The shared config schema MUST declare `PORT` as a coerced, validated integer with a documented default, exposed through a typed `AppConfigService` accessor, and documented in `.env.example`.
- **FR-002**: `mcp-gateway.module.ts`, `selfmon.module.ts`, and `tenant-idp.module.ts` MUST read their enablement flag through `AppConfigService`'s existing accessor (`mcpGateway.enabled`, `selfMonitoring.enabled`, `tenantIdp.enabled` respectively) rather than a raw `process.env` comparison, while still resolving the flag during module composition (before Nest's DI container exists) rather than requiring runtime injection.
- **FR-003**: `mcp-throttle.guard.ts`'s rate-limit value MUST be read live from `AppConfigService`'s `mcpGateway.rateLimit` accessor at the time a request is evaluated, not from a module-scope constant frozen at import time.
- **FR-004**: The shared config schema MUST declare `OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER`, and `OTEL_METRICS_EXPORTER` (each with a documented default matching current behavior) and add them to `.env.example`.
- **FR-005**: `telemetry.ts` MUST read `OTEL_EXPORTER_OTLP_ENDPOINT` (already present in the schema) and the three newly-added OTEL variables (FR-004) from the schema's validated parse result, not from raw `process.env`, while still running before the Nest container is constructed.
- **FR-006**: The diagnosis-agent's own model-provider variables (`BEDROCK_MODEL_ID`, `LANDFALL_AGENT_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`) are explicitly OUT OF SCOPE for this pass — they belong to `libs/diagnosis-agent`'s own separate (non-NestJS, non-zod) config surface, not the schema this story touches, and are recorded as a deferred follow-up rather than silently dropped.

**Story 2 — Tracing pattern wiring**

- **FR-007**: `IncidentsService`'s timeline-append path MUST be wrapped in a `withSpan` call carrying incident and tenant identifiers as span attributes.
- **FR-008**: `DiagnosisService`'s agent-run path MUST be wrapped in a `withSpan` call carrying incident and tenant identifiers as span attributes.
- **FR-009**: Every bare-`fetch` call site named in issue #167 that lives in a surviving app or lib (not a removed one) MUST be converted to use `tracedFetch`.
- **FR-010**: This story's scope is explicitly a "prove the pattern" pass, not exhaustive tracing coverage; requirements FR-007–FR-009 are the full extent of this pass's span/fetch instrumentation, and the remainder of the issue's suggested fix (full coverage of `DashboardsEngine`/`McpGatewayController`/`SloEvaluatorService`, and the disposition of the currently-dead `LoggerModule`/`STRUCTURED_LOGGER`/`TraceContextMiddleware` exports) MUST be recorded as an explicit follow-up rather than attempted or silently dropped.

**Story 3 — Distributed rate limiting**

- **FR-011**: `core-api`'s `ThrottlerModule` MUST be backed by a shared, Redis-based storage implementation instead of the default in-process store, so a rate-limit counter is consistent across all replicas of the service.
- **FR-012**: The MCP gateway's dedicated throttler guard, which already extends the shared `ThrottlerGuard`, MUST inherit the same shared store with no separate configuration of its own.
- **FR-013**: When the shared rate-limit store is unreachable, `core-api`'s general API limiter and the MCP gateway's guard MUST both fail open (allow the request, log the failure) — a uniform decision for this pass per Clarifications; a differentiated fail-closed policy for the MCP/SNS surfaces specifically is an explicit deferred follow-up, not part of this story.
- **FR-014**: The connection to the shared rate-limit store MUST follow this codebase's already-established lazy-connect idiom (as used by `shared-rate-window.ts` and `SloBurnRateCache`) rather than introducing a new connection-lifecycle pattern.
- **FR-015**: The integration test suite MUST continue to pass with the shared store in place; if the shared store causes rate limits to bind across a test run in a way the previous in-memory-per-test-process store did not, the suite MUST be adjusted (e.g. a per-run key prefix or a raised test-mode limit) so this hardening pass does not itself destabilize CI.

**Story 4 — CORS allow-list and missing helmet**

- **FR-016**: `core-api`'s REST CORS configuration MUST replace `origin: true` with an allow-list derived from existing configuration (`WEB_BASE_URL`/`PUBLIC_BASE_URL`), while continuing to allow requests with no `Origin` header (non-browser/server-to-server callers).
- **FR-017**: The Socket.IO `/realtime` gateway's CORS configuration MUST use the same allow-list as FR-016, not a separately-maintained or wider policy.
- **FR-018**: `sandbox-worker` MUST apply baseline security response headers (the same `helmet` mechanism `core-api` already uses), since it is the service that executes untrusted, agent-generated WASM widget modules and currently sends none.
- **FR-019**: `apps/billing`'s missing telemetry/helmet coverage (named in the original issue) is explicitly OUT OF SCOPE — that app no longer exists in this codebase.

### Key Entities

*(This feature has no new persisted domain entities — it modifies configuration schema, request-handling middleware, and tracing instrumentation on existing services. No data model changes.)*

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An operator setting any of the newly-schema'd configuration variables (`PORT`, the three OTEL variables) to an invalid value causes the affected service to fail at startup with a message identifying the specific variable, in 100% of cases tested — not a silent fallback or a downstream runtime failure.
- **SC-002**: Zero of the three feature-flag modules (`mcp-gateway`, `selfmon`, `tenant-idp`) and the MCP rate-limit guard read their configuration via raw `process.env` after this change — verifiable by a repo-wide search scoped to those files.
- **SC-003**: An incident's timeline-append operation and a diagnosis agent run each produce an identifiable, named span in the platform's tracing output, where today they produce none.
- **SC-004**: 100% of the bare-`fetch` call sites named in issue #167 that live in surviving apps/libs are converted to `tracedFetch`.
- **SC-005**: A rate-limit budget enforced by `core-api` is the same real number regardless of how many replicas are running or how recently the service was deployed — verified by an integration test exercising the limiter across two concurrently-running instances sharing one store.
- **SC-006**: A cross-origin browser request from an origin outside the configured allow-list cannot obtain a credentialed response from `core-api`'s REST API or open a connection to its `/realtime` WebSocket namespace.
- **SC-007**: `sandbox-worker`'s HTTP responses include the same class of baseline security headers `core-api` already sends, where today it sends none.
- **SC-008**: The full existing regression suite (unit + integration, both scoped to affected projects) passes after this change, with no new flakiness introduced by the shared rate-limit store's cross-run persistence.

## Assumptions

- "Existing" `AppConfigService` accessors named in issues #166/#170/#171 (`mcpGateway.enabled`, `selfMonitoring.enabled`, `tenantIdp.enabled`, `mcpGateway.rateLimit`, `webBaseUrl`, `publicBaseUrl`) are assumed present and correctly typed as described in the issues; Phase 0 research (`/speckit.plan`) will verify each against live source before implementation, not merely trust the issue text.
- `REDIS_URL` and an `ioredis`-based connection pattern are assumed already available to `core-api` (per issue #170's own evidence: `ioredis` in `package.json`, `RedisIoAdapter` connecting at boot, `SloBurnRateCache`/`SignInStateStore` already holding clients) — this pass reuses that existing dependency, it does not introduce a new one.
- `apps/gateway` and `apps/billing` are confirmed removed (verified directly against the filesystem, not merely asserted from CLAUDE.md) and every requirement above is scoped only to apps that exist today.
- This is internal hardening (config schema, guard/module wiring, HTTP response headers, CORS policy, tracing instrumentation) with no new externally-facing integration (no new telemetry source, cloud account type, comms/paging provider, auth provider, or source-control provider) — the constitution's v1.2.0 "every new integration ships with docs/dynamic-agent-access/incident-triggering/architecture-page" requirement does not apply to this feature.
- The MCP connector endpoint's and the SNS trigger endpoint's own possible preference for fail-closed behavior (raised by issue #170 as worth considering, distinct from the general API's fail-open default resolved in Clarifications) is explicitly deferred — not implemented this pass — since it would require per-guard exception handling and its own security sign-off distinct from the mechanical "shared store" change FR-011–FR-013 are scoped to.
- `telemetry.ts`'s existing conditional logic already implies a fixed, small set of supported exporter names; Phase 0 research will read that logic directly and the schema's enum will mirror it exactly (per Clarifications), rather than the schema inventing a broader or narrower set than the code already handles.
- No new user-facing UI is introduced by this feature; all four stories are backend/service-configuration changes with no `apps/web` changes in scope.
