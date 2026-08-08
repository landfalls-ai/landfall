# Implementation Plan: Opsgenie ack/close parity (sunset-aware)

**Branch**: `062-og-ack-close-parity` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/062-og-ack-close-parity/spec.md`

## Summary

Add two new Opsgenie write actions (acknowledge/close alert) as
room-proposable, approval-gated actions, plus a one-time room-link note on
newly linked Opsgenie alerts. Mirrors story #214's PagerDuty write-action
design exactly: a new `OpsgenieWriteAdapter implements WriteAdapter`
registered in the existing `libs/remediation` `RemediationService`
alongside `AwsRemediationAdapter` and (once merged) `PagerDutyWriteAdapter`,
supporting two new `actionType` values (`opsgenie.alert.acknowledge`,
`opsgenie.alert.close`). A new, separately-configured `writeApiKey` field on
the Opsgenie provider config (mirroring #214's `writeApiToken`) is the only
credential this adapter reads. The room-link note reuses story #215's
two-gate (simulated/approval-gated) posture at a smaller scope — one note,
not an ongoing mirror. Every Opsgenie-write file lives under a dedicated
path so User Story 3's deletability requirement holds by construction, not
by later review.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: Opsgenie's REST API for alert actions (ack/close),
reached the same way `libs/integrations/src/opsgenie-adapter.ts` already
reaches Opsgenie for reads — no new npm dependency.
**Storage**: N/A — no new Prisma model, no migration. Reuses the existing
`opsgenie_alert_links` table (migration `0029`, story #207) for alert-id
resolution, the existing `remediation.*` timeline event types for
proposal/approval/send provenance (zero new event types there), and adds
exactly one new, narrow event type for the room-link note,
`opsgenie.note.linked`, mirroring `061-pd-writeback-notes`'s
`pagerduty.note.mirrored` at a reduced scope (no `status-mirror` kind —
only `room-link`, since User Story 2 is a single note, not an ongoing
mirror).
**Testing**: Jest unit tests for `OpsgenieWriteAdapter` against an injected
fake OG client (mirrors #214's `PagerDutyWriteAdapter` unit-test style)
covering acknowledge/close success and honest-failure paths, plus the
room-link note builder; a Testcontainers integration spec covering
propose→approve→send end-to-end including the no-linked-alert refusal
(FR-003), the write-credential-not-configured fail-closed path (FR-006),
the at-most-once guarantee (reusing `libs/remediation`'s already-proven
guard, no new concurrency logic to test), and the room-link note's
simulated/approval-gated/idempotent behavior.
**Target Platform**: `apps/core-api` (NestJS) — extends the existing
`RemediationModule` (new adapter registration) and `TriggersModule` (new
room-link note service, subscribing the same way `061-pd-writeback-notes`'s
`PdNoteMirrorService` does); `apps/web` gains two new action types
(`opsgenie.alert.acknowledge`/`.close`) in the existing remediation-proposal
picker UI (feature 007/027/#214 pattern) — no new UI surface.
**Project Type**: Web application (NestJS backend + React frontend) within
the existing monorepo — extends existing apps, no new deployable service.
**Performance Goals**: N/A — human-paced propose/approve action path plus
an event-driven note-post, neither a hot path.
**Constraints**: Fails closed when the write credential is absent (spec
FR-006); the room-link note is idempotent per linked alert (spec FR-008);
every Opsgenie-write file is reachable only through the generic
remediation/action surface — no Opsgenie-specific branch in any file this
story does not itself add (spec FR-009, the deletability requirement).
Write credential is never a read-only Opsgenie credential, if one comes to
exist (spec FR-005, Constitution Principle II).
**Scale/Scope**: One new adapter (`OpsgenieWriteAdapter`), one new
credential field (`writeApiKey`) on the existing Opsgenie provider config,
one small propose-time validation (linked-alert lookup via
`opsgenie_alert_links`) in `RemediationService`, one new note service
(`OpsgenieNoteService`, structurally near-identical to but separate from
`061-pd-writeback-notes`'s `PdNoteMirrorService` — kept as two adapters
rather than one shared abstraction specifically because User Story 3
requires each provider's write code to be independently deletable), and one
new narrow timeline event type. `apps/web`'s existing remediation-proposal
UI gains two action-type entries.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. Reuses the already-built
  `libs/remediation` propose/approve/execute machinery and the existing
  Opsgenie HTTP-client pattern from `opsgenie-adapter.ts`; the only new
  code is a thin adapter translating two action types into OG API calls.
- **II. Security & Multi-Tenant Isolation**: PASS. New, separately
  configured, tenant-scoped `writeApiKey` (feature 041's vault-backed
  resolution) — never inherited from any existing Opsgenie credential
  (spec FR-005).
- **III. Scale & Statelessness**: PASS. Both the adapter and the note
  service are stateless request/response translators; all durable state is
  the existing event-sourced timeline plus the existing
  `opsgenie_alert_links` lookup table.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Proposal/
  approval/send provenance rides the existing `remediation.*` event shape
  unchanged; the one new event type (`opsgenie.note.linked`) is narrowly
  scoped and mirrors an already-designed precedent
  (`061-pd-writeback-notes`'s `pagerduty.note.mirrored`).
- **V. Human-in-the-Loop**: PASS — the feature's central safety property.
  No ack/close action and no room-link note reaches Opsgenie without either
  simulated-mode (nothing sent) or an explicit human approval via the
  existing `libs/remediation` gate.
- **VI. Monorepo & NestJS Discipline**: PASS. All changes live inside the
  existing monorepo (`apps/core-api`'s existing `RemediationModule`/
  `TriggersModule`); no new deployable service.
- **VII. Spec-Driven, Test-Backed**: PASS. specify → clarify (skipped, no
  unresolved ambiguity) → plan (this document) → tasks → analyze →
  implement.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/062-og-ack-close-parity/
├── plan.md               # This file
├── research.md            # Phase 0 output
├── data-model.md          # Phase 1 output
├── quickstart.md          # Phase 1 output
└── tasks.md               # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
apps/core-api/src/remediation/
└── opsgenie-write.adapter.ts       # NEW — WriteAdapter for
                                       opsgenie.alert.acknowledge/.close,
                                       registered in RemediationService.
                                       Reachable only via the existing
                                       generic /remediation routes —
                                       deletable as one file + its
                                       registration line (US3/FR-009).

apps/core-api/src/triggers/
└── opsgenie-note.service.ts        # NEW — room-link note on
                                       opsgenie_alert_links insert;
                                       simulated/approval-gated per
                                       IntegrationsService.isRealEgress,
                                       same posture as PdNoteMirrorService
                                       but deliberately a separate file
                                       (US3 deletability).

libs/integrations/src/
├── opsgenie-adapter.ts             # EXISTING — gains the new
                                       `writeApiKey` config field
                                       definition only; existing methods
                                       untouched.
└── opsgenie-note.ts                # NEW — pure room-link note builder +
                                       opsgenie.note.linked event
                                       type/builder + idempotency check,
                                       mirroring pd-note-mirror.ts's shape
                                       at reduced scope.
```

**Structure Decision**: Deliberately does NOT share a base class or module
with story #214's `PagerDutyWriteAdapter` or `061-pd-writeback-notes`'s
`PdNoteMirrorService`, even though the shapes are near-identical — User
Story 3's explicit requirement ("no Opsgenie-specific logic leaks into a
shared file that also serves PagerDuty") rules out a shared abstraction
that would need to be picked apart at EOL. Structural duplication here is
the intended cost of independent deletability, not an oversight.

## Complexity Tracking

*No violations — table not required.*
