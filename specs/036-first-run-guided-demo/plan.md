# Implementation Plan: First-Run Guided Demo

**Branch**: `036-first-run-guided-demo` | **Date**: 2026-07-30 | **Spec**: `specs/036-first-run-guided-demo/spec.md`
**Input**: Feature specification from `specs/036-first-run-guided-demo/spec.md` (clarify-complete)

## Summary

On first organization creation, seed one narrative demo incident (022's CloudFront-5xx root-cause
chain) and a matching set of planted flags into a newly-hosted, publicly-reachable LocalStack
instance on the dev EC2 app instance (035). A wizard walks the user through two required, gated
connections — their own `aws` CLI pointed at the hosted LocalStack, and their own coding agent
joined via the existing 021 magic-link MCP flow — before the investigator starts. On completion or
skip, the demo incident auto-archives and stays excluded from org metrics.

Nearly every piece reuses existing, already-shipped code (see spec's "core insight" table); this
plan's job is wiring, not new mechanics.

## Technical Context

**Language/Version**: TypeScript (NestJS 10 backend, React 18 frontend) — matches the rest of the monorepo.
**Primary Dependencies**: `@aws-sdk/client-ecs`/`client-s3`/`client-cloudwatch-logs` (already used by
`libs/simulation/src/ctf/flags.ts`, reused as-is), existing `EdgeShareService` (021), existing
`AppConfigService.aws` (`AWS_ENDPOINT_URL`, already wired for LocalStack but currently unused/dead
in deployed dev — this feature activates it for real).
**Storage**: PostgreSQL (event-sourced timeline, no new tables — see Data Model). LocalStack's own
in-memory state (ECS/S3/CloudWatch Logs) holds the planted scenario; not backed up, reset on
container restart (acceptable — reseed idempotently on next demo trigger).
**Testing**: Jest unit tests for the new seeding/gating/archive logic; Testcontainers integration
tests where feasible. The hosted-LocalStack container itself is verified by manual deploy +
`aws s3 ls` etc., matching how 022's LocalStack flow is already validated (no LocalStack-in-CI
here — this is a real hosted service, not a test fixture).
**Target Platform**: `deploy/aws/envs/dev` — the existing single EC2 `t4g.small` app instance (035).
**Project Type**: Web application (NestJS backend + React SPA), within the existing monorepo.
**Performance Goals**: No new goals; SC-001's exact time budget is intentionally left open per the
spec (depends on real CLI-setup UX, to be measured once built, not guessed here).
**Constraints**: No new investigation/remediation mechanics (spec's own hard constraint). Approval
gate unchanged (Principle V). Public LocalStack endpoint MUST be rate-limited (FR-011).
**Scale/Scope**: One new backend module (`apps/core-api/src/demo/`), one new Caddy route +
LocalStack docker-compose service (`deploy/aws/modules/app_instance`), one new web wizard flow.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. LocalStack (already adopted, feature 022) is reused for real
  hosting instead of introducing a new simulation mechanism; no new infra class.
- **II. Security & Multi-Tenant Isolation First** — PASS with one recorded, deliberate exception:
  the LocalStack endpoint itself is intentionally public and unauthenticated (spec's own Decision)
  — it holds no real data/credentials by construction, and FR-011 requires rate-limiting as the
  guardrail. The demo *incident* stays ordinary RLS-isolated tenant data (FR-001); only the shared
  sandbox infrastructure underneath is deliberately not tenant-scoped (spec Decision consequence 3,
  explicitly named as a limitation, not an oversight).
- **III. Built for Scale & Statelessness** — Deviation, justified and time-boxed: ONE shared
  LocalStack instance is a single point of contention for concurrent demo runs. Matches this
  project's already-accepted 035 precedent (single EC2 instance, no HA, explicitly interim). See
  Complexity Tracking.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. The demo incident is ordinary
  timeline-event data; synthetic tagging and archival both ride the existing event-sourcing
  machinery (no new tables, no side-channel state).
- **V. Human-in-the-Loop** — PASS, unchanged. FR-004 explicitly keeps remediation propose-only/
  dry-run for the demo, same as real incidents.
- **VI. Monorepo & Framework Discipline** — PASS. New code lives in `apps/core-api/src/demo/`
  (NestJS module) and `apps/web/src/features/demo-wizard/`, following existing conventions.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows the now-clarify-complete
  spec; acceptance scenarios/FRs are the test basis.

## Project Structure

### Documentation (this feature)

```text
specs/036-first-run-guided-demo/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
apps/core-api/src/demo/
├── demo.module.ts
├── demo-seed.service.ts       # US1: seed the one synthetic demo incident + trigger LocalStack seeding
├── demo-connection.controller.ts  # US3: LocalStack reachability check + connection-state polling
└── demo-connection.service.ts

libs/simulation/src/ctf/flags.ts   # UNCHANGED — plantCtfFlags() reused directly for LocalStack seeding

apps/web/src/features/demo-wizard/
├── DemoWizard.tsx              # US2: progressive-disclosure shell
├── ConnectLocalStackStep.tsx   # US3 step 1
├── ConnectAgentStep.tsx        # US3 step 2 (reuses existing edge/agent-share UI patterns)
└── api.ts

deploy/aws/modules/app_instance/
├── templates/docker-compose.yml.tftpl   # + new `localstack` service
└── (Caddy config)                        # + rate-limited public route for the LocalStack port
```

**Structure Decision**: Existing NestJS-monorepo-mode layout, new `demo` module alongside
`onboarding`/`incidents`/`edge`; new web feature directory alongside `features/auth`,
`features/warroom`. Infra changes are additive to the existing `app_instance` Terraform module
(035) — no new module, since this is one more container on the same instance.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|---------------------------------------|
| Shared (not per-tenant) LocalStack instance — Principle III statelessness/scale deviation | Per-demo ephemeral LocalStack containers (true isolation) needs container orchestration this single-EC2-instance architecture doesn't have yet | Rejected for now per spec Decision consequence 3 — explicitly named, time-boxed to the current interim single-instance posture (matches 035's own accepted deviation), not silently accepted |
| Public, unauthenticated LocalStack endpoint — Principle II | A per-user credentialed LocalStack proxy would give real connection tracking (solving the "verify CLI connection" problem cleanly too) | Real scope for a follow-up; LocalStack Community has no per-user auth model to proxy against without building one from scratch, which is exactly the "new investigation/remediation mechanics" this spec forbids adding |
