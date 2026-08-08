# Implementation Plan: Writeback — Landfall room link + status into PD incident notes

**Branch**: `061-pd-writeback-notes` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/061-pd-writeback-notes/spec.md`

## Summary

Add a `PdNoteMirrorService`, structurally identical in posture to feature
028's `ChannelMirrorService`, that drafts two kinds of PagerDuty notes for a
room linked to a PagerDuty incident: a one-time room-link note (Story 1) and
allow-listed status-mirror notes on material timeline events (Story 2).
The load-bearing design decision (research.md R1) is to **reuse feature
028's exact two-gate egress posture** rather than invent a new one: a note
draft is recorded as a simulated outcome when the tenant's PD real-egress
toggle is off (the default), and routed through the existing feature-009
`CommsService` draft→approve→send gate when the tenant admin has turned
real PD-write egress on. This directly satisfies Epic #195's stated
constraint ("all writes ride the existing feature-009 draft→approve→send
gate") and keeps this feature's risk profile identical to the already-shipped
Slack channel mirror it is modeled on. Loop-safety (Story 3) extends story
#206's existing PagerDuty webhook authenticity/dedup checks with one more
recognized-and-ignored case: an inbound delivery caused by our own note.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: `@pagerduty/pdjs` (already a dependency of
`libs/integrations`, used unchanged by this feature's notes-API calls —
same client library story #214's `PagerDutyWriteAdapter` uses, different
API surface). No new npm dependency.
**Storage**: N/A — no new Prisma model, no migration. Reuses the existing
event-sourced timeline via one new, narrowly-scoped timeline event type,
`pagerduty.note.mirrored` (recording a note draft's outcome — simulated,
sent, approval-pending, or honest failure — mirroring the shape of
`oncall.channel.mirrored` from feature 028), plus reads of the existing
`pagerduty.incident.linked` event (story #206) for the link fact and the
existing `writeApiToken` provider-config field (story #214) for the write
credential.
**Testing**: Jest unit tests for the pure note-content builders (room-link
text, status-mirror text) and the allow-list filter, mirroring
`channel-mirror.ts`'s existing unit-test style with no infrastructure; a
Testcontainers integration spec covering: link → simulated note (default),
link → approval-gated note → approved → sent (real egress on), material
event → allow-list filter (allowed vs. filtered), redelivery → idempotent
(no second draft), write-credential-absent → honest not-configured, and the
loop-safety case (a synthetic inbound PD webhook delivery caused by our own
note is ignored by story #206's ingest path).
**Target Platform**: `apps/core-api` (NestJS) — new `PdNoteMirrorService`
inside the existing `TriggersModule`/`OnCallModule` boundary (final module
home decided in research.md R2); extends story #206's
`PagerDutyWebhookService` for the loop-safety recognition step. No
`apps/web` change — this feature has no new UI surface; approval-gated
drafts appear in the existing feature-009/007 proposal UI the channel
mirror and story #214's PD write actions already use.
**Project Type**: Web application (NestJS backend) within the existing
monorepo — extends existing apps, no new deployable service.
**Performance Goals**: N/A — an event-driven background sync path (fires on
timeline events already being appended), not a user-facing hot path.
**Constraints**: Fails closed when the write credential is absent under
real egress (spec FR-006); a note draft is idempotent per (PD incident id,
draft kind) pair (spec FR-002); a note-post failure never blocks or retries
the triggering Landfall-side action (spec FR-008, mirroring
`channel-mirror.service.ts`'s `catch`-and-continue posture at
`oncall.service.ts:132`). Write credential is never the read-only on-call
token (spec FR-005, Constitution Principle II).
**Scale/Scope**: One new service (`PdNoteMirrorService`), one new narrow
timeline event type (`pagerduty.note.mirrored`), one new allow-list
constant (this feature's own `MATERIAL_TYPES` analog, scoped to PD-relevant
status changes — not a reuse of feature 028's Slack-specific set, since the
two channels care about different event subsets), a small extension to
`PagerDutyWebhookService`'s existing authenticity/dedup path (story #206)
for loop-safety, and reuse of the existing `CommsService`/feature-009 draft
pipeline and story #214's `writeApiToken` field with zero changes to either.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. Reuses the already-adopted
  `@pagerduty/pdjs` client, the existing feature-009 approval pipeline, and
  feature 028's proven simulated/real egress split — the only new code is a
  thin note-content builder and an allow-list filter, the same shape
  Principle I expects of a mirror/adapter.
- **II. Security & Multi-Tenant Isolation**: PASS. Reuses story #214's
  separately-configured, tenant-scoped `writeApiToken` (feature 041's
  vault-backed resolution) — never the read-only on-call token (spec
  FR-005).
- **III. Scale & Statelessness**: PASS. `PdNoteMirrorService` is a stateless
  event-driven reactor (subscribes to the same `NatsEventBus` subject shape
  `ChannelMirrorService` already uses); all durable state is the existing
  event-sourced timeline.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Every note
  draft and outcome is an immutable timeline event
  (`pagerduty.note.mirrored`); the one new event type is narrowly scoped
  and mirrors an already-shipped precedent (`oncall.channel.mirrored`).
- **V. Human-in-the-Loop**: PASS — this is the feature's central safety
  property. No note reaches PagerDuty without either (a) the tenant running
  in simulated mode (nothing sent), or (b) an explicit human approval via
  the existing feature-009 gate. Automation never writes to the tenant's
  PagerDuty account unattended.
- **VI. Monorepo & NestJS Discipline**: PASS. All changes live inside the
  existing monorepo (`apps/core-api`'s existing modules, `libs/oncall`
  and/or `libs/triggers` per research.md R2); no new deployable service, no
  new NestJS module boundary beyond what's already there.
- **VII. Spec-Driven, Test-Backed**: PASS. specify → clarify (skipped, no
  unresolved ambiguity) → plan (this document) → tasks → analyze →
  implement. New service gets unit tests for its pure logic and integration
  coverage for the full link→draft→approve→send flow plus the loop-safety
  and fail-closed paths.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/061-pd-writeback-notes/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
└── tasks.md              # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root)

```text
apps/core-api/src/triggers/
├── pagerduty.service.ts              # EXISTING (story #206) — extended
│                                        with a loop-safety recognition
│                                        check for our own note deliveries
└── pd-note-mirror.service.ts         # NEW — drafts room-link + status-
                                         mirror notes; subscribes to the
                                         incident-event subject; routes
                                         through CommsService when real
                                         egress is on, records simulated
                                         otherwise

libs/oncall/src/
├── pd-note-mirror.ts                 # NEW — pure note-content builders
│                                        (room-link text, status-mirror
│                                        text) + the allow-list filter,
│                                        mirroring channel-mirror.ts's
│                                        pure-fold style
└── events.ts                         # EXISTING — extended with the new
                                         `pagerduty.note.mirrored` event
                                         type + builder, alongside the
                                         existing `channelMirrored`

apps/core-api/test/integration/
└── pd-note-mirror.integration-spec.ts  # NEW — Testcontainers coverage
```

**Structure Decision**: Extends the existing `apps/core-api/src/triggers/`
module (home of story #206's `PagerDutyWebhookService`, which this feature
must extend directly for loop-safety) with a new co-located service, plus a
pure-logic addition to the existing `libs/oncall` library (home of feature
028's `channel-mirror.ts`, the pattern this feature mirrors). No new
top-level app or library — the smallest structural footprint consistent
with Principle VI.

## Complexity Tracking

*No violations — table not required.*
