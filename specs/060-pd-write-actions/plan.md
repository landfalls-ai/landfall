# Implementation Plan: PD incident create/ack/resolve from the room (approval-gated)

**Branch**: `060-pd-write-actions` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/060-pd-write-actions/spec.md`

## Summary

Add three new PagerDuty write actions (create/acknowledge/resolve incident)
as room-proposable, approval-gated actions. The load-bearing design decision
(research.md R1) is to build this on the EXISTING `libs/remediation`
propose→approve→execute state machine (feature 007) — the same
`RemediationService`/`RemediationController` already used for AWS
remediation — rather than forcing a PagerDuty API write into feature-009's
message-shaped (`channel`+`body`) `CommsService`/`OutboundMessage` type. A
new `PagerDutyWriteAdapter implements WriteAdapter` (mirrors the existing
`AwsRemediationAdapter`) is registered alongside it in `RemediationService`,
supporting three new `actionType` values (`pagerduty.incident.create`,
`.acknowledge`, `.resolve`). It uses a NEW, separately-configured
`writeApiToken` field on the existing PagerDuty provider config — the
existing read-only `apiToken` (feature 028) is never read by this adapter.
"Linked PagerDuty incident" resolution reuses the existing
`pagerduty.incident.linked`-shaped fact already recorded by story #206's
trigger-ingest path; a successful "create" send appends that same event
type so later ack/resolve proposals find it. Zero new endpoints — the
existing generic `/remediation` propose/approve/execute routes work
unchanged; this feature is entirely a new adapter + a new credential field +
a propose-time validation (linked-incident-exists) + provenance wiring.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: `@pagerduty/pdjs` (already a dependency of
`libs/integrations`, used unchanged by this feature's write calls — same
client library, different token). No new npm dependency.
**Storage**: N/A — no new Prisma model, no migration. Reuses the existing
`remediation.*` timeline event types unchanged (no new event type there) and
reuses `pagerduty.incident.linked` (story #206) for the PD-incident-id
linkage fact — zero new timeline event types anywhere in this feature.
**Testing**: Jest unit tests for `PagerDutyWriteAdapter` against an injected
fake PD client (mirrors `pagerduty-oncall.contract-spec.ts`'s fixture style)
covering create/ack/resolve success and honest-failure paths; a
Testcontainers integration spec covering the full propose→approve→send flow
end-to-end including the write-credential-not-configured fail-closed path
and the concurrent-approval/duplicate-send race (reusing the existing
`libs/remediation` guard's already-proven at-most-once guarantee — this
feature adds no new concurrency logic to re-test, only a new adapter under
it).
**Target Platform**: `apps/core-api` (NestJS) — extends the existing
`RemediationModule`; `apps/web` for the room-facing propose/approve UI
(reuses the existing remediation-proposal UI pattern from feature 007/027).
**Project Type**: Web application (NestJS backend + React frontend) within
the existing monorepo — extends existing apps, no new deployable service.
**Performance Goals**: N/A — a human-paced, low-frequency action path (a
room member proposing/approving an action), not a hot path.
**Constraints**: Fails closed when the write credential is absent (spec
FR-005) — the adapter's `supports()` returns true for the three PD action
types regardless of credential state (so the guard's existing "no-adapter"
reason is never conflated with "not configured"), but `execute()` itself
returns an honest `AdapterResult{ok:false}` naming the missing-credential
reason, mirroring how `OnCallService.resolveOnCall()` already distinguishes
"not configured" from a transport failure. Write credential is NEVER read
from the same config key as the read-only token (spec FR-004, Constitution
Principle II). Zero behavior change to any existing `remediation.*`
consumer, the AWS adapter, or the existing on-call read path (spec
Assumptions).
**Scale/Scope**: One new adapter (`PagerDutyWriteAdapter`,
`apps/core-api/src/remediation/`), one new credential field on the existing
PagerDuty provider config (`libs/integrations`), one small propose-time
validation addition (linked-PD-incident lookup) in `RemediationService`, and
the write path's provenance already comes for free from the existing
`remediation.*` event shape. No other file in the monorepo is expected to
change beyond `apps/web`'s existing remediation-proposal UI gaining PD
action types to the picker.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. Reuses the already-adopted
  `@pagerduty/pdjs` client and the already-built `libs/remediation`
  propose/approve/execute machinery; the only new code is a thin adapter
  translating three action types into PD API calls, exactly the shape
  Principle I expects of an adapter.
- **II. Security & Multi-Tenant Isolation**: PASS. The write credential is a
  new, separately-configured, tenant-scoped secret (feature 041's
  vault-backed resolution, same as every other integration credential) —
  never inherited from the read-only token (spec FR-004, this story's
  headline security constraint).
- **III. Scale & Statelessness**: PASS. The adapter is a stateless
  request/response translator; all durable state (proposal, approval, send
  outcome) is the existing event-sourced `remediation.*` timeline, unchanged
  in shape.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS. Every proposal,
  approval, and send outcome is already an immutable timeline event via the
  existing `libs/remediation` event builders — this feature adds zero new
  event types, only a new `actionType` value flowing through the existing
  ones, plus reuse of the existing `pagerduty.incident.linked` fact for the
  PD-incident-id association (FR-007/FR-008).
- **V. Human-in-the-Loop**: PASS — this is the feature's entire point. Every
  write is gated by the existing `canExecute()` guard (version-bound human
  approval, at-most-once), unmodified.
- **VI. Monorepo & NestJS Discipline**: PASS. All changes live inside
  existing monorepo libs/apps (`libs/integrations`, `apps/core-api`'s
  existing `RemediationModule`); no new deployable service, no new NestJS
  module.
- **VII. Spec-Driven, Test-Backed**: PASS. specify → plan (this document) →
  tasks → analyze → implement. New adapter gets fixture-driven unit tests;
  the full propose→approve→send flow (including the fail-closed and
  at-most-once paths) gets integration coverage building on the existing
  `apps/core-api/test/integration/` remediation suite's conventions.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/060-pd-write-actions/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── pagerduty-write-adapter.md   # actionType → params/result contract
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── pagerduty-adapter.ts   # EXTEND — add `writeApiToken` field to configSchema
│                          #   (separate from `apiToken`); add `createIncident()`,
│                          #   `acknowledgeIncident()`, `resolveIncident()` methods
│                          #   using ONLY writeApiToken, fail-closed when absent
│                          #   (mirrors readOnCall()'s missing-credential handling)
└── test/
    └── pagerduty-write.contract-spec.ts   # NEW — fixture-driven write-call tests

apps/core-api/src/remediation/
├── pagerduty-write-adapter.ts   # NEW — PagerDutyWriteAdapter implements WriteAdapter
│                          #   (mirrors aws-remediation-adapter.ts's shape).
│                          #   supports() matches the 3 pagerduty.incident.* types;
│                          #   execute() calls the libs/integrations methods above,
│                          #   maps AdapterResult, and on a successful `create`
│                          #   appends `pagerduty.incident.linked` (story #206's
│                          #   existing event type) so later ack/resolve proposals
│                          #   on this incident find the linked id
├── remediation.service.ts  # EXTEND — register PagerDutyWriteAdapter in the
│                          #   adapters list (mirrors AwsRemediationAdapter
│                          #   registration exactly); add propose-time validation:
│                          #   reject an ack/resolve proposal when no
│                          #   `pagerduty.incident.linked` fact exists yet (FR-006)
└── remediation.module.ts   # EXTEND (only if a new provider/import is needed for
                            #   the linked-incident lookup — likely none, since
                            #   RemediationService already has IncidentsService)

apps/web/src/
└── features/warroom/ (or wherever the existing remediation-proposal UI lives)
    # EXTEND — add the 3 PD action types to the existing propose-action picker;
    # no new component pattern, reuses feature 007/027's existing proposal UI
```

**Structure Decision**: Extends the existing `RemediationModule` (feature
007) along its established adapter-registration seam, plus a small
credential-field addition to the existing PagerDuty provider config
(feature 018c/028). No new project, module, service, or timeline event type
is introduced.

## Complexity Tracking

*No Constitution Check violations — table not required.*
