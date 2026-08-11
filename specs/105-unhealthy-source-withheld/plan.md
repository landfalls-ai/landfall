# Implementation Plan: Withhold a Known-Failing Telemetry Source From the Investigator

**Branch**: `105-unhealthy-source-withheld` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/105-unhealthy-source-withheld/spec.md`

## Summary

`TenantCredentialResolver` — feature 046's per-organization credential resolver — decides which
telemetry connections an organization has "configured" and therefore which sources the agent may
read, but consults only `configured: true`, never the health outcome (`lastHealthStatus`) already
stored on the same row. This lets a connection whose credentials are known (recorded) to have
failed still be offered, so the investigator agent spends a turn on a call that fails for a
reason unrelated to the incident and risks reading that failure as evidence.

The fix has one real chokepoint: `TenantCredentialResolver.build()` — called by both `resolve()`
(the read path) and, transitively, `TenantPluginRegistry.listFor()` (the capability listing) —
gains one additional check, immediately after it already reads the connection's stored entry
(`store.get()`, which already carries `lastHealthStatus`): if that status is `'failed'`, refuse
with a new, distinguishable `unhealthy` outcome instead of proceeding to build a registry.
Because `listFor()` already skips any non-`'ok'` resolution per connection (079's per-connection
enumeration), and `TenantPluginRegistry.invoke()` already carries a refusal's `reason` string
verbatim into its `partial`/`error` envelope, **both the capability listing and the read path
inherit correct behavior from this one change with no separate edit to either.**

`configuredSources()` (the specific function the story's own text names) is also fixed for the
same reason, verified during research to have **zero production callers today** — it is
effectively dead code, but the spec's acceptance criteria describe it by behavior, and a future
caller must inherit the correct answer rather than the current wrong one.

One additional, narrowly-scoped change closes User Story 3: `buildLiveDataPorts`'s discover/query
pre-check (`apps/core-api/src/diagnosis/live-data.ts`) currently reduces every refusal reason to
one hardcoded generic string (`not-configured: this organization has no "X" connection`) — a
**pre-existing simplification, not introduced by this feature**, that today collapses
`not-configured`/`ambiguous`/`invalid-config`/`unknown-connection` alike. This plan adds exactly
one new branch there: when the underlying resolution is specifically `unhealthy`, surface that
reason instead of the generic string; every other existing outcome's message is **preserved
byte-for-byte** (a hard regression gate — see Constitution Check and Complexity Tracking).

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api` and `libs/integrations`.
**Primary Dependencies**: None new. Reuses `StoredIntegration.lastHealthStatus` (already exists,
feature 019d), the existing `TenantCredentialResolver`/`TenantPluginRegistry` classes, and the
existing `SourceResolution`/`RefusedSource` types in `apps/core-api/src/signals/tenant-credential-resolver.ts`.
**Storage**: N/A — no schema change; reads a field that already exists on `StoredIntegration`.
**Testing**: Jest unit tests (`tenant-plugin-registry.spec.ts`'s existing pattern — `InMemoryConfigStore`
+ fixture builders); the Testcontainers integration suite `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts`
(079's suite, the natural home for a per-connection-listing regression) gets new cases rather than
a new file.
**Target Platform**: `apps/core-api` (NestJS backend).
**Project Type**: Backend-only — no `apps/web` change, no new endpoint.
**Performance Goals**: N/A — this REMOVES an unnecessary external call in the failing case
(a known-broken AWS/Datadog/Coralogix credential is refused before its STS/API client is even
constructed, since the health check runs before `buildRegistry()`), a net efficiency improvement,
not a cost.
**Constraints**: FR-006/SC-003 — the existing hardcoded "not configured" message at the
discover/query gate must not change even by one byte for the cases it already covers (a hard
regression gate, verified by the pinned literal-string assertions already in
`live-data.spec.ts`). FR-008 — no new cache; the existing 60-second `CREDENTIAL_CACHE_TTL_MS`
bound already covers the new check since it's inside the same cached `build()` call.
**Scale/Scope**: Two files change in `apps/core-api`/`libs`-adjacent code
(`tenant-credential-resolver.ts`, `live-data.ts`) plus one small type addition; `resolveConnection`
in `libs/integrations` is explicitly **NOT** touched (see Constitution Check/research.md R1).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — N/A / PASS. No infrastructure; this is a small, targeted
  application-logic change reusing an already-stored field.
- **II. Security & Multi-Tenant Isolation** — PASS. No new cross-tenant surface: the health
  check reads the same tenant-scoped `store.get()`/`store.list()` calls that already exist and
  already run inside `withTenant`/RLS-respecting code paths (046). Nothing about tenant
  isolation changes.
- **III. Built for Scale & Statelessness** — PASS. No new I/O, no new external call, no new
  cache — reuses the existing in-process, per-instance, 60-second-bounded cache the resolver
  already has (FR-010's existing design). Explicitly rejected a second cache (FR-008), matching
  epic #324's own recorded caveat against multiplying per-replica external calls (#165).
- **IV. Event-Sourced Truth & Auditability** — N/A. No new state-changing action, no new event
  type; this only changes which existing, already-recorded facts gate a read.
- **V. Human-in-the-Loop** — N/A. No state-changing action; this narrows what an agent may
  *read*, and read-only telemetry queries were never behind the approval gate.
- **VI. Monorepo & Framework Discipline** — PASS. Stays inside existing NestJS services/classes
  in `apps/core-api`, no new module, no new dependency.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Unit tests cover the pure precedence logic
  (mirroring the fixture-builder pattern already in `tenant-plugin-registry.spec.ts`); the
  Testcontainers suite gets the cross-connection regression case that needs real Postgres/RLS
  behavior to be meaningful.
- **Integration documentation requirement (v1.1.0)** — N/A. This does not add or materially
  change an externally-facing integration surface — it changes an internal admission rule for
  telemetry sources that are already documented; no new customer-facing setup guide is implied.

**Result**: PASS. No violations. One Complexity Tracking entry below records a scope decision
made during research (not a constitutional deviation, but worth recording since it widens the
story's own named file list).

## Project Structure

### Documentation (this feature)

```text
specs/105-unhealthy-source-withheld/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output — see note below
└── tasks.md             # Phase 2 output (/speckit.tasks)
```

`contracts/` holds one short note rather than an OpenAPI fragment: this feature adds no new HTTP
endpoint or request/response shape — the only "contract" it changes is the internal
`SourceResolution` discriminated union, documented in `data-model.md` instead.

### Source Code (repository root)

```text
apps/core-api/src/
├── signals/
│   ├── tenant-credential-resolver.ts   # MODIFIED: build() gains a health check; new
│   │                                   # 'unhealthy' RefusedSource status; configuredSources()
│   │                                   # gains the same check for consistency (research.md R2)
│   ├── tenant-credential-resolver.spec.ts  # NEW: unit tests for the new precedence rule
│   │                                   # (no such file exists today — this feature adds it)
│   └── tenant-plugin-registry.spec.ts  # MODIFIED: existing fixture builders gain a
│                                       # `healthFailed` variant; new cases for listFor()/invoke()
│                                       # inheriting the fix with zero code changes to that file
└── diagnosis/
    ├── live-data.ts                    # MODIFIED: discover/query gate distinguishes 'unhealthy'
    │                                   # from the existing generic message; every other case's
    │                                   # message is BYTE-IDENTICAL (hard regression gate)
    └── live-data.spec.ts               # MODIFIED: new case for the unhealthy branch; existing
                                        # pinned literal-string assertions must still pass unmodified

apps/core-api/test/integration/
└── signals-multi-connection.integration-spec.ts  # MODIFIED: new case — a failing connection
                                                   # is excluded from listFor() with a real
                                                   # Postgres/RLS-backed ConfigStore
```

**Structure Decision**: No new files beyond one new unit-test file
(`tenant-credential-resolver.spec.ts`, which — verified during research — does not exist today
despite the class it covers being the single most safety-critical piece of code in the 046/079
credential-resolution design). `resolveConnection`/`describeResolution` in
`libs/integrations/src/connection-resolver.ts` are explicitly untouched — the health check is a
concern layered ON TOP of "which connection," not folded into it (research.md R1).

## Complexity Tracking

| Item | Why Needed | Simpler Alternative Rejected Because |
|------|------------|---------------------------------------|
| Widening scope to `apps/core-api/src/diagnosis/live-data.ts` (not named in the story's own Design Constraints, which cite only `tenant-credential-resolver.ts:150-152`) | User Story 3 / FR-005 requires the agent's discover/read boundary to surface a distinguishable reason for "credentials known-broken" vs. "never connected" — verified during research that the discover/query pre-check in `live-data.ts` collapses ALL refusal reasons into one hardcoded string today, so the distinguishable reason `resolve()` now produces would otherwise never reach the agent at that boundary | Leaving `live-data.ts` untouched: rejected — it would silently fail User Story 3/FR-005/SC-003 even though `tenant-credential-resolver.ts` correctly computes the distinguishable reason, since that gate never gets to see it. This is an engineering completeness question (does the fix reach where the spec says it must be observable), not a product/business judgment call, so it did not need Ask-and-wait escalation — it is resolved here, in-plan, with the regression gate (FR-006/SC-003) that keeps every other existing message byte-identical. |
