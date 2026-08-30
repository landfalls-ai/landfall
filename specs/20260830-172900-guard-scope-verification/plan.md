# Implementation Plan: Claim Verification Enforces Incident Scope

**Branch**: `20260830-172900-guard-scope-verification` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-172900-guard-scope-verification/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`VerificationService.verify()` (`apps/core-api/src/vetting/verification.service.ts`) re-resolves a
staged claim's `descriptorRef` through `buildLiveDataPorts(...).query(null, { resource })` with only
an organization-connectivity check (`offers(source)`), never the incident-scope check
(`guards.mjs`'s `inScope(ctx, source, operation, resource)`) that every agent-initiated live read
already goes through. The fix: compute the incident's current scope the same way the chat-reaction
path already does outside of a live agent run (`buildLiveScope` + `deriveLiveResources`), resolve
the descriptor's `(source, operation)` from `LIVE_RESOURCES` (already known internally to
`live-data.ts`), and refuse re-resolution — recording a `failed` outcome distinguishable from a
provider error — when the resource is not in that scope. No new event type, no new API, no change
to the in-scope path's behavior.

## Technical Context

**Language/Version**: TypeScript (NestJS, apps/core-api) for the guarded call site; the guard logic
itself is defined in a pure ESM module (`libs/diagnosis-agent/src/guards.mjs`).
**Primary Dependencies**: `@landfall/signals` (`SignalsService`, `buildLiveDataPorts`/`buildLiveScope`
in `apps/core-api/src/diagnosis/live-data.ts`), `@landfall/vetting` (existing `claim.verified` event
type), the existing `guards.mjs` `inScope`/pure-scope-check module.
**Storage**: N/A — no schema change; reuses the existing incident timeline event store.
**Testing**: Jest (`apps/core-api`), matching this repo's existing `verification.service` test
conventions; `node --test` for anything touching `guards.mjs` directly (its own established test
runner per `libs/diagnosis-agent/test/guards.test.mjs`).
**Target Platform**: Server (NestJS `core-api`), no client/UI change.
**Project Type**: Backend service change within the existing monorepo (`apps/core-api`).
**Performance Goals**: No new goal — this adds one bounded scope lookup (already computed elsewhere
per-run) to an existing, low-frequency (human/agent-triggered, not hot-path) verification call.
**Constraints**: MUST NOT change behavior for the existing in-scope/canonical-key path (FR-006).
MUST fail closed when scope is unavailable (FR-008). MUST NOT introduce a second definition of
"in scope" (FR-004) — reuse `guards.mjs` verbatim, or the exact same semantics, rather than
reimplementing.
**Scale/Scope**: Single service method plus its call chain; no new entities, no new persisted state.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — N/A to violate: nothing new is being built that OSS could replace;
  this reuses existing in-house scope-enforcement code (`guards.mjs`) rather than adding anything.
  PASS.
- **II. Security & Multi-Tenant Isolation First** — this feature's entire purpose is closing a
  security gap (an existing read path that checks organization connectivity but not incident scope)
  to bring it in line with every other live-read path in the system. PASS — this is the principle
  the feature exists to serve, not a section to merely avoid violating.
- **III. Built for Scale & Statelessness** — no new state, no new service, no single-node
  assumption introduced. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability** — reuses the existing `claim.verified` event
  type and existing timeline-append path (`appendSystem`) unchanged; a refusal is recorded as an
  ordinary `failed` outcome, not a new/parallel mechanism. PASS.
- **V. Human-in-the-Loop for State-Changing Actions** — `verify()` is already a read/re-resolution
  path with no state-changing side effect beyond recording the outcome event (which already
  happens today); this feature only narrows when re-resolution is attempted, it does not add a new
  state-changing action or approval-gated write. PASS / N/A.
- **VI. Monorepo & Framework Discipline (NestJS)** — change stays inside the existing `apps/core-api`
  NestJS module structure; no new app, no new framework. PASS.
- **VII. Spec-Driven, Test-Backed Delivery** — this plan follows the SDD workflow, and FR-007/SC-004
  require regression coverage that fails pre-fix and passes post-fix. PASS.
- **Integration requirements (v1.2.0)** — N/A. This is not a new or materially changed externally-
  facing integration (no new telemetry source, cloud account type, comms provider, auth provider,
  or source-control provider); it is an internal enforcement fix to an already-shipped, already-
  documented read path. No docs-site FR, no new agent-discovery surface, no new incident-triggering
  path is applicable.
- **Local-runnable-without-real-credentials (v1.4.0)** — N/A for the same reason: no integration is
  added or materially changed. The regression tests exercise the guard/scope logic with mocked
  ports exactly as `verification.service.spec.ts` and `guards.test.mjs` already do — no real
  third-party credential is ever required, matching (not newly satisfying) this gate.
- **Mandatory senior design review (v1.3.0)** — REQUIRED before `/speckit-tasks`. Given the narrow,
  single-call-site shape of this change (comparable to the "lightweight form" review noted on the
  sibling `specs/20260830-170207-real-account-agent-gaps/` feature), a lightweight review is
  appropriate: verify this plan's two load-bearing reuse claims — (1) `buildLiveScope` exists,
  is exported, and is already called outside of a live agent run by `chat-reaction.service.ts`
  with the exact signature `buildLiveScope(signals, tenant)`; (2) `guards.mjs`'s `inScope` is a
  pure function (`inScope(ctx, source, operation, resource)`) with no Strands/model/zod dependency,
  currently only imported from `.mjs` call sites — against the live source before `/speckit-tasks`
  proceeds. See `research.md` R1/R2 for the citations and the review note recording this check.

**Initial gate result**: PASS (no violations requiring Complexity Tracking).

## Project Structure

### Documentation (this feature)

```text
specs/20260830-172900-guard-scope-verification/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

No `contracts/` directory: this feature adds no new external interface (API endpoint, event type,
or plugin contract) — it narrows an existing internal call path. Per the plan template's own
guidance ("skip if project is purely internal"), contracts are omitted.

### Source Code (repository root)

```text
apps/core-api/src/
├── vetting/
│   ├── verification.service.ts       # MODIFIED: add scope check before re-resolution
│   └── verification.service.spec.ts  # MODIFIED/EXTENDED: new regression cases (FR-007)
└── diagnosis/
    └── live-data.ts                  # Referenced, likely unmodified: exports buildLiveScope,
                                       # deriveLiveResources reuse; LIVE_RESOURCES source/operation
                                       # lookup for the descriptor being verified

libs/diagnosis-agent/
├── src/guards.mjs                    # Referenced, unmodified: inScope() is the reused guard
└── test/guards.test.mjs              # Unmodified — no new guard semantics introduced
```

**Structure Decision**: Single-service change inside the existing `apps/core-api` monorepo app,
touching one guarded call site (`verification.service.ts`) and reusing existing exports from
`live-data.ts` and `guards.mjs` — no new project, package, or directory.

## Complexity Tracking

*No Constitution Check violations — this section intentionally left empty.*
