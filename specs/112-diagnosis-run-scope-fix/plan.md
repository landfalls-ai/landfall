# Implementation Plan: Stop Zombie Investigations & Make Live CloudWatch Scope Real

**Branch**: `112-diagnosis-run-scope-fix` | **Date**: 2026-08-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/112-diagnosis-run-scope-fix/spec.md`

## Summary

Two targeted bug fixes in the diagnosis agent's live-investigation path, both found and confirmed
live on incident `019fffb7-4c34-…` (Landfall 36):

1. **Real cancellation for abandoned runs.** `run-deadline.ts`'s `withDeadline()` currently only
   races a timeout against the running investigation — it never stops the investigation itself, so
   a timed-out run keeps querying providers and writing to the incident's timeline indefinitely
   (observed live: 20+ minutes and counting, only stopped by restarting the host process).
   `@strands-agents/sdk`'s `Agent` already ships cooperative cancellation
   (`agent.cancel()` / `invoke(prompt, { cancelSignal })`, confirmed by reading the installed
   SDK) — the fix is to actually use it, plus a start-time guard so a second investigation on an
   already-active incident can't run concurrently with the first.
2. **A real CloudWatch resource, not just the demo one.** The live scope for CloudWatch is
   hardcoded to six literal resource keys belonging to the built-in CloudFront-5xx demo scenario —
   the *only* source treated this way; every other connected source already gets a generic,
   non-hardcoded catch-all resource slot. The fix adds that same generic slot for CloudWatch,
   additively, alongside the untouched demo keys — so a real organization's real CloudWatch data
   becomes reachable without touching the demo/eval harness at all.

## Technical Context

**Language/Version**: TypeScript (NestJS, `apps/core-api`) + the diagnosis engine's own ESM
JavaScript (`libs/diagnosis-agent`, loaded via native dynamic `import()` from CommonJS core-api)
**Primary Dependencies**: `@strands-agents/sdk` (already adopted; this feature uses its existing,
documented `cancelSignal`/`agent.cancel()` cooperative-cancellation API — no new dependency)
**Storage**: N/A — no schema change. The existing incident timeline (Postgres, event-sourced) is
read, not extended; no new event type, no new table, no migration.
**Testing**: `node --test` (pure `libs/diagnosis-agent` guards/runner unit tests), Jest
(`apps/core-api` unit specs, incl. `opening-context.spec.ts`, `live-data.spec.ts`), the existing
Testcontainers live-demo integration spec (`dashboard-live-demo.integration-spec.ts`) and
diagnosis-agent eval harness (`eval.mjs`) as regression gates
**Target Platform**: Linux container (`core-api`, the same deployable this bug was observed in
live on AWS dev)
**Project Type**: Backend service fix (single NestJS app + one pure library) — no frontend change
**Performance Goals**: An abandoned run reaches zero further activity within 15 seconds of giving
up (SC-001/SC-002) — a correctness/resource-hygiene bound, not a throughput target
**Constraints**: MUST NOT weaken `guards.mjs`'s scope-derived-only-from-server-configuration
invariant (Constitution Principle II / the repo's own documented prompt-injection defense); MUST
NOT regress the CloudFront-5xx demo/eval harness (SC-004); zero new npm dependencies; zero new
timeline event types; zero new tables/migrations
**Scale/Scope**: Two files change behavior (`run-deadline.ts` + its call site in
`diagnosis.service.ts`; `opening-context.ts`'s `deriveLiveResources`), plus one call-site guard in
`diagnosis.service.ts`/`diagnosis.controller.ts` for concurrent-run handling — no new services, no
new libraries

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| I. Buy/Adopt Over Build | PASS — no new dependency. The cancellation fix is turning on a capability the already-adopted `@strands-agents/sdk` ships (R1), not building one. |
| II. Security & Multi-Tenant Isolation First | PASS — `ctx.scope` continues to be derived exclusively from `SignalsService.listPlugins(tenantId)` (server-side, per-tenant configuration). No change to `guards.mjs`; the prompt-injection invariant (scope never derived from alert/chat text) is explicitly re-verified in research.md R4, not merely assumed. |
| III. Built for Scale & Statelessness From Day One | PASS — **corrected during implementation** (an automated PR review, PR #1928, caught that the first cut of this row's claim was wrong): reading the timeline before deciding is not, by itself, correct across replicas — it is a check-then-act race with no lock narrowing the window. The concurrent-run guard closes it with a transaction-scoped Postgres advisory lock (`pg_advisory_xact_lock`, keyed per-incident — the same pattern `join-before-create.resolver.ts`/`selfmon.service.ts` already use), which serializes correctly across any number of stateless replicas because the serialization point is Postgres itself, not process memory. Proven by a real concurrent-request Testcontainers test (`diagnosis-run-concurrency.integration-spec.ts`), independently confirmed to fail without the lock and pass with it. |
| IV. Event-Sourced Truth & Immutable Auditability | PASS — no new event type. "Is a run currently active" is answered by folding the existing timeline (an `agent.run.started` with no later terminal event), consistent with the timeline being the source of truth. |
| V. Human-in-the-Loop for State-Changing Actions | PASS / N/A — this feature only bounds a read-only investigation loop; it does not touch `RemediationService` or any write/approval path. |
| VI. Monorepo & Framework Discipline (NestJS) | PASS — changes stay inside the existing `apps/core-api` `DiagnosisModule` and the existing `libs/diagnosis-agent` library; no new service, no new framework pattern. |
| VII. Spec-Driven, Test-Backed Delivery | PASS — this plan follows specify → plan (clarify skipped: zero `[NEEDS CLARIFICATION]` markers survived spec review); the demo/eval scenario is the existing deterministic regression gate for the scope change (SC-004), and new unit coverage is required for both fixes (see tasks, to be generated separately). |

No violations. Complexity Tracking table below is empty by design.

## Project Structure

### Documentation (this feature)

```text
specs/112-diagnosis-run-scope-fix/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── checklists/
│   └── requirements.md   # Spec quality checklist (/speckit-specify)
└── tasks.md              # Phase 2 output (/speckit-tasks command — NOT created by this plan)
```

No `contracts/` directory: this feature changes internal service/library behavior only — no new
or changed REST/realtime/event-schema surface for any external or cross-app caller.

### Source Code (repository root)

Existing monorepo structure (Constitution Principle VI) — no new app, no new library. Every
touched file already exists; this feature changes behavior inside them, in the existing
`apps/core-api` `DiagnosisModule` and the existing pure `libs/diagnosis-agent` library:

```text
apps/core-api/src/diagnosis/
├── run-deadline.ts                    # R1: withDeadline() gains real cancellation (an AbortController fired alongside the existing timeout), not just a race
├── diagnosis.service.ts               # R1: startRun() passes a cancelSignal through to runInvestigation(); R2: refuses/supersedes a start when a run is already active for the incident
├── diagnosis.controller.ts            # R2: surfaces the "already running" outcome (ConflictException — the file already imports and uses it elsewhere)
├── opening-context.ts                 # R3: deriveLiveResources() adds a generic cloudwatch/query slot alongside (not replacing) the six canonical demo keys
├── opening-context.spec.ts            # R3: existing "cloudwatch only gets exactly the canonical keys" test consciously updated to include the new slot
├── live-data.ts                       # Unchanged — its query port is already fully dynamic for any resource not in the hardcoded LIVE_RESOURCES map (research.md R3); read during research to confirm no change needed here
└── diagnosis-scope.structural.spec.ts # Unchanged — scoped to live-data.ts's buildLiveScope/buildLiveDataPorts, which this feature does not touch (verified in research.md R3)

libs/diagnosis-agent/src/
└── runner.mjs                         # R1: runInvestigation(ctx, ports, { model, cancelSignal }) passes cancelSignal through to Agent.invoke()'s existing options.cancelSignal
```

**Structure Decision**: Single project, no structural change — this is a behavior fix inside the
already-established `apps/core-api` + `libs/diagnosis-agent` split from feature 004/022/051/079.
No new app, library, table, or event type.

## Complexity Tracking

*No entries — Constitution Check above has zero violations to justify.*
