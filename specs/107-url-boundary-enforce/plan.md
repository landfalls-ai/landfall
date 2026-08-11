# Implementation Plan: Enforce `type: 'url'` Config Fields at the Boundary

**Branch**: `107-url-boundary-enforce` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/107-url-boundary-enforce/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Every admin-supplied config field an integration adapter declares `type: 'url'` (AWS `endpoint`, Datadog `apiBase`, the internal mock provider's `baseUrl`) reaches a real network client with zero address validation today — no scheme check, no hostname check, no address classification. This plan closes that gap on the two admin-facing write paths that can trigger an outbound request from wizard-supplied config (`POST :id/configure`, `POST :id/health-check`) by reusing, not re-deriving, feature 043's already-proven address-classification policy (`classifyAddress`/`classifyHostname`/`resolveAndValidate`). The policy code is extracted from `libs/tenant-idp` into a new dependency-free shared library, `libs/net-policy`, so `libs/integrations` can adopt it without inverting `tenant-idp`'s identity-shaped dependency direction. A new async guard, `assertUrlFieldsAllowed`, derives its guarded-field set from each adapter's own `configSchema` (never a hardcoded list) and runs immediately in both `IntegrationsService.configure()` and `.healthCheck()`, before anything is persisted or dialled. The existing dev-only insecure-HTTP exemption pattern (`AppConfigService.tenantIdp.allowInsecureHttp`, clamped to `false` in production) is mirrored with its own new flag so local/CI flows against LocalStack and mock Datadog keep working unmodified. A refusal is a structured `BadRequestException` body, distinguishable in shape from the two existing string-message `BadRequestException`s already on these same methods (missing-required-field, provider-credential-refused).

## Technical Context

**Language/Version**: TypeScript (NestJS monorepo, existing `apps/core-api` + `libs/*` conventions)
**Primary Dependencies**: None new. Reuses `node:dns`/`node:http`/`node:https` (already used by `libs/tenant-idp/src/safe-fetch.ts`), `@nestjs/common` (`BadRequestException`), the existing `IntegrationRegistry`/`IntegrationsService`.
**Storage**: N/A (no schema/migration change — this is a request-time validation gate, not a data model change).
**Testing**: `node --test` / Jest unit tests for the pure guard and the extracted `libs/net-policy`; existing `apps/core-api/test/integration/` Testcontainers suites (`integration-config-durability.integration-spec.ts` and any AWS/Datadog LocalStack-backed spec) as the unmodified regression gate for SC-003.
**Target Platform**: Linux server (existing `core-api` NestJS service).
**Project Type**: Web service — backend-only change (`libs/net-policy` new, `libs/integrations` + `apps/core-api/src/integrations` modified). No `apps/web` change (no UI acceptance criterion in spec.md).
**Performance Goals**: Not a throughput-sensitive path (admin-only, low-frequency configure/health-check calls); a DNS lookup per guarded field is acceptable latency for an already-network-bound "Test connection" action.
**Constraints**: Zero new runtime dependency (Principle I — the epic already evaluated and rejected a third-party SSRF filter); zero new migration; zero new infrastructure component; must not alter existing provider-error message detail; must not touch the IMDSv2 `http_tokens = "required"` Terraform control (out of scope, unrelated layer).
**Scale/Scope**: Three existing guarded fields today (AWS `endpoint`, Datadog `apiBase`, mock `baseUrl`), auto-extending to any future adapter's `type: 'url'` field with zero additional wiring (User Story 2 / SC-002).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new dependency. The epic (#331) already recorded evaluating and rejecting third-party SSRF filters (`ssrf-req-filter`, `request-filtering-agent`) because neither re-validates redirect hops nor pins the resolved IP; this plan reuses the in-tree, already-adopted `safe-fetch`/`ip-policy` policy rather than reopening that evaluation.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this story is itself a direct instance of this principle: closing an SSRF gap on an admin-facing write surface, before anything is persisted or dialled, with default-deny behavior (a forbidden address is refused, not a soft warning).
- **III. Built for Scale & Statelessness From Day One** — PASS. The guard is a pure, per-request check (a DNS lookup + in-memory classification) with no new stateful component; nothing here introduces a single-node assumption.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A/PASS. No incident-timeline event is involved; this is a request-time input-validation gate on an administrative config surface, not incident state. (A refusal reason is available to be logged via the existing app logger, consistent with how `SafeFetchError` reasons are already handled — no new audit-trail requirement is introduced or removed.)
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This story restricts what an already-human-initiated admin action (`configure`/`health-check`) is permitted to do; it introduces no new automation and no new unattended write.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. `libs/net-policy` is an ordinary new monorepo library, following the same shape as every other `libs/*` package; `IntegrationsService` continues to use NestJS's own `BadRequestException`.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → clarify → plan → tasks. SC-001–SC-006 are all measurable and test-backed (see `quickstart.md` and `tasks.md`).

**Integration documentation gate (constitution v1.1.0)**: N/A. This story does not add or materially change an externally-facing integration (no new provider, no new telemetry source, no new auth provider) — it tightens validation on config fields three already-documented providers already have. No `apps/docs` change is required.

No violations. Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/107-url-boundary-enforce/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/
├── net-policy/                          # NEW — extracted from libs/tenant-idp
│   ├── src/
│   │   ├── ip-policy.ts                 # moved verbatim (classifyAddress/classifyHostname/…)
│   │   ├── resolve.ts                   # resolveAndValidate + SafeFetchError (address-resolution half of safe-fetch.ts)
│   │   └── index.ts
│   └── project.json / tsconfig / package.json  # standard libs/* scaffold
│
├── tenant-idp/
│   └── src/
│       ├── ip-policy.ts                 # DELETED — re-exported from @landfall/net-policy where still referenced
│       └── safe-fetch.ts                # MODIFIED — imports resolveAndValidate/ip-policy from @landfall/net-policy;
│                                         #            keeps its own full-fetch machinery (redirects, size caps, content-type)
│
└── integrations/
    └── src/
        ├── validate.ts                  # UNCHANGED — stays pure/sync
        ├── url-guard.ts                 # NEW — assertUrlFieldsAllowed(schema, values, opts)
        └── types.ts                     # UNCHANGED (ConfigField.type already includes 'url')

apps/core-api/
└── src/
    ├── config/ (or libs/config)
    │   └── app-config.service.ts        # MODIFIED — new `integrationUrlPolicy` getter, mirrors `tenantIdp.allowInsecureHttp`
    │
    └── integrations/
        ├── integrations.service.ts      # MODIFIED — configure()/healthCheck() call assertUrlFieldsAllowed
        └── integrations.service.spec.ts # MODIFIED — new coverage
```

**Structure Decision**: Backend-only change inside the existing NestJS monorepo. One new library (`libs/net-policy`) extracted from `libs/tenant-idp` to break the dependency-direction problem the epic names; `libs/integrations` and `apps/core-api/src/integrations` gain the guard and its wiring. No `apps/web` change — this story's acceptance criteria are entirely server-side (request refusal), and the existing web integrations wizard already surfaces whatever error message the server returns.

## Complexity Tracking

*No entries — Constitution Check has no violations to justify.*
