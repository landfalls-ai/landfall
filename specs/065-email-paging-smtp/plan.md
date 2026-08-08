# Implementation Plan: Email Paging via Existing SMTP Mailer

**Branch**: `065-email-paging-smtp` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/065-email-paging-smtp/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #223 promotes email from "invite/reset only" to a real paging channel: a new
`EmailCommsAdapter` (implementing the existing `libs/comms` `CommsAdapter` port, the same way
`SlackCommsAdapter` does) reuses the existing SMTP transport (`MailerService`) behind a thin new
`MailSendPort`, and a new `libs/email-templates` template (`oncall-page.ts`, following
`incident-invite.ts`'s header-injection-safe, human-readable-id-only conventions) renders the
page. `libs/oncall/src/paging.ts`'s `buildPagingNotification` gains one new channel-selection
branch — a responder who is not Slack-reachable but has a known email is targeted at
`email:<address>` instead of today's `slack:unmatched:<id>` dead-end — which is what makes email
the tenant-wide paging floor (spec User Story 3) without touching behavior for tenants that
already have working Slack. A new, narrow admin-toggle flag (`emailPagingRealEgressEnabled`,
additive to the existing `EGRESS_FLAG_ID` marker row) keeps real email send default-OFF and
per-tenant admin-gated, deliberately not waiting on the broader per-capability egress-consent
generalization tracked separately in stories #301/#302 (research.md R6). The acknowledgement
link (story #209) is wired as one optional template input that renders only when present, so the
two stories ship independently in either order (research.md R8).

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`, `libs/comms`,
`libs/oncall`, `libs/email-templates`.
**Primary Dependencies**: `nodemailer` (already a dependency via `MailerService`) — no new
package. No new email-provider SDK.
**Storage**: PostgreSQL — no new table, no migration. The one new durable bit
(`emailPagingRealEgressEnabled`) is an additive JSON key on the existing `integration_configs`
`EGRESS_FLAG_ID` row (feature 041's flexible `nonSecrets` column).
**Testing**: Jest unit tests for `buildPagingNotification`'s new channel-selection branch, the
new template's header-injection-safety and ack-link presence/absence rendering, and
`EmailCommsAdapter` against a fake `MailSendPort`; a Testcontainers integration spec
(`oncall-paging-email.integration-spec.ts`) proving the full draft→approve→send path against a
real Postgres with real vs. simulated egress.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no web/UI change (paging is
drafted/approved through the existing comms surface, which already has no dedicated per-channel
UI beyond channel selection).
**Performance Goals**: N/A beyond the existing comms send path's characteristics — one adapter
added to an already-small, in-order-tried list.
**Constraints**: MUST NOT change behavior for a Slack-reachable responder (spec User Story 3
Scenario 2); MUST NOT change `MailerService.send()`'s existing swallow-and-log behavior used by
invite/reset/incident-invite mail (research.md R4); MUST NOT let any incident-derived free text
reach an email header unsanitized (FR-006); MUST default real email egress to OFF.
**Scale/Scope**: One new `CommsAdapter` implementation, one new narrow send port, one new email
template, one new channel-selection branch in an existing pure function, one additive egress-flag
field + two new service methods, zero new tables.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Reuses the already-adopted `nodemailer` transport and the
  already-built `libs/email-templates` layout system; no new email provider/library evaluated or
  needed. PASS.
- **II. Security & Multi-Tenant Isolation First**: Real email send stays per-tenant admin-gated
  (default OFF), mirroring the existing Slack real-egress pattern; every incident-derived string
  is sanitized before reaching a header, closing an injection surface rather than opening one;
  `MailSendPort`/`EmailCommsAdapter` only ever sends to the address already resolved for the
  *current tenant's* responder — no cross-tenant credential or address reuse is possible since
  there is no per-tenant credential at all (the transport is shared platform infrastructure, the
  same as it already is for invite/reset mail). PASS.
- **III. Built for Scale & Statelessness**: `EmailCommsAdapter` is stateless (injected ports
  only); the egress flag read is the same defensive, replica-safe read pattern
  `getEgressStatus()` already uses. PASS.
- **IV. Event-Sourced Truth & Auditability**: No new event type — the page email is a rendering
  of the existing `comms.message.*` event family (feature 009/028), unchanged. PASS.
- **V. Human-in-the-Loop**: Fully inherits feature 009's draft → human-approval → send-at-most-
  once gate; this story adds a new *adapter*, not a new *write path* — an email page still
  cannot be sent without an explicit approval. PASS.
- **VI. Monorepo & Framework Discipline**: New adapter/port live in `libs/comms`
  (framework-free, matching `slack-comms-adapter.ts`); new template lives in
  `libs/email-templates`; the one new NestJS-level piece (`MailSendPort`'s concrete
  implementation + the two new `IntegrationsService` methods) is ordinary service code in the
  existing `apps/core-api` modules. No new service, no new app. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-012 and SC-001–SC-005 are each directly
  testable; a Testcontainers suite is planned covering real-vs-simulated egress and the
  fallback-channel-selection behavior end to end. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/065-email-paging-smtp/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── email-paging.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/comms/src/
├── adapter.ts                    # UNCHANGED — existing CommsAdapter port reused as-is
├── email-comms-adapter.ts        # NEW: EmailCommsAdapter (mirrors slack-comms-adapter.ts)
├── mail-send-port.ts             # NEW: MailSendPort interface (framework-free port definition)
└── index.ts                      # MODIFY: export EmailCommsAdapter, MailSendPort

libs/oncall/src/
├── paging.ts                     # MODIFY: buildPagingNotification gains the email-fallback channel-selection branch
└── types.ts                      # UNCHANGED — OnCallResponder.email already exists

libs/email-templates/src/templates/
└── oncall-page.ts                # NEW: page email template (mirrors incident-invite.ts conventions)

apps/core-api/src/
├── comms/comms.service.ts        # MODIFY: adaptersFor() conditionally prepends EmailCommsAdapter when tenant's email flag is on
├── integrations/integrations.service.ts   # MODIFY: EgressStatus gains emailPagingRealEgressEnabled; isEmailRealEgress()/setEmailRealEgress() added
├── integrations/integrations.controller.ts  # MODIFY (or sibling route file): admin-gated toggle endpoint, mirroring existing setRealEgress route (exact route confirmed at task time)
├── oncall/oncall.service.ts      # MODIFY (if the email template is selected here rather than in comms.service.ts): choose oncall-page.ts rendering for an email: channel, existing plain-text body otherwise
└── onboarding/mailer.service.ts  # MODIFY (additive method) or NEW sibling class implementing MailSendPort over the existing transporter — existing send() behavior for invite/reset/incident-invite untouched

apps/core-api/test/integration/
└── oncall-paging-email.integration-spec.ts   # NEW
```

**Structure Decision**: Single project (NestJS monorepo), additive to the existing `libs/comms` +
`libs/oncall` + `libs/email-templates` + feature-028 `apps/core-api` comms/oncall/integrations
modules. No new deployable app, no new database table, no new npm dependency.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
