# Implementation Plan: Page Acknowledgement

**Branch**: `055-page-acknowledgement` | **Date**: 2026-08-07 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/055-page-acknowledgement/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #209 adds a fourth `oncall.*` timeline event, `oncall.page.acknowledged`, plus two ways to produce it: a signed, single-use link embedded in the Slack page DM (reusing the `EdgeShareService`/feature-021 mint-a-JWT-ticket pattern, `apps/core-api/src/edge/edge-share.service.ts`) and an authenticated room action for a responder already present. Idempotency per paging round is achieved the same way feature 048 achieves at-most-once timeline events — a check against the incident's own timeline for an existing `oncall.page.acknowledged` at that `resolutionSeq` before appending, no separate consumed-token table. `libs/oncall/src/join-state.ts`'s `JoinStatus` gains an `'acknowledged'` value, folded from the timeline alongside the existing presence-derived states, with joining still taking precedence over a mere acknowledgement.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api` and `libs/oncall`.
**Primary Dependencies**: `jose` (already a dependency, used by `edge-share.service.ts` for JWT sign/verify — reused here, no new package), existing Prisma/event-append path, existing `libs/oncall` pure functions.
**Storage**: PostgreSQL event log only — no new table, no migration (the ack event is appended to the same tenant-scoped, RLS-protected timeline every other incident event uses).
**Testing**: Jest unit tests for the pure `join-state.ts` fold logic and the new event builder/guard; a Testcontainers integration spec for the two ack endpoints (Slack-link redemption + room action) proving idempotency and actor-verification, alongside `apps/core-api/test/integration/oncall.integration-spec.ts` (or a new sibling file) exercising the real Postgres timeline.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only for the event/endpoints; a minimal room UI affordance is in scope per FR-003 but is the smallest possible slice (one button wired to one existing-shaped endpoint), not a new UI subsystem.
**Performance Goals**: N/A beyond the existing event-append path's characteristics — no new performance-sensitive surface.
**Constraints**: MUST NOT introduce a new token/consumed-ticket table (reuse the timeline-identity-check pattern per research.md); MUST NOT change `ONCALL_EVENT_TYPES`'s existing three entries; MUST NOT weaken feature 028's existing paging idempotency semantics.
**Scale/Scope**: One new event type, one new Slack-facing endpoint (ack-link redemption), one new room-facing endpoint (ack action), one extension to `JoinStatus`/`joinStates()`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Reuses `jose` (already adopted) for the signed single-use link rather than adding a new JWT/token library; reuses the timeline-identity-check idempotency pattern rather than adding a dedup store. PASS.
- **II. Security & Multi-Tenant Isolation First**: The ack link/endpoint MUST verify the clicking party is the actual paged responder (FR-006) before appending anything — mirrors `EdgeShareService`'s ticket-audience + tenant/incident-scoped claims. Room-originated ack goes through the existing session-authenticated, tenant-isolated path. PASS.
- **III. Built for Scale & Statelessness**: No new stateful component; the idempotency check reads the tenant's own event log (already the multi-replica-safe pattern per feature 048's precedent). PASS.
- **IV. Event-Sourced Truth & Auditability**: The whole feature IS a new timeline event type with actor provenance; join-state is a pure projection. Directly reinforces this principle. PASS.
- **V. Human-in-the-Loop**: N/A — acknowledging a page is a responder registering their own attention, not a state-changing action against external systems; no approval gate applies (consistent with how feature 028's paging itself is gated at *send* time, not at ack time).
- **VI. Monorepo & Framework Discipline**: New endpoints are ordinary Nest controllers/guards inside `apps/core-api`; new pure logic lives in `libs/oncall`. No new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-010 and SC-001–SC-004 are directly testable; a Testcontainers suite is planned. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/055-page-acknowledgement/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── page-acknowledgement.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/oncall/src/
├── events.ts                # ADD: ONCALL_EVENT_TYPES.pageAcknowledged + acknowledgedEvent() builder
├── join-state.ts            # MODIFY: fold acknowledgement into joinStates(); JoinStatus gains 'acknowledged'
├── ack.ts                   # NEW: pure ack-decision logic (already-acknowledged check shape, actor verification helper)
└── types.ts                 # MODIFY: JoinStatus union, AckTicketClaims-adjacent types as needed

apps/core-api/src/oncall/               # (or wherever feature 028's oncall controller/module already lives — confirmed at task time)
├── page-ack.controller.ts   # NEW: GET/POST ack-link redemption (Slack path) + room-action ack endpoint
└── page-ack.service.ts      # NEW: mints the signed single-use ack link at page-send time; verifies + appends on redemption

apps/core-api/test/integration/
└── oncall-acknowledgement.integration-spec.ts   # NEW
```

**Structure Decision**: Single project (NestJS monorepo), additive to the existing `libs/oncall` + feature-028 `apps/core-api` oncall module. No new deployable app, no new database table.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
