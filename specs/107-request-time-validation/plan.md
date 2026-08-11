# Implementation Plan: Re-validate provider URLs at the moment of the outbound request

**Branch**: `107-request-time-validation` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-request-time-validation/spec.md`

## Summary

Sibling story #332 (`specs/106-url-ssrf-boundary/`, spec-planned earlier this run) closes the
`configure`/`health-check` **submission boundary** — a URL is checked once, at the moment an
administrator submits it. This story closes what that boundary check cannot: the gap between
"validated when saved" and "dialled later, possibly against a different DNS answer." The fix
adopts `@landfall/net-policy`'s `safeFetch`/`resolveAndValidate` (the same policy #332 extracts)
as the actual network layer for the two `fetch`-shaped, administrator-URL-driven read paths in the
tree today — the Datadog telemetry plugin and the mock/template adapter's connectivity check —
rather than as a second check placed beside the existing call.

The one finding that most shapes this plan (research.md R2): both in-scope call chains —
`PluginRegistry.invoke()` for telemetry reads, `IntegrationRegistry.runHealthCheck()` for the
mock adapter — **already** catch any thrown error and convert it into their own existing
"source unavailable" outcome shape (`RawResult.partial/error`, `HealthResult.status:'failed'`).
Because `SafeFetchError` is a plain `Error`, a guard that simply throws on policy failure is
automatically absorbed by infrastructure that already exists — FR-008/FR-009 (never an unhandled
exception; a legible reason) are satisfied by construction, not by new error-handling code.

## Technical Context

**Language/Version**: TypeScript (NestJS backend + `libs/signals`/`libs/integrations` libraries),
matching the rest of `apps/core-api`.
**Primary Dependencies**: `@landfall/net-policy` (sibling story #332's extraction of the existing
`safeFetch`/`resolveAndValidate`/`SafeFetchError` from `libs/tenant-idp`) — no new npm dependency.
`@datadog/datadog-api-client` (`^1.28.0`, already a dependency of `libs/signals`) — its exact
`httpApi`/`HttpLibrary` override surface is a flagged, implementation-time-confirmed unknown
(research.md R4), not a new dependency either way.
**Storage**: N/A — no schema change, no new Prisma model, no migration.
**Testing**: Jest unit tests mirroring `libs/integrations`' and `libs/signals`' existing per-adapter
test patterns (fake DNS/`classifyAddressOverride` injection, matching `safe-fetch.spec.ts`'s own
existing test-seam pattern); no new Testcontainers integration suite needed — nothing here touches
Postgres/RLS.
**Target Platform**: `libs/integrations` (mock adapter) and `libs/signals` (Datadog plugin), both
consumed by `apps/core-api`.
**Project Type**: Backend library change — no `apps/web` change, no new/changed HTTP endpoint.
**Performance Goals**: One DNS resolution added per read where none was previously re-validated —
bounded, single-hostname, no loop; explicitly NOT cached (D4, research.md), since a per-read check
is the literal requirement (FR-001) and a cache would reintroduce exactly the staleness window
this feature exists to close.
**Constraints**: FR-005/R6 — the AWS/CloudWatch read path (`aws-adapter.ts`,
`cloudwatch.plugin.ts`) MUST NOT change; verified structurally as a hard regression gate (an empty
`git diff` on both files). FR-011/US3 — every existing test file for the two in-scope adapters
that supplies its own fetch/response substitute MUST keep passing with zero edits.
**Scale/Scope**: Two files change in `libs/integrations`/`libs/signals` (`mock-adapter.ts`,
`datadog.plugin.ts`) plus one new small guarded-fetch helper; depends on sibling story #332's
`@landfall/net-policy` extraction landing first (or at minimum being available on the same base —
research.md treats `@landfall/net-policy`'s public surface as already decided by #332's own
contract, `net-policy-extraction.md`, read directly off that branch during this planning session).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Reuses the existing, already-adopted `@landfall/net-policy`
  policy verbatim (itself already justified against third-party SSRF filters by feature 043's own
  recorded evaluation, re-affirmed by sibling story #332's epic). No new dependency; the one
  genuine question (R4) is about an *existing* dependency's own extension point, not a new
  library choice.
- **II. Security & Multi-Tenant Isolation** — PASS, and this is a direct strengthening of it. The
  address policy applies per-read regardless of tenant; no tenant-scoping change is needed since
  the guard operates purely on the URL value already resolved for that tenant's own connection —
  it never widens what any tenant can reach, only narrows what an already-tenant-scoped connection
  can be redirected to reach after the fact.
- **III. Built for Scale & Statelessness** — PASS. No new state, no new cache (D4) — a per-read
  check adds bounded, single-hostname DNS + connect latency already implied by making the read at
  all; no cross-instance coordination needed since the check is purely a function of the URL value
  in hand at call time.
- **IV. Event-Sourced Truth & Auditability** — N/A. No new state-changing action, no new event
  type, no persisted record — a refused read leaves no different trace than any other failed read
  already leaves today (an `error`/`detail` string on an existing outcome shape).
- **V. Human-in-the-Loop** — N/A. Telemetry reads are not state-changing actions and were never
  behind the approval gate; this feature narrows what a read may reach, it does not add or change
  any write path.
- **VI. Monorepo & Framework Discipline** — PASS. Stays inside existing `libs/integrations`/
  `libs/signals` libraries with no new module, no new service, no new npm dependency.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Every FR traces to a task with a concrete
  test (unit-level; no infrastructure needed since neither in-scope path touches Postgres/RLS).
  The AWS/CloudWatch non-regression (FR-005) is itself a task with a structural `git diff` check,
  matching this codebase's established pattern for "this story explicitly did not touch X"
  (sibling stories #086/#087/#100 all use the identical technique).
- **Integration documentation requirement (v1.1.0)** — N/A. This does not add or materially change
  a customer-facing integration surface (no new provider, no new config field, no new setup step)
  — it hardens an existing internal transport behind two integrations customers already configure
  exactly as before. Nothing here is newly discoverable or newly self-serviceable to document.

**Result**: PASS. No violations, no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/107-request-time-validation/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/            # Phase 1 output — one behavioral contract, no HTTP surface changes
│   └── read-time-guard.md
└── tasks.md              # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/
├── integrations/src/
│   ├── mock-adapter.ts               # MODIFIED: ctx.fetchImpl ?? globalThis.fetch
│   │                                  #   → ctx.fetchImpl ?? guardedFetch
│   ├── guarded-fetch.ts              # NEW: safeFetch-backed `typeof fetch` adapter
│   └── test/
│       └── guarded-fetch.spec.ts     # NEW: unit tests for the new adapter
├── signals/src/plugins/datadog/
│   └── datadog.plugin.ts             # MODIFIED: apiBase guarded at the client's transport
│                                      #   seam (or a per-invoke pre-flight — research.md R4)
└── net-policy/                       # DEPENDS ON sibling story #332's extraction
    └── src/... (safeFetch, resolveAndValidate, SafeFetchError — unmodified, only consumed)
```

**Structure Decision**: Two existing libraries change in place (`libs/integrations`,
`libs/signals`); one small new helper file (`libs/integrations/src/guarded-fetch.ts`) is added
rather than growing either adapter file with the full `safeFetch` composition inline, so the
adapter itself stays declarative and the guard is independently unit-testable. No new library, no
new app, no new endpoint — this plan does not touch `apps/core-api`'s controllers at all.

## Complexity Tracking

*No violations — table intentionally empty.*
