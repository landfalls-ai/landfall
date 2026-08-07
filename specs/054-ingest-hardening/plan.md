# Implementation Plan: Paging-Tool Ingest Hardening (Tests, Replay/Flood Posture, Docs)

**Branch**: `054-ingest-hardening` | **Date**: 2026-08-07 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/054-ingest-hardening/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #208 hardens the two new paging-tool ingest endpoints that sibling stories #206 (PagerDuty Webhooks v3, `apps/core-api/src/triggers/`) and #207 (Opsgenie action webhooks, `specs/052-opsgenie-webhook-ingest/`) add to the existing `POST /triggers` gateway. It adds no new route and no new persisted entity of its own. It (1) proves both endpoints are fail-closed and oracle-free under bad-signature, replayed, and malformed input, using the exact cost-ascending check-ordering pattern feature 040's `SnsSignatureGuard` already established for a public, credential-bearing ingest endpoint; (2) proves that ordering structurally, so a flood is rejected before it can reach the database; and (3) ships admin-facing setup docs so an operator can actually point PagerDuty/Opsgenie at Landfall. Because #206/#207 supply the concrete guard/controller/normalizer code this story tests, this plan's tasks are sequenced to depend on that code existing (see Complexity Tracking) rather than re-deriving it.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching the rest of `apps/core-api`.
**Primary Dependencies**: `@nestjs/common`/`@nestjs/testing`, `@nestjs/throttler` (already used for rate limiting elsewhere), `testcontainers` + the repo's existing Postgres/Redis Testcontainers harness (`apps/core-api/test/integration/*.integration-spec.ts` pattern). No new runtime dependency.
**Storage**: PostgreSQL (existing `Incident`/timeline-event tables via `libs/persistence`; this story reads/asserts against them, adds no migration).
**Testing**: Jest unit tests (structural/check-ordering assertions) + Testcontainers integration specs (`apps/core-api/test/integration/`), mirroring `apps/core-api/test/integration/trigger.integration-spec.ts` and feature 040's `sns-signature.guard` test suite.
**Target Platform**: Linux server (core-api container), same as every other trigger-ingest route.
**Project Type**: Web service (NestJS monorepo) — backend-only; no frontend or CLI change.
**Performance Goals**: A rejected request must resolve without a database round-trip once it fails a pre-database check (SC-002) — no numeric throughput target beyond "no DB amplification," matching feature 040's posture.
**Constraints**: MUST NOT modify existing CloudWatch/Datadog ingest behavior (FR-010); MUST NOT introduce a new credential or secret-storage mechanism (reuses #206/#207's per-org secret, itself reusing feature 041's `SecretsBackend`/`integration_configs` pattern); request body size MUST be capped (FR-007).
**Scale/Scope**: Two endpoints (`POST /triggers/pagerduty`, `POST /triggers/opsgenie` — exact paths owned by #206/#207), one shared doc page, no new service.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure component. Reuses the in-repo `SnsSignatureGuard`-style pattern (cost-ascending checks, uniform rejection body) rather than adopting or building a new WAF/anti-replay library — proportionate for a per-tenant-secret-authenticated webhook, not a public unauthenticated one (SNS's threat model, which required cryptographic signature verification against a CA-issued cert, is stricter than PD/OG's shared-secret model). PASS.
- **II. Security & Multi-Tenant Isolation First**: Directly in scope — this story *is* the security-hardening pass for #206/#207's ingest surface. Rejections are uniform/oracle-free (FR-002); no cross-tenant secret confusion is distinguishable from any other auth failure. PASS.
- **III. Built for Scale & Statelessness**: No new stateful component; idempotency (FR-004) is derived from the existing timeline/linkage state #206/#207 already persist, not new in-process state, so it is safe across replicas. PASS.
- **IV. Event-Sourced Truth & Auditability**: Verifies (does not weaken) that #206/#207 append timeline events correctly and exactly once per real provider event; rejected requests produce no partial event. PASS.
- **V. Human-in-the-Loop**: Not applicable — ingest opens/attaches incidents (an existing, already-approved automation class shared with CloudWatch/Datadog), it does not execute a remediation action. N/A.
- **VI. Monorepo & Framework Discipline**: All work lands inside `apps/core-api` using existing Nest guards/controllers/testing conventions; no new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan's entire purpose is closing a test-coverage and documentation gap; SC-001–SC-004 are directly measurable. PASS.

No violations requiring a Complexity Tracking entry on constitutional grounds. The one recorded complexity is a *sequencing* dependency, not a principle violation — see below.

## Project Structure

### Documentation (this feature)

```text
specs/054-ingest-hardening/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── ingest-hardening.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/
├── src/
│   └── triggers/
│       ├── pagerduty.guard.ts          # from #206 — this story adds no new guard, only tests/verifies its ordering
│       ├── opsgenie-webhook.guard.ts   # from #207 — same
│       └── normalize.ts                # existing CloudWatch/Datadog normalizer; #206/#207 add PD/OG branches; FR-010 pins this unchanged
└── test/
    └── integration/
        ├── trigger-pagerduty-hardening.integration-spec.ts   # NEW — this story
        └── trigger-opsgenie-hardening.integration-spec.ts    # NEW — this story (may consolidate with #207's own suite; see research.md)

docs/
└── integrations/
    └── paging-tool-setup.md            # NEW — this story (FR-008/FR-009)
```

**Structure Decision**: Pure addition to the existing `apps/core-api` trigger-gateway module (Option 1 / single-project — this is a backend-only hardening + docs story inside the existing monorepo web service, no frontend/mobile split applies). New integration-test files live alongside the existing `apps/core-api/test/integration/*.integration-spec.ts` suite; the setup doc lands under `docs/integrations/` (a new subdirectory — the repo currently has no dedicated home for admin-facing integration setup docs; `research.md` records this choice and the alternative considered).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No constitutional violations. One non-constitutional complexity is recorded for transparency: this story's tasks are **sequenced after, and depend on,** #206's and #207's own implementation tasks landing first (there is nothing to integration-test or document until the endpoints exist). `tasks.md` marks the dependent tasks explicitly rather than silently assuming the endpoints are present; if #206/#207 have not merged by the time this story's tasks are picked up, the dependent tasks block cleanly instead of guessing at an unstable interface.
