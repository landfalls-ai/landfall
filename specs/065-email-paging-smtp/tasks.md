---

description: "Task list for feature 065: Email Paging via Existing SMTP Mailer"
---

# Tasks: Email Paging via Existing SMTP Mailer

**Input**: Design documents from `/specs/065-email-paging-smtp/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/email-paging.md, quickstart.md

**Tests**: Included — header-injection safety, real-vs-simulated egress gating, and
fallback-channel-selection correctness are named acceptance criteria (FR-006, FR-009, SC-002),
not optional polish.

**Organization**: Tasks are grouped by user story (P1, P2, P2 from spec.md).

## No blocking dependency

Verified 2026-08-08: `libs/comms/src/` (adapter.ts, slack-comms-adapter.ts,
simulation-adapter.ts, index.ts), `libs/oncall/src/paging.ts`, `libs/email-templates/src/`
(layout.ts, components.ts, templates/incident-invite.ts), and
`apps/core-api/src/{comms,integrations,onboarding}/` all already exist and are unmodified by any
other in-flight story on `dev`. Sibling stories #219 (Teams) and #220 (Telegram) touch
`libs/oncall/src/paging.ts`'s channel-selection logic on their own branches — a merge-order
conflict there is expected and is the consolidate pipeline's job to resolve (research.md R5), not
a blocker for planning or implementing this story now. Story #209 (ack link) is a purely additive
optional input this story's template already accommodates (research.md R8) — not a dependency in
either direction.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single project (NestJS monorepo) — `libs/comms/src/`, `libs/oncall/src/`,
`libs/email-templates/src/templates/`, `apps/core-api/src/{comms,integrations,onboarding}/`,
`apps/core-api/test/integration/`.

---

## Phase 1: Setup

- [ ] T001 Read `libs/comms/src/slack-comms-adapter.ts` and
      `apps/core-api/src/onboarding/mailer.service.ts` in full as the concrete pattern
      references for T004/T005/T009 (a dependency-inverted `CommsAdapter` behind an injected
      send port, and the existing nodemailer transporter to wrap) — no code change, this is a
      grounding task before writing the new adapter/port.
- [ ] T002 [P] Read `libs/email-templates/src/templates/incident-invite.ts` and
      `libs/email-templates/src/components.ts` in full as the concrete pattern reference for
      T010 (human-readable-id-only presentation, the bounded single-line sanitization helper,
      layout/component usage) — no code change.

**Checkpoint**: Ready to implement.

---

## Phase 2: Foundational

**Purpose**: The port + channel-string convention every user story's adapter/template code
depends on.

- [ ] T003 In `libs/comms/src/mail-send-port.ts` (new file): define the `MailSendPort`
      interface — `sendMail(msg: {to: string; subject: string; text: string; html: string}):
      Promise<{ok: boolean; error?: string}>` (contracts/email-paging.md). Framework-free, no
      nodemailer import.
- [ ] T004 In `libs/comms/src/email-comms-adapter.ts` (new file): implement
      `EmailCommsAdapter implements CommsAdapter` — `readonly id = 'email'`; `supports(channel)`
      returns true only for `channel.startsWith('email:')` with a non-empty address
      (research.md R3); `send()` calls the injected `MailSendPort.sendMail()` (subject/text/html
      supplied by the caller via `OutboundEnvelope.body` for now — T014 wires the real
      template-rendered body in) and maps a `{ok:false}`/thrown error to
      `{ok:false, simulated:false, error}` (contracts/email-paging.md's failure mapping). No
      resolveConfig-style credential lookup — email has no per-tenant credential (research.md R6).
- [ ] T005 [P] In `libs/comms/src/index.ts`: export `EmailCommsAdapter` and `MailSendPort`
      alongside the existing `SlackCommsAdapter`/`SlackSendPort` exports.
- [ ] T006 [P] Unit tests for T003/T004 in `libs/comms/src/email-comms-adapter.spec.ts` (new
      file, mirroring the existing `slack-comms-adapter.spec.ts` if present): `supports()`
      correctly accepts `email:a@b.com` and rejects Slack-shaped/empty-address channels; `send()`
      against a fake `MailSendPort` returns `{ok:true, simulated:false}` on success and
      `{ok:false, simulated:false, error}` on failure, never throwing.

**Checkpoint**: Foundational adapter/port complete and unit-tested; the channel-selection (US1),
egress-gating (US1), and template (US2) work can now build on top of it.

---

## Phase 3: User Story 1 - An approved page reaches a responder by email (Priority: P1) 🎯 MVP

**Goal**: An approved page addressed to a responder's email is delivered (or, by default,
simulated) through the existing comms pipeline, targeting email automatically when Slack isn't
reachable (spec.md US1, FR-001–FR-006, FR-008–FR-011).

**Independent Test**: Draft and approve a page for a responder with no Slack reachability but a
known email, on a tenant with the email real-egress flag first OFF then ON; assert simulated vs.
real `sendMail()` invocation respectively, with a sanitized subject/body and a working join link.

- [ ] T007 [US1] In `libs/oncall/src/paging.ts`: extend `buildPagingNotification` — when
      `responder.slackReachable !== 'reachable'` AND `responder.email` is a non-empty string,
      set `channel = \`email:${responder.email}\`` instead of `slack:unmatched:${responder.responderId}`
      (contracts/email-paging.md). Slack-reachable responders and responders with neither Slack
      nor email are byte-identical to today's behavior.
- [ ] T008 [P] [US1] Unit tests for T007 in `libs/oncall/src/paging.spec.ts`: Slack-reachable →
      unchanged Slack channel target; Slack-unreachable + email present → `email:<addr>`;
      Slack-unreachable + no email → unchanged `slack:unmatched:<id>` sentinel (research.md R5,
      spec Edge Cases + User Story 3 Scenario 2).
- [ ] T009 [US1] In `apps/core-api/src/onboarding/mailer.service.ts` (additive method) or a new
      sibling class in the same directory implementing `MailSendPort`: wrap the existing
      nodemailer `transporter.sendMail()` call, returning `{ok:true}` on success and
      `{ok:false, error: message}` on failure/thrown exception — distinct from
      `MailerService.send()`'s existing swallow-and-log behavior, which MUST remain unchanged
      for its current invite/reset/incident-invite callers (research.md R4).
- [ ] T010 [US1] In `apps/core-api/src/integrations/integrations.service.ts`: extend
      `EgressStatus` with `emailPagingRealEgressEnabled: boolean`; add
      `isEmailRealEgress(slug): Promise<boolean>` (reads the same `EGRESS_FLAG_ID` marker row's
      `nonSecrets['emailPagingRealEgressEnabled']`, defaulting to `false`) and
      `setEmailRealEgress(slug, enabled): Promise<EgressStatus>` (admin-only, audited, mirroring
      `setRealEgress`) (data-model.md, contracts/email-paging.md).
- [ ] T011 [US1] Expose `setEmailRealEgress` on whatever existing admin-gated route already
      exposes `setRealEgress` in `apps/core-api/src/integrations/integrations.controller.ts` (or
      sibling route file) — confirm the exact existing route path/guard first, then add the
      parallel email-scoped endpoint.
- [ ] T012 [US1] In `apps/core-api/src/comms/comms.service.ts`: extend `adaptersFor(slug)` to
      also conditionally prepend `new EmailCommsAdapter(mailSendPort)` when
      `this.integrations.isEmailRealEgress(slug)` is true (mirrors the existing
      `isRealEgress`/`SlackCommsAdapter` prepend, independent flag, independent adapter —
      both can be prepended simultaneously when both are enabled).
- [ ] T013 [P] [US1] Unit/integration-style tests for T010–T012: `EgressStatus` round-trips the
      new field; `adaptersFor()` returns `[EmailCommsAdapter, SlackCommsAdapter?, ...base]`
      shape correctly under all four flag combinations (email on/off × slack on/off).
- [ ] T014 [US1] Create `apps/core-api/test/integration/oncall-paging-email.integration-spec.ts`:
      against real Postgres + a test SMTP sink, cover quickstart.md §2 scenarios 1–5: flag OFF →
      simulated; flag ON → one real `sendMail()` call with a working join link; Slack-unreachable
      + email-present responder auto-targeted at email; Slack-reachable responder unaffected;
      no-Slack-no-email responder still drafted (simulated), not dropped.

**Checkpoint**: User Story 1 fully functional and independently testable — an approved page
reaches an email-only responder, gated correctly by the new per-tenant flag.

---

## Phase 4: User Story 2 - The page email includes a one-click acknowledgement link (Priority: P2)

**Goal**: The page email is built from a real `libs/email-templates` template, safe against
header injection, with a join link always and an acknowledgement link only when available (spec.md
US2, FR-003, FR-005–FR-007).

**Independent Test**: Render the template with and without `ackUrl` supplied and assert the
acknowledgement section's presence/absence; feed adversarial incident text (newlines, encoded
header-injection sequences) and assert the rendered subject/html/text contain no raw control
characters.

- [ ] T015 [US2] Create `libs/email-templates/src/templates/oncall-page.ts`: implement
      `oncallPageEmail(input: OnCallPageEmailInput): RenderedEmail` per
      contracts/email-paging.md — human-readable `displayId` only (never a UUID), every one of
      `title`/`severity`/`entity`/`impact` passed through the existing bounded single-line
      sanitizer before reaching subject/preheader/body, a primary "Open the war room" button
      (`joinUrl`), and a secondary "Acknowledge" action rendered **only when `ackUrl` is
      present** — reuse `layout.ts`/`components.ts` exactly as `incident-invite.ts` does.
- [ ] T016 [P] [US2] Unit tests for T015 in `libs/email-templates/test/templates.spec.ts` (or a
      new sibling file): ack section present iff `ackUrl` supplied; adversarial title/severity/
      entity/impact strings (newlines, `\r\n`, encoded header-injection sequences) never appear
      unsanitized in `subject`/`html`/`text` (mirrors the existing `incident-invite.ts` test
      pattern) (FR-006, contracts/email-paging.md).
- [ ] T017 [US2] Wire T015's template into the send path: in
      `apps/core-api/src/comms/comms.service.ts` (or `apps/core-api/src/oncall/oncall.service.ts`
      if the rendering choice belongs there instead — confirm the better seam at implementation
      time) select `oncallPageEmail(...)` to build the subject/text/html handed to
      `MailSendPort.sendMail()` when the target channel has the `email:` prefix, passing
      `joinUrl` from the existing `PagingInput.dashboardUrl`/`OutboundDraftInput.dashboardUrl`
      and `ackUrl` only when story #209's ack-link-minting mechanism is present and invokable at
      call time (research.md R8) — otherwise omit `ackUrl` entirely, never a placeholder.
- [ ] T018 [P] [US2] Extend `oncall-paging-email.integration-spec.ts` (T014) with scenario 6:
      inject a failing `MailSendPort` and assert a `comms.message.failed` event is appended, not
      a swallowed error and not an unhandled exception (FR-011, quickstart.md §2.6).

**Checkpoint**: User Story 2 fully functional and independently testable — the page email is a
real, safe, on-brand template with a correctly optional acknowledgement link.

---

## Phase 5: User Story 3 - Email is documented and behaves as the paging floor (Priority: P2)

**Goal**: A tenant with no chat channel configured pages every email-reachable responder without
special-case configuration, and this guarantee is documented (spec.md US3, FR-012).

**Independent Test**: With a tenant that has zero chat-channel configuration for any responder,
page a responder and verify email delivery with no operator intervention; verify the fallback
statement appears in documentation.

- [ ] T019 [P] [US3] Extend `oncall-paging-email.integration-spec.ts` (T014) with scenario 7:
      feature 028's existing Slack paging integration tests (`libs/oncall`, any existing
      `apps/core-api` oncall integration spec) still pass unmodified after T007/T012's changes
      (spec User Story 3 Scenario 2, quickstart.md §2.7).
- [ ] T020 [US3] Document the fallback ordering — email is the paging floor available to every
      tenant regardless of chat-integration configuration, and this story does not change
      channel-preference ordering for tenants that already have Slack configured — in the most
      appropriate existing doc (`libs/oncall/README.md` if one exists, else a short note in
      `EDGE_AGENT_INTEGRATION.md` or the oncall module's own header comment — confirm the best
      existing location at implementation time rather than creating a new standalone doc file)
      (FR-012, spec User Story 3 Scenario 3).

**Checkpoint**: User Story 3 fully functional and independently testable — the paging-floor
guarantee holds and is documented.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T021 [P] Run `pnpm nx run comms:test`, `pnpm nx run oncall:test`, and
      `pnpm nx run email-templates:test` and confirm all pass, including every existing test in
      those libs (no regression to Slack paging or invite/reset email).
- [ ] T022 [P] Run `pnpm nx run core-api:test:integration -- oncall-paging-email` and
      `pnpm nx run core-api:test:integration -- oncall` (or whatever the existing feature-028
      oncall integration spec's nx target is) and confirm both pass.
- [ ] T023 Manually verify the rendered template via
      `pnpm nx run email-templates:preview -- oncall-page` (quickstart.md §3): confirm
      human-readable id only, working join button, correct ack-link presence/absence.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)** → **Phase 2 (Foundational)**: no code dependency, but T001/T002 should be
  read before T003–T006 are written.
- **Phase 2 (Foundational)** blocks all of Phase 3–5 (the adapter/port must exist before the
  channel-selection, egress-gating, and template work can be wired to something real).
- **Phase 3 (US1)** is the MVP — independently completable and testable without Phase 4 or 5.
- **Phase 4 (US2)** depends on Phase 3's send path existing (T012/T014) to wire the template into,
  but its template itself (T015/T016) can be built in parallel with Phase 3.
- **Phase 5 (US3)** depends on Phase 3's channel-selection behavior (T007) to verify against; its
  documentation task (T020) has no code dependency and can happen any time after T007 lands.
- **Phase 6 (Polish)** runs last, after all prior phases.

## Parallel Execution Examples

- Within Phase 2: T005 and T006 can run in parallel once T003/T004 land (different files).
- Within Phase 3: T008 (paging unit tests) can run in parallel with T009–T011 (mailer
  port/egress-service work) — different files, no shared dependency until T012.
- Across phases: T002 (Setup) and T015/T016 (US2 template) can start in parallel with Phase 2/3's
  adapter work, since the template has no dependency on `libs/comms`.

## Implementation Strategy

**MVP first**: Phase 3 (User Story 1) alone delivers the story's core value — an
email-reachable responder gets paged when Slack isn't available, safely gated by the new
per-tenant flag. Phases 4–5 (template polish + ack link + documentation) are valuable but
independently deferrable increments on top of a working MVP.
