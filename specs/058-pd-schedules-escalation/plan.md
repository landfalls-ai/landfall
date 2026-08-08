# Implementation Plan: PD adapter — read schedules + escalation policies

**Branch**: `058-pd-schedules-escalation` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/058-pd-schedules-escalation/spec.md`

## Summary

Extend the existing `PagerDutyIntegrationAdapter` (`libs/integrations/src/pagerduty-adapter.ts`,
feature 018c/028) with two new READ-ONLY operations, following the exact shape of its existing
`readOnCall` operation: `readSchedules(config, query, ctx)` — `GET /schedules` with `since`/`until`,
returning current + next on-call per requested schedule id with shift start/end boundaries — and
`readEscalationPolicy(config, query, ctx)` — `GET /escalation_policies`, returning the policy's
levels resolved to NAMED responders (`OnCallResponder[]` per level), reusing `readSchedules`
internally to resolve any schedule-targeted level. Both reuse the adapter's existing fail-closed
credential path (`apiToken` via feature-041's vault-backed config resolution) and its existing
constructor-injected `PdClientFactory`/`PdClientLike` seam, so every test injects a fake client —
no real `pagerduty.com` call, in this feature or any consumer of it. The escalation-policy output
shape is chosen specifically to satisfy `libs/oncall/src/escalation.ts`'s `buildEscalationChain()`
input contract (`EscalationLevel[]` of `OnCallResponder[]`) unmodified, since that is exactly what
story #210 (a separate, already-planned story) will feed it. Nothing outside
`libs/integrations` changes: no core-api route, no UI, no `OnCallService`/timer/widget change —
those are stories #213 and #210's scope, both explicitly out of bounds here (spec FR-012).

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: `@pagerduty/pdjs` (already a dependency of `libs/integrations`, used by
the existing `readOnCall`/`verify` operations — no new package). No new npm dependency of any kind.
**Storage**: N/A — pure read-through adapter, no persistence, no migration. (Feature 041's
vault-backed config resolution supplies the `apiToken` the same way it already does for `verify`
and `readOnCall`; this feature adds no new config field.)
**Testing**: Jest unit/contract-spec tests only (`libs/integrations/test/`), following the existing
`pagerduty-oncall.contract-spec.ts` fixture-driven pattern — recorded PagerDuty API response
fixtures via the injected fake `PdClientLike`. No Testcontainers integration suite (mirrors how
`readOnCall` itself is unit-tested only — this is a pure library-level change with no core-api
wiring in scope).
**Target Platform**: N/A (library code, runs inside whatever consumes `libs/integrations` — today
that's `apps/core-api`'s `IntegrationsService`/`OnCallService`, unchanged by this feature).
**Project Type**: Library extension within the existing monorepo (`libs/integrations`).
**Performance Goals**: N/A — no new latency-sensitive path is introduced by this feature; call
volume/timing is entirely the concern of whichever future caller (#213, #210) decides how often to
invoke these reads.
**Constraints**: Read-only (GET only, never a PagerDuty write); fails closed (throws) on missing
credential or transport/HTTP error — never a fabricated or ambiguous-empty result on failure (spec
FR-003/FR-006); zero behavior change to the adapter's existing `verify`/`readOnCall` operations or
any existing consumer (spec SC-005).
**Scale/Scope**: Two new adapter methods + their fixture-driven unit tests; touches
`libs/integrations/src/pagerduty-adapter.ts`, `libs/integrations/src/types.ts` (if a shared type
needs exporting), and adds test fixtures under `libs/integrations/test/`. No other file in the
monorepo is expected to change.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No new infrastructure and no new dependency —
  reuses the already-adopted official `@pagerduty/pdjs` client exactly as `readOnCall` does today.
  The only new code is Landfall-core mapping logic (PagerDuty's schedule/escalation-policy response
  shapes → the repo's own `OnCallResponder`/`EscalationLevel` shapes), which is exactly the kind of
  thin translation layer Principle I expects adapters to be.
- **II. Security & Multi-Tenant Isolation**: PASS. No new credential type — reuses the existing
  per-tenant `apiToken` resolved through feature-041's fail-closed, vault-backed config path. Every
  call is scoped to the ids/tenant credential explicitly passed in by the caller; the adapter itself
  holds no state and reads no other tenant's config. Read-only — no write capability is added.
- **III. Scale & Statelessness**: PASS. Purely stateless request/response mapping functions; no
  in-process caching, no shared mutable state, safe to call concurrently from any replica.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS (N/A-clean). This feature persists nothing
  and appends no timeline event — it is a read-through library call. The *caller* (#210/#213) is
  responsible for folding whatever it does with this data into the event-sourced timeline, exactly
  as `OnCallService.resolveOnCall` already does for `readOnCall`'s output today; this plan does not
  need to (and must not) pre-empt that by inventing persistence here.
- **V. Human-in-the-Loop**: PASS (N/A-clean). Read-only, no state-changing action, so there is no
  approval-gate surface to add. Nothing in this feature writes to PagerDuty or anywhere else.
- **VI. Monorepo & NestJS Discipline**: PASS. Change lives entirely inside an existing monorepo lib
  (`libs/integrations`); no new deployable service, no new module. The adapter class itself remains
  framework-free (constructor-injectable), consistent with how `libs/integrations` is already
  structured.
- **VII. Spec-Driven, Test-Backed**: PASS. specify → clarify (no critical ambiguity) → plan → tasks
  → analyze → implement. Both new operations get fixture-driven contract-spec unit tests covering
  success, empty/no-coverage, HTTP-error, and missing-credential cases (spec FR-011), mirroring the
  existing `pagerduty-oncall.contract-spec.ts` suite exactly.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/058-pd-schedules-escalation/
├── plan.md              # This file
├── research.md          # Phase 0 output (PagerDuty API shape research + design decisions)
├── data-model.md         # Phase 1 output (resolved read shapes — no persisted entities)
├── quickstart.md        # Phase 1 output (how to exercise the two new operations locally)
├── contracts/
│   └── pagerduty-adapter-reads.md   # Phase 1 output — method signatures + I/O contract
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/integrations/
├── src/
│   ├── pagerduty-adapter.ts   # EXTEND — add readSchedules() + readEscalationPolicy()
│   │                          #   readSchedules(): GET /schedules?since&until, resolve current+next
│   │                          #     on-call + shift boundaries per requested schedule id
│   │                          #   readEscalationPolicy(): GET /escalation_policies, resolve each
│   │                          #     level to named OnCallResponder[]; a schedule-targeted level
│   │                          #     resolves via the same current-on-call logic readSchedules uses
│   └── types.ts               # EXTEND (if needed) — export any new query/result types the two
│                               #   operations introduce (ScheduleQuery/ScheduleReadResult,
│                               #   EscalationPolicyQuery/EscalationPolicyReadResult)
└── test/
    ├── pagerduty-oncall.contract-spec.ts       # UNCHANGED — existing readOnCall coverage
    ├── pagerduty-schedules.contract-spec.ts    # NEW — fixture-driven readSchedules tests
    └── pagerduty-escalation-policy.contract-spec.ts  # NEW — fixture-driven readEscalationPolicy tests
```

**Structure Decision**: Single-library change (Option: library extension, not a web app slice). No
`apps/core-api` change, no `apps/web` change, no migration. Both new operations are added directly
to the existing `PagerDutyIntegrationAdapter` class in `libs/integrations/src/pagerduty-adapter.ts`
— the same file, same class, same injectable-client pattern as `readOnCall` — rather than a new
adapter or a new lib, because they are the same read-only PagerDuty surface (`oncall-read`
capability) just reaching two more of PagerDuty's GET endpoints.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
