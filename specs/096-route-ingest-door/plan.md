# Implementation Plan: Route the Multi-Source Normalizers to the Ingest Door

**Branch**: `096-route-ingest-door` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/096-route-ingest-door/spec.md`

## Summary

`POST /triggers` is the only externally-reachable trigger-ingest route and only accepts a
structurally-sniffed Datadog webhook or CloudWatch alarm; `libs/triggers`'s `normalizeTrigger`
already handles Coralogix and Grafana but is reachable only via a session-authenticated preview
endpoint that creates nothing. This feature adds a second, named-source ingest route,
`POST /triggers/:source`, authenticated identically (the same per-tenant `IngestTokenGuard`), that
adapts `libs/triggers`'s `CanonicalTrigger` output into the existing `NormalizedTrigger` shape
(mirroring the already-proven `NormalizedOpsgenieAction → NormalizedTrigger` adapter pattern) and
routes it through the SAME shared `TriggersService.ingest()` core every other trigger source
already uses — so a Coralogix or Grafana alert opens a real war room with a resolved entity and a
severity proposal carrying provenance, the same way a Datadog alert already does.

The existing unnamed `POST /triggers` path is completely untouched — same sniffing, same 422
message, same success shape — because every existing Datadog/CloudWatch caller must keep working
with zero reconfiguration. The new named-source door gets a uniform, reason-free rejection body
for every failure mode (reusing the existing `WebhookRejectionAudit` service from feature 054) and
per-tenant rate limiting via a new guard extending the already-adopted `@nestjs/throttler`
(mirroring `SessionThrottlerGuard`/`McpThrottlerGuard`). The preview endpoint's implementation is
untouched and already shares the one normalization function this feature also uses — no
duplication is introduced. **Hard prerequisite**: story #320 / spec 095 (the `TriggerSource`
vocabulary reconciliation) must land first, or a Coralogix/Grafana-sourced trigger cannot be
persisted at all.

## Technical Context

**Language/Version**: TypeScript (repo-wide Nx/pnpm monorepo standard)
**Primary Dependencies**: `@nestjs/throttler` (already adopted — no new dependency); `zod` (via
`@landfall/contracts`, already a dependency)
**Storage**: N/A — no persisted schema change. New incidents ride the existing `Incident`/
`TimelineEvent` tables via the existing `IncidentsService`/`TriggersService.ingest()` core.
**Testing**: Jest unit tests (`resolve.spec.ts`, adapter tests) + core-api Testcontainers
integration suite (new tests for the named-source route; existing suites run unmodified as the
regression gate)
**Target Platform**: Node.js backend (NestJS `apps/core-api`)
**Project Type**: Single monorepo project — one new controller route, one new service method, one
new adapter function, two new `resolveSeverity` arms, one new throttler guard
**Performance Goals**: N/A — no new hot path; ingest volume is bounded by the new per-tenant rate
limit (Decision 4), consistent with the existing unnamed path's implicit (currently absent) volume
expectations
**Constraints**: Additive only to `POST /triggers` (byte-identical for every existing caller);
zero migration; zero new npm dependency; no slug introduced into the ingest path (tenant resolved
from token only); depends on story #320/spec 095 landing first
**Scale/Scope**: One new route + adapter + two severity arms + one throttler guard, confined to
`apps/core-api/src/triggers/` plus `apps/core-api/src/triggers/resolve.ts`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: rate limiting reuses the already-adopted `@nestjs/throttler`
  (Principle I, §14.1) via the established `ThrottlerGuard` extension pattern
  (`SessionThrottlerGuard`/`McpThrottlerGuard`) — no new infrastructure evaluated or needed. PASS.
- **II. Security & Multi-Tenant Isolation First**: the new route reuses `IngestTokenGuard`
  unchanged — the tenant is resolved from the token, never a path parameter, so the isolation
  property that makes a token intrinsically single-tenant is preserved exactly. Uniform rejection
  (FR-005/FR-006) prevents the endpoint from becoming a shape-discovery oracle for an
  unauthenticated-body prober. PASS.
- **III. Built for Scale & Statelessness**: the throttler guard's state is the existing
  `@nestjs/throttler` storage (in-memory per-instance by default, consistent with the other two
  guards' existing posture in this codebase — not a new scale concern this feature introduces).
  PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: every incident created through the new
  door goes through the exact same `TriggersService.ingest()` core that appends
  `incident.triggered` + `severity.proposed` with provenance and an audit entry — no new event
  type, no bypass of the existing append path. Rejections are recorded via the existing
  `WebhookRejectionAudit`, itself designed not to become a write-amplification vector (feature
  054). PASS.
- **V. Human-in-the-Loop for State-Changing Actions**: N/A in the propose/approve sense — opening
  an incident from an alert is the existing, already-accepted trigger-gateway behavior (feature
  002); this feature extends which sources can reach it, not whether the action itself needs
  approval. PASS.
- **VI. Monorepo & Framework Discipline**: new route/guard follow existing NestJS
  Controller/Guard/`@Throttle` conventions already used twice in this codebase; the adapter
  function follows the existing `toOpsgenieTrigger` precedent in the same file rather than
  inventing a new integration style. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: the one real correctness question research.md
  surfaced (named-`datadog` severity-resolution consistency between the sniffed and named paths)
  is recorded explicitly rather than silently resolved one way, with the decision deferred to a
  concrete task with its own test (FR-002/SC-001, research.md Decision 2). PASS.
- **Integration documentation requirement**: this feature does not add a NEW externally-facing
  integration/provider — Coralogix and Grafana normalizers already exist and are not new provider
  types being introduced; it makes an already-built normalizer reachable at a new door. Whether
  the docs site needs an update describing "point your Coralogix/Grafana alert at
  `/triggers/:source`" is a judgment call for tasks.md: recorded as a FR-level requirement to
  verify during planning (constitution v1.1.0's bar is "an externally-facing integration a
  customer cannot discover and self-serve is not shipped" — since the ingest token issuance flow
  and this route are both API-only today with no existing UI surfacing the URL at all, either this
  story or story #323 (webhook URL/token UI, already separately spec-drafted per epic #319)
  should carry the doc update; recorded as a planning note, not silently dropped).

No hard violations. One planning note carried forward to tasks.md (doc-guide ownership between
this story and #323) rather than a Complexity Tracking entry, since it is a sequencing question,
not a principle deviation.

## Project Structure

### Documentation (this feature)

```text
specs/096-route-ingest-door/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── named-source-ingest.md  # Phase 1 output — the new route's contract
└── tasks.md             # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/triggers/triggers.controller.ts   # New POST /triggers/:source handler
apps/core-api/src/triggers/triggers.service.ts       # New ingestMultiSource() + toMultiSourceTrigger()
apps/core-api/src/triggers/resolve.ts                # New 'coralogix'/'grafana' resolveSeverity arms
apps/core-api/src/triggers/trigger-ingest-throttler.guard.ts  # New — mirrors SessionThrottlerGuard
apps/core-api/src/triggers/triggers.module.ts         # Registers the new guard as a provider

apps/core-api/test/integration/*trigger*.integration-spec.ts  # New tests; existing ones unmodified
apps/core-api/src/triggers/resolve.spec.ts (or equivalent)     # New severity-arm unit tests
```

**Structure Decision**: Single-project monorepo change confined to `apps/core-api/src/triggers/`
(no new library, no new app module). `libs/triggers` is consumed, not modified — `normalizeTrigger`
and its per-provider functions are called as-is (Decision 5 — sharing is structural, already
true).

## Complexity Tracking

*No principle violations — table intentionally empty. See the planning note above (doc-guide
ownership) carried to tasks.md instead.*
