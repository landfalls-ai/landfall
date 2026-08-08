# Quickstart: Email Paging via Existing SMTP Mailer

How to build, test, and verify feature 065. Read
[`contracts/email-paging.md`](./contracts/email-paging.md) first.

## 1. Run the unit suites

```bash
pnpm nx run oncall:test -- paging
pnpm nx run email-templates:test -- oncall-page
pnpm nx run comms:test -- email-comms-adapter
```

Covers: `buildPagingNotification`'s new email-fallback channel-selection branch (Slack
reachable / Slack unreachable+email present / neither), the new `oncall-page.ts` template's
header-injection-safety (adversarial title/severity/entity/impact strings never reach a raw
header) and its ack-link-present-vs-absent rendering, and `EmailCommsAdapter.supports()`/`send()`
against a fake `MailSendPort`.

## 2. Run the integration suite

```bash
pnpm dev:up
pnpm nx run core-api:test:integration -- oncall-paging-email
```

Must demonstrate, against a real Postgres + a test SMTP sink (e.g. an in-process fake transport
or a local mail-catcher, matching whatever fixture pattern the existing onboarding-mail
integration tests already use):

1. A tenant with the email real-egress flag OFF (default): an approved page targeting
   `email:<addr>` is served by `SimulationCommsAdapter` — no real send attempted, response
   clearly marked `simulated` (FR-009, SC-005).
2. A tenant with the flag ON: the same page results in exactly one real `sendMail()` call with a
   sanitized subject/body containing the join link (and, once #209 exists, the ack link).
3. A responder with no Slack reachability but a known email is targeted at `email:<addr>`
   automatically — no manual configuration required (SC-002, User Story 3 Scenario 1).
4. A responder who IS Slack-reachable is unaffected — still targeted at their Slack handle,
   proving this story does not change today's ordering for Slack-configured tenants (User
   Story 3 Scenario 2).
5. A responder with neither Slack reachability nor an email on file still gets a drafted
   (simulated) message rather than being silently dropped from the paging round (Edge Cases).
6. An SMTP send failure (inject a failing `MailSendPort`) results in a `comms.message.failed`
   event, not a swallowed error and not an unhandled exception (FR-011).
7. Feature 028's existing Slack paging integration tests pass unmodified (channel selection for
   Slack-reachable responders is untouched).

## 3. Manually verify the rendered email

```bash
pnpm nx run email-templates:preview -- oncall-page
```

(Uses the existing `libs/email-templates/tools/preview.ts` harness, the same one used to eyeball
`incident-invite.ts` today.) Confirm: human-readable incident id only (never a UUID), the "Open
the war room" button, and — when a sample `ackUrl` is supplied — a distinct "Acknowledge"
action; with `ackUrl` omitted, confirm no acknowledgement section renders at all (not a broken
link).

## 4. What "done" looks like

- [ ] Unit suite green (paging channel-selection branch, template header-safety + ack-link
      presence/absence, adapter `supports`/`send`).
- [ ] Integration suite green, covering all seven scenarios in §2.
- [ ] `EgressStatus` gains `emailPagingRealEgressEnabled`, default `false`, admin-toggleable via
      `setEmailRealEgress`, independent of the existing Slack `realEgressEnabled` flag.
- [ ] Feature 028's existing Slack paging tests (`libs/oncall`, any `apps/core-api` oncall
      integration spec) pass unmodified.
- [ ] Documentation (README or an oncall/comms doc — exact location confirmed at task time)
      states plainly that email is the paging floor for every tenant regardless of chat-channel
      configuration (User Story 3 Scenario 3 / FR-012).
