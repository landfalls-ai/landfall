# Contract: Email Paging via Existing SMTP Mailer

## `CommsAdapter` port extension — `EmailCommsAdapter`

Implements the existing `libs/comms/src/adapter.ts` `CommsAdapter` interface (no port change):

```ts
interface CommsAdapter {
  readonly id: string; // 'email'
  supports(channel: string): boolean; // true iff channel starts with 'email:' and has a non-empty address
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}
```

- **`supports('email:<address>')`** → `true` only when the prefix matches and the remainder is
  non-empty. Never matches `slack:unmatched:<id>` or any Slack-shaped target (research.md R3).
- **`send()`** resolves the tenant's email real-egress posture via an injected resolver
  (research.md R6) — analogous to `SlackCommsAdapter.resolveConfig`, but resolving a boolean
  flag rather than a credential set (email has no per-tenant credential to look up). When the
  flag is false for the tenant, `EmailCommsAdapter` is **not registered** in `adaptersFor()`
  at all for that tenant (mirrors how `SlackCommsAdapter` is only prepended when Slack real
  egress is on) — so the always-present `SimulationCommsAdapter` serves by default, exactly
  like every other channel.
- **Failure mapping**: a `MailSendPort.sendMail()` failure (research.md R4) maps to
  `{ ok: false, simulated: false, error: <message> }`, which `CommsService.send()`'s existing
  try/catch turns into a `comms.message.failed` event — no new event type, no new code path in
  `CommsService` itself.

## `MailSendPort` — new narrow port implemented in `apps/core-api`

```ts
interface MailSendPort {
  sendMail(msg: { to: string; subject: string; text: string; html: string }): Promise<{ ok: boolean; error?: string }>;
}
```

- Implemented as a thin wrapper over `MailerService`'s existing nodemailer `transporter`
  (research.md R4) — a *new* method or a *new* class, either way the existing
  `MailerService.send()` (used by invite/reset/incident-invite) is untouched.
- Injected into `EmailCommsAdapter` the same way `SlackSendPort` is injected into
  `SlackCommsAdapter` — `libs/comms` never imports nodemailer or `apps/core-api` directly
  (dependency inversion, matching `slack-comms-adapter.ts`'s existing documented rule).

## `libs/oncall/src/paging.ts` — `buildPagingNotification` extension

- **Input** (`PagingInput`) unchanged in shape; `responder.email` (already optional on
  `OnCallResponder`) is now read.
- **New behavior**: when `responder.slackReachable !== 'reachable'` AND `responder.email` is a
  non-empty string, the returned `OutboundDraftInput.channel` is `email:<responder.email>`
  instead of `slack:unmatched:<responder.responderId>`. When `responder.slackReachable ===
  'reachable'`, behavior is byte-identical to today (no change for tenants with working Slack).
  When neither Slack nor email is available, behavior is byte-identical to today's
  `slack:unmatched:<id>` fallback (still simulated, still labeled).
- **Body**: the plain-text body built by `buildPagingNotification` is used for the Slack path
  only, as today. The email path's actual message body/subject/HTML come from the new
  `oncall-page.ts` template (see below), NOT from `buildPagingNotification`'s plain-text body —
  `CommsService.draft()` or `OnCallService`'s paging call site selects the rendering based on
  the target channel's shape (`email:` prefix → render via the email template; otherwise → use
  the existing plain-text body verbatim, unchanged).

## `libs/email-templates/src/templates/oncall-page.ts` — new template

```ts
interface OnCallPageEmailInput {
  /** Human-readable incident id, e.g. "Acme 42". Never a UUID. */
  displayId?: string | null;
  title?: string | null;
  severity?: string | null;
  entity?: string | null;
  impact?: string | null;
  /** Existing paging dashboard link (PagingInput.dashboardUrl). */
  joinUrl: string;
  /** Present only when story #209's ack-link mechanism is available at send time. */
  ackUrl?: string;
  responderRole: 'primary' | 'secondary' | 'other';
}

function oncallPageEmail(input: OnCallPageEmailInput): RenderedEmail;
```

- Every one of `displayId`/`title`/`severity`/`entity`/`impact` is passed through the same
  bounded single-line sanitizer `incident-invite.ts` already uses before reaching the subject,
  preheader, or body (FR-006) — no raw incident string ever reaches a header.
- Renders a primary "Open the war room" button linking `joinUrl` always.
- Renders a secondary "Acknowledge" action linking `ackUrl` **only when `ackUrl` is present** —
  its complete absence (not a disabled/greyed button) is the contract when #209 isn't available
  yet (FR-007, spec User Story 2 Scenario 2).
- Subject MUST NOT be constructible from anything other than the sanitized fields — asserted by
  a unit test that feeds adversarial incident text (newlines, `\r\n`, encoded header-injection
  sequences) and asserts the resulting `RenderedEmail.subject`/`html`/`text` contain no raw
  control characters (mirrors the existing `incident-invite.ts` test pattern).

## Egress status extension

```ts
interface EgressStatus {
  slackConfigured: boolean;
  pagerDutyConfigured: boolean;
  realEgressEnabled: boolean;       // existing, Slack-scoped, unchanged
  emailPagingRealEgressEnabled: boolean; // NEW — additive field
}
```

- `IntegrationsService.getEgressStatus()` gains the new field, read from the same
  `EGRESS_FLAG_ID` marker row's `nonSecrets` (data-model.md).
- `IntegrationsService.isEmailRealEgress(slug): Promise<boolean>` — new method, parallel to the
  existing `isRealEgress(slug)`, used by `CommsService.adaptersFor()` to decide whether to
  prepend `EmailCommsAdapter`.
- `IntegrationsService.setEmailRealEgress(slug, enabled): Promise<EgressStatus>` — new
  admin-only, audited method, parallel to the existing `setRealEgress`. Exposed on whatever
  existing admin-gated controller route already exposes `setRealEgress` (exact route confirmed
  at task time against `apps/core-api/src/integrations/`'s current routing).

## Shared invariant

A test asserting: (1) with the email flag OFF (default), a page targeting `email:<addr>` is
served by `SimulationCommsAdapter` and clearly labeled simulated; (2) with the flag ON, the same
page is served by `EmailCommsAdapter` and results in exactly one `sendMail()` call with a
sanitized subject/body; (3) a responder with no email and unreachable Slack still gets a
(simulated) drafted message rather than being silently dropped from the paging round.
