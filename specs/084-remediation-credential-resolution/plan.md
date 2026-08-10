# Implementation Plan: Per-Organization Remediation Write Credentials

**Branch**: `084-remediation-credential-resolution` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/084-remediation-credential-resolution/spec.md` (GitHub issue #290, epic #289 story 1)

## Summary

`RemediationService` builds its one real write adapter (`AwsRemediationAdapter`) exactly once, at
process construction, from `AppConfigService.aws` — a single, process-wide AWS credential set.
`AwsRemediationAdapter.execute()` is handed the approving organization's `tenantId` in its
`AdapterContext` and never reads it. The fix mirrors feature 046's read-side precedent
(`CommsService.adaptersFor(slug)`): resolve the organization's own AWS credentials **inside**
`execute()`, per call, by reusing 046's `TenantCredentialResolver` (same 60-second cache, same
fail-closed `not-configured` / `ambiguous` / `unknown-connection` handling) — and build no
credentialed AWS SDK client until that resolution is known good for that one call. The existing
human-approval gate (`canExecute`, feature 007) is untouched; this changes only which credential
an already-approved action executes with.

## Technical Context

**Language/Version**: TypeScript (Node.js), NestJS — same as the rest of `apps/core-api`.
**Primary Dependencies**: `@aws-sdk/client-ecs`, `@aws-sdk/client-cloudfront` (already used by
`AwsRemediationAdapter`); `@aws-sdk/client-sts` (already used by `AwsIntegrationAdapter` via
`TenantCredentialResolver`). No new package.
**Storage**: PostgreSQL, via the existing `integration_configs` table (migration `0022`, feature
046) — read-only from this feature's perspective. No migration.
**Testing**: `node --test`/Jest unit tests for the adapter and service; the existing Testcontainers
suite `apps/core-api/test/integration/remediation.integration-spec.ts`, extended (not replaced)
with the two-organization/two-account isolation case and the fail-closed-refusal cases.
**Target Platform**: Linux containers (core-api), same as today.
**Project Type**: Backend service change inside the existing monorepo (`apps/core-api` +
`libs/remediation`) — no frontend, no CLI, no new deployable.
**Performance Goals**: No new goal beyond "does not add a Postgres/STS round trip on every
execute() beyond what 046's already-cached resolver costs" — resolution is bounded by the
existing 60-second cache, identical to the read-side cost profile.
**Constraints**: MUST NOT weaken or bypass `canExecute` (Principle V). MUST NOT introduce a
second, independently-cached path to AWS credentials (FR-003). MUST NOT hold a credentialed SDK
client beyond a single `execute()` call (FR-002/SC-002).
**Scale/Scope**: One write adapter (`AwsRemediationAdapter`), one service (`RemediationService`),
one module wiring change (`remediation.module.ts`), plus the two now-stale doc comments FR-009
names. No new entities, no new routes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component. The credential mechanism
  (AWS STS AssumeRole via `TenantCredentialResolver`/`AwsIntegrationAdapter`) was already adopted
  by feature 046; this feature is reuse, not a new adoption. Recorded in `research.md` for
  traceability, per Principle I's evidence requirement.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this feature is a direct fix
  *toward* this principle: today's shared, process-wide write credential is exactly the isolation
  failure this principle prohibits ("no identity, token, or request scoped to one tenant can
  read or modify another tenant's data"). SC-001/SC-002/SC-005 in the spec are this principle's
  acceptance test for the write path.
- **III. Built for Scale & Statelessness From Day One** — PASS. `RemediationService` remains
  stateless with respect to correctness; per-call credential resolution (rather than
  constructor-cached) is *more* stateless than today, not less. The 60-second in-process cache is
  the same bounded, restart-safe cache 046 already established — not new shared state.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS, unaffected. `executing`/`executed`/
  `failed` timeline events are unchanged by this feature (epic #289 story 4, "record which
  connection executed," is an explicit, separate, lower-priority follow-up story — not this one).
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, and explicitly a non-goal to touch.
  `canExecute` (feature 007) still gates every invocation, unchanged, before adapter selection.
  FR-006/FR-010 and SC-004 exist specifically to keep this gate provably untouched.
- **VI. Monorepo & Framework Discipline** — PASS. Change stays inside the existing NestJS
  `apps/core-api` + `libs/remediation` structure; no new service, no new framework.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → plan → tasks;
  acceptance scenarios and success criteria are already testable/measurable in `spec.md`.
- **Integration documentation gate** — N/A. This feature does not add or materially change an
  externally-facing integration *type* — AWS remediation and its docs already exist (feature 018,
  079); this changes only which organization's already-connected credentials a write uses. No new
  customer-facing setup step is introduced, so no docs-site FR is required.

No violations. Complexity Tracking table intentionally omitted (nothing to justify).

## Project Structure

### Documentation (this feature)

```text
specs/084-remediation-credential-resolution/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (adapter/service interface contract)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/remediation/
├── remediation.service.ts        # constructor stops building AwsRemediationAdapter;
│                                  # execute() resolves per-tenant credentials per call
├── remediation.module.ts         # DI wiring: inject TenantCredentialResolver (or the new
│                                  # narrow credential-lookup it exposes) instead of AppConfigService.aws
├── aws-remediation-adapter.ts    # execute() builds its ECS/CloudFront clients from the
│                                  # per-call resolved credentials, not constructor config
└── (existing) *.spec.ts          # unit coverage for the above

apps/core-api/src/signals/
└── tenant-credential-resolver.ts # additive: a narrow, reused-cache way for the write path
                                   # to obtain raw AWS credentials for an 'ok' resolution
                                   # (exact shape decided in research.md R1)

libs/remediation/src/
└── adapter.ts                    # AdapterContext already carries tenantId (no change);
                                   # stale header comment corrected (FR-009)

apps/core-api/test/integration/
└── remediation.integration-spec.ts  # extended: two-org/two-account isolation,
                                      # not-configured / ambiguous refusal cases
```

**Structure Decision**: No new project or app. This is a backend-only change entirely inside the
existing `apps/core-api` (remediation + signals) and `libs/remediation` — the same structure
feature 046 (read side) and feature 007 (the original write adapter) already used. No frontend
change: the responder-facing approve/execute UI is unaffected; only which credential the already-
approved call executes with changes.

## Complexity Tracking

*No entries — Constitution Check reported no violations.*
