# Implementation Plan: Record which organization connection executed an approved action

**Branch**: `087-record-executing-connection` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/087-record-executing-connection/spec.md` (GitHub issue #293, epic #289 story 4)

## Summary

`remediation.executing`/`remediation.executed` (`libs/remediation/src/events.ts`) record `adapterId: 'aws'` only — the adapter *class*, which was a stand-in for "the account" only while there was one process-wide credential. This adds an additive, optional `connection: {connectionId, label?, accountId?}` field to both event builders, populated by `RemediationService.execute()` from the SAME per-organization AWS connection data every other story in epic #289 already reads: `ConfigStore.list(tenantId)` (feature 046/041). `StoredIntegration.list()` already returns `connectionId`, `label`, and `nonSecrets` per row — `nonSecrets.roleArn` (the connection's own stored role ARN, never a secret) is fed through the already-exported pure helper `accountIdFromArn()` (`libs/integrations/src/aws-adapter.ts:189`) to derive an account id with **zero additional network call**, satisfying the story's own literal reading of "the account/role identifier where the resolver already has it." A `keys`-mode connection has no ARN to parse, so its account id is honestly recorded as absent rather than guessed.

This reuses the exact `ConfigStore.list(tenantId)` read sibling story #292 (`specs/086-no-connection-outcome/`) already performs at the same point in `execute()` (immediately after the guard, before adapter selection) — when both land, one list call serves both stories' needs; this plan does not introduce a second, independently-timed read where #292's already exists (research.md R1).

## Technical Context

**Language/Version**: TypeScript (Node.js), NestJS — same as the rest of `apps/core-api`.
**Primary Dependencies**: `@landfall/integrations` (`ConfigStore`, `CONFIG_STORE` token, `accountIdFromArn` — all already exported, already a dependency of `apps/core-api`). No new package.
**Storage**: PostgreSQL, via the existing `integration_configs` table (migration `0022`, feature 046) — read-only, via the existing `ConfigStore.list()` call. No migration.
**Testing**: `node --test`/Jest unit tests in `libs/remediation` (event-builder + reducer) and `apps/core-api/src/remediation` (service-level provenance capture); the existing Testcontainers suite `apps/core-api/test/integration/remediation.integration-spec.ts`, extended.
**Target Platform**: Linux containers (core-api), same as today.
**Project Type**: Backend service change inside the existing monorepo (`libs/remediation` + `apps/core-api/src/remediation`) plus the same two downstream renderers sibling story #292 already touches (`libs/scribe`, `libs/mcp-gateway`).
**Performance Goals**: No new goal — the `ConfigStore.list(tenantId)` read this feature relies on is either already being performed (once sibling story #292 lands) or is a single additional Postgres read per real AWS execution (a low-frequency, human-approval-gated event, not a hot path).
**Constraints**: MUST NOT add a network call to AWS/STS purely to obtain an account id (FR-003, spec Assumptions). MUST NOT touch or log credential material — `nonSecrets.roleArn` is, as its name states, never a secret. MUST NOT add a database migration or new event type (FR-007/FR-008).
**Scale/Scope**: One event-builder file (`libs/remediation/src/events.ts`), one reducer (`libs/remediation/src/state-machine.ts`, additive field carry-through only, no status-projection change), one service (`RemediationService.execute()`), the same two downstream renderers (`libs/scribe/src/postmortem.ts`, `libs/mcp-gateway/src/brief.ts` + `incident-reader.ts`) sibling story #292 already extends for a different reason. No new entities, no new routes, no new event type.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component. `accountIdFromArn` and `ConfigStore.list()` (both feature 046) are reused verbatim.
- **II. Security & Multi-Tenant Isolation First** — PASS. The read is the calling organization's own `ConfigStore.list(tenantId)` (already RLS-scoped). No secret value is read, recorded, or logged anywhere (SC-004) — `roleArn` is explicitly non-secret, and no `accessKeyId`/`secretAccessKey`/`sessionToken` field is ever touched by this feature's code path.
- **III. Built for Scale & Statelessness From Day One** — PASS. A per-call, stateless read of already-cached-scale data (bounded by an organization's connection count); no new shared state.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS, and this feature is a direct instance of the principle: it is what finally makes the "who did what, where" question answerable from the timeline alone for the write path, matching what already holds for every other actor/target fact recorded elsewhere. Additive optional payload fields on existing event types (FR-008) — no new event type, no schema migration, replay-safe (FR-005/SC-005).
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, and explicitly a non-goal to touch (FR-010). `canExecute` is unaffected; this only changes what is additionally recorded about an execution that already passed the gate.
- **VI. Monorepo & Framework Discipline** — PASS. Change stays inside the existing NestJS `apps/core-api` + `libs/remediation` structure.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Spec → plan → tasks; acceptance scenarios and success criteria are already testable/measurable in `spec.md`.
- **Integration documentation gate** — N/A. No new externally-facing integration type or customer-facing setup step is introduced.

No violations. Complexity Tracking table intentionally omitted (nothing to justify).

## Project Structure

### Documentation (this feature)

```text
specs/087-record-executing-connection/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (internal interface contract)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
libs/remediation/src/
├── types.ts               # new ExecutionConnectionProvenance type: {connectionId, label?, accountId?}
├── events.ts               # executingEvent()/executedEvent() gain an optional `connection` parameter,
│                           # added to payload only when present
├── state-machine.ts        # reduceRemediation(): carries payload.connection onto
│                           # RemediationState.connection when present (no status-projection change)
└── test/remediation.spec.ts  # extended: event-builder + reducer unit coverage

apps/core-api/src/remediation/
├── remediation.service.ts    # execute(): for a resolved ('ok'), real (non-simulated) AWS execution,
│                              # looks up the resolved connection's label/nonSecrets.roleArn from the
│                              # SAME `ConfigStore.list(tenantId)` read (shared with story #292's
│                              # gating check where it has landed), derives accountId via
│                              # accountIdFromArn(), and threads it into executingEvent()/executedEvent()
└── *.spec.ts / integration spec  # coverage for the new provenance capture

libs/scribe/src/postmortem.ts        # RemediationLedgerEntry gains connection provenance fields;
                                      # rendered in the postmortem's remediation section
libs/mcp-gateway/src/brief.ts        # ManagerBriefView's containment/remediation rendering states
apps/core-api/src/mcp-gateway/incident-reader.ts  # threads provenance through to the brief
                                      # which connection/account ran an executed action, when known

apps/core-api/test/integration/
└── remediation.integration-spec.ts  # extended: role-mode account-id capture, keys-mode "unknown"
                                      # case, rename/delete-after-execution non-reconstruction case
```

**Structure Decision**: No new project or app. Backend-only change entirely inside the existing
`libs/remediation` (pure core) and `apps/core-api/src/remediation` (NestJS wiring), plus the same two
downstream renderers sibling story #292 (`specs/086-no-connection-outcome/`) already extends — this
plan's changes to those two files are additive alongside, not instead of, #292's own changes, and are
written to compose regardless of merge order (research.md R2).

## Complexity Tracking

*No entries — Constitution Check reported no violations.*
