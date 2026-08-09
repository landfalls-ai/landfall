# Implementation Plan: Public Status Page + Subscribers

**Branch**: `072-public-status-page` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/072-public-status-page/spec.md` (Story #241, Epic #204)

## Summary

A public, unauthenticated, per-org status page fed exclusively by approved
stakeholder comms messages explicitly marked for public visibility, plus an
email-subscriber list with confirm/unsubscribe and at-most-once notification.
Rides feature 009's existing draft→approve→send comms pipeline cheaply:
"approved" (not "sent") is the visibility gate, since this platform's
`send()` specifically means "pushed through an external adapter" and the
status page is Landfall's own read surface, not an external system. New
work: one migration (`Organization.publicStatusPageEnabled` +
`StatusPageSubscriber` table), a reserved comms channel value marking
public-visibility intent, a public read module (status feed + subscribe/
confirm/unsubscribe), an admin toggle controller mirroring the existing
`guestJoinEnabled` pattern, and two new email templates reusing the existing
`MailerService`/`@landfall/email-templates` infrastructure.

## Technical Context

**Language/Version**: TypeScript (NestJS 10, existing `apps/core-api`)
**Primary Dependencies**: `@nestjs/throttler` (already adopted, used elsewhere for public
unauthenticated endpoints e.g. `opsgenie-webhook.controller.ts`), `nodemailer` (already adopted,
via `MailerService`) — no new dependency
**Storage**: PostgreSQL via Prisma — one migration adding `Organization.publicStatusPageEnabled`
(boolean, default false) and a new tenant-scoped `StatusPageSubscriber` table (`FORCE ROW LEVEL
SECURITY`, mirroring `VoiceRecording`/`IntegrationConfig`)
**Testing**: Jest unit tests + Jest/Testcontainers integration tests (existing two-tier suite)
**Target Platform**: Linux server (existing `core-api` deployment)
**Project Type**: Web service (NestJS monorepo) + a small public page in `apps/web` (or a
dedicated lightweight public route — see Research Decision 4)
**Performance Goals**: Public status read MUST be cacheable (FR-006) — a short (e.g. 30-60s)
`Cache-Control` directive, no per-request expensive computation
**Constraints**: Public surfaces (status read, subscribe, confirm, unsubscribe) MUST be
rate-limited per client (FR-006) and MUST NOT read any Prisma model beyond what FR-002 permits —
verified structurally, mirroring feature 056's "no Prisma client reachable from the public
module" discipline
**Scale/Scope**: One new Prisma model, one migration, ~4 new public endpoints, one admin toggle
endpoint, one comms-service integration point (the public-visibility marker + notify-on-approve
hook), two new email templates

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure component. Mail delivery reuses the
  already-adopted `nodemailer`-backed `MailerService`; no new mail provider evaluated or needed.
  PASS.
- **II. Security & Multi-Tenant Isolation First**: The public surface is unauthenticated **by
  design** (that is the feature), but every write path (admin toggle, comms draft marking) reuses
  the existing `PoliciesGuard`/`RequirePermission` authorization Landfall already enforces
  elsewhere; the public READ path is explicitly scoped (FR-002) to never reach incident-scoped
  Prisma models, and the new `StatusPageSubscriber` table is tenant-scoped with `FORCE ROW LEVEL
  SECURITY` like every other tenant table. The org-existence-oracle discipline (FR-003/SC-004)
  is the same one feature 045 established. PASS.
- **III. Built for Scale & Statelessness**: No new stateful component; the public read is a
  stateless query over existing event-sourced comms data plus the new subscriber table. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: **Zero new incident timeline event
  types** — public visibility rides the existing `comms.message.drafted`/`approved` events via an
  additive channel-value marker, not a new event. The admin toggle is audited by the existing
  global `AuditInterceptor`, same as `guestJoinEnabled`. PASS.
- **V. Human-in-the-Loop for State-Changing Actions**: Public visibility requires a **human**
  approval (`CommsService.approve()` already requires a session — an agent cannot approve), which
  is the load-bearing gate this whole feature depends on (research grounding, spec.md
  Assumptions). PASS.
- **VI. Monorepo & Framework Discipline**: New module lives in `apps/core-api` as a new
  `PublicStatusModule`; admin toggle reuses `OrganizationsService`-adjacent patterns
  (`GuestJoinController`'s shape). No new app/service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: Every FR has a corresponding integration test
  planned in tasks.md; SC-002 and SC-004 are structural/behavioral tests, not manual review. PASS.

No violations. Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/072-public-status-page/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   ├── public-status-read-api.md      # GET status feed contract
│   └── subscriber-lifecycle-api.md    # subscribe/confirm/unsubscribe contract
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── comms/
│   ├── comms.service.ts                  # MODIFIED: recognize a reserved public-visibility
│   │                                      # channel marker at draft time; notify subscribers
│   │                                      # on approve() when that marker is set and the org
│   │                                      # has opted in
│   └── comms.controller.ts               # UNCHANGED (draft body already accepts a free-text
│                                          # channel; no new field needed — see research.md)
├── organizations/
│   ├── organizations.service.ts          # MODIFIED: add get/setPublicStatusPage, mirroring
│   │                                      # getGuestJoin/setGuestJoin exactly
│   └── public-status-page-admin.controller.ts   # NEW: admin GET/PUT toggle, mirrors
│                                                 # guest-join.controller.ts's shape
├── public-status/                        # NEW module
│   ├── public-status.module.ts
│   ├── public-status-read.controller.ts  # NEW: GET /public/o/:slug/status (no guard)
│   ├── public-status.service.ts          # NEW: reads comms events across an org's incidents,
│   │                                      # filters to public-marker + approved, never touches
│   │                                      # any other incident field
│   ├── subscriber.controller.ts          # NEW: POST subscribe / GET confirm / GET unsubscribe
│   └── subscriber.service.ts             # NEW: pending/confirmed lifecycle, notification
│                                          # dispatch via MailerService
└── (no change to any other module)

libs/persistence/prisma/
├── schema.prisma                         # MODIFIED: Organization.publicStatusPageEnabled,
│                                          # new StatusPageSubscriber model
└── migrations/0031_public_status_page/   # NEW migration

libs/email-templates/src/templates/
├── status-page-confirm.ts                # NEW: confirmation-link email
└── status-page-update.ts                 # NEW: notification email

apps/web/src/  (or a dedicated minimal static-served route — Phase 0 Decision 4)
└── pages/PublicStatusPage.tsx            # NEW: unauthenticated page rendering the feed
```

**Structure Decision**: Existing NestJS monorepo. New backend work is additive: one new
`PublicStatusModule` in `apps/core-api`, a small, targeted modification to the existing
`CommsService` (draft-time marker + approve-time notification hook), and an admin toggle
controller mirroring `GuestJoinController`. One new Prisma model + migration. The public-facing
page itself lives wherever the existing unauthenticated pages of `apps/web` already live (research
Decision 4 confirms during Phase 0 rather than assumed here).

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

*No violations — table intentionally empty.*
