# Quickstart: Notification Channel Breadth — Teams, Telegram, Email Send Paths

How to exercise this feature end-to-end once implemented. Default posture is **safe simulation**
for all three channels — no real Teams/Telegram/email delivery unless a tenant admin has enabled
real egress (Teams/Telegram also need their own configured credentials; email needs none, since it
reuses the platform's own process-wide mail transport).

## Prereqs

- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- For the email path specifically, no extra local setup is needed beyond what invite/reset email
  already uses — `MAIL_TRANSPORT` unset locally means the default SMTP transport, which in dev
  typically points at a local mail-catcher (see `README.md`'s existing mail setup, unchanged by
  this feature).

## Happy path 1 — paging fallback to email (User Story 1, the feature's main new behavior)

1. **Configure a fallback responder with only an email**, no Slack: `PATCH` the org's escalation
   config (`escalation-config.controller.ts`'s existing route) with a `fallbackResponders` entry
   carrying `{ responderId, displayName, email }` and no Slack identity anywhere for that org.
2. **Enable real egress** for the tenant (admin-only, audited — same switch Slack/Teams/Telegram
   already use). No Teams/Telegram/Slack credentials need to be configured for this scenario;
   email needs none either.
3. **Trigger paging.** `POST …/oncall/page` (or let `EscalationSweepService`'s sweep trigger an
   escalation page on timeout). Read the draft back (`GET` the comms message, or the incident
   timeline's `comms.message.drafted` event) and confirm its `channel` is `email:<the configured
   address>` — **not** `slack:unmatched:<responderId>`.
4. **Approve + send.** `POST …/comms/messages/:id/approve {version}` then `…/send`. With real
   egress enabled, a real email is sent via the existing mail transport, rendered through the new
   paging template (subject/text/html — incident notice, dashboard link, onboarding snippet,
   ack link when minted). With real egress disabled (the default), the send simulates exactly as
   Slack/Teams/Telegram already do — `[simulated] would post to email:<address> for incident ...`.
5. **Verify the honest-unreachable case.** Configure a second fallback responder with neither
   Slack nor email. Trigger paging for them; confirm the draft still records an explicit
   `slack:unmatched:<responderId>` outcome — never a silently-skipped responder.

## Happy path 2 — Teams/Telegram, confirming already-shipped behavior (User Story 2)

Nothing new to configure beyond what already existed before this feature:

1. Configure Teams (incoming webhook URL) or Telegram (bot token + optional default chat id) via
   the existing Integrations wizard; run the health check.
2. Enable real egress for the tenant.
3. Draft a status update or milestone message (`POST …/comms/messages` with `channel: 'teams'` or
   `'telegram'`), approve, send. Confirm a real Adaptive Card / Bot API message is delivered.
4. Disable real egress; repeat step 3; confirm the send simulates.

## Going real (admin, per tenant — human-gated, unchanged mechanism)

1. Open the Integrations page. For Teams/Telegram, configure credentials and run the health
   check (unchanged from today). Email needs no equivalent step.
2. Explicitly enable real egress for the tenant (admin-only, audited). Off by default.
3. Re-run either happy path above — approved messages now reach real Teams/Telegram/email, for
   this tenant only.

## Verify the guardrails

- No `comms.message.sent` with `egressMode:'real'`/`simulated:false` exists for a `email:`-targeted
  message without a preceding `comms.message.approved` bound to the same version AND real egress
  enabled for the tenant — identical to the existing Slack/Teams/Telegram guarantee, verified for
  the new channel by the same shared test pattern `teams-telegram-adapters.spec.ts` already uses.
- With real egress disabled, every `email:`-targeted send is `simulated:true` — no real SMTP call.
- A responder with neither a resolved Slack handle nor an email still produces a recorded,
  non-silent outcome (the `slack:unmatched:` sentinel), never a dropped page.
- The email body's untrusted incident-notice fields are HTML-escaped in the `html` part; a
  malicious-shaped severity/entity string never appears unescaped.
- No new per-tenant secret or config row is introduced for email — nothing new to leak, nothing
  new to audit beyond the existing real-egress flag.

## Tests

- `pnpm nx test comms` — `email-comms-adapter.spec.ts` (new): approval-gate pass-through, address
  parsing/validation, `updateRef` refusal, port-error propagation — mirroring
  `teams-telegram-adapters.spec.ts`'s existing structure.
- `pnpm nx test email-templates` — extended `templates.spec.ts`: the new `incidentPageEmail()`
  renders all three parts, escapes untrusted HTML input, omits the ack section when absent.
- `pnpm nx test oncall` — extended paging/escalation unit specs: a Slack-unreachable responder
  with an email targets `email:<address>`; a responder with neither still gets the sentinel; an
  escalation-fallback responder (`widenFallbackResponder`) is no longer fabricated as
  Slack-reachable.
- `pnpm nx run core-api:test:integration -t oncall-paging-slack` (extended, not duplicated) —
  confirms the email-fallback path end-to-end through the real `CommsService`/`OnCallModule`
  wiring, including the `background-worker` process's escalation sweep.
