# Feature Specification: Notification Channel Breadth — Teams, Telegram, Email Send Paths

**Feature Branch**: `197-notification-breadth`
**Created**: 2026-09-11
**Status**: Draft
**Input**: GitHub epic #197 "[EPIC] P1-5 · Notification channel breadth — Teams, Telegram, email
send paths", sub-issues #219 (Teams) and #220 (Telegram). Verified against `origin/dev` @
`291fb8b5` before drafting (see Verification Findings below): the epic's premise that Teams and
Telegram are "verify-only stubs" is **stale** — both already have real, gated send paths.
The one genuinely missing piece is email as a paging/notification channel.

## Verification Findings (read before planning)

These are facts checked directly against the live `origin/dev` source, not assumptions carried
over from the epic text:

1. **Teams and Telegram already send for real.** `libs/comms/src/teams-comms-adapter.ts` and
   `telegram-comms-adapter.ts` exist, implement the same `CommsAdapter` interface as
   `slack-comms-adapter.ts`, and are backed by real `sendMessage()` methods on
   `libs/integrations/src/teams-adapter.ts` (Incoming Webhook, Adaptive Card) and
   `telegram-adapter.ts` (Bot API `sendMessage`/`editMessageText`). Landed in commit `761f555e`
   ("pluggable-core Phase 2", PR #2191) — before this spec, not because of it.
2. **Already registered under the same admin-gated chain as Slack.** `apps/core-api/src/comms/comms.service.ts`'s
   `adaptersFor()` prepends `TeamsCommsAdapter`/`TelegramCommsAdapter` alongside `SlackCommsAdapter`
   and `BuzzCommsAdapter` only when `integrations.isRealEgress(tenant)` is true; the default for
   every tenant is the simulation-only adapter. `selectAdapter()` routes a `teams:`/`telegram:`
   prefixed channel to the matching adapter ahead of the simulation catch-all.
3. **The Teams webhook URL is already under the SSRF guard.** Its config field
   (`libs/integrations/src/teams-adapter.ts`) carries `urlPolicy: true`, which epic #331's
   `findUrlFields`/`checkUrlFields` already treats as a URL-checked field despite rendering as
   `type: 'secret'`. This is not a gap.
4. **Docs pages already exist.** `apps/docs/src/pages/integrations/Teams.tsx` and `Telegram.tsx`
   are live, from when these providers were added as chat integrations.
5. **Test coverage exists and is adequate for the stated acceptance criteria.**
   `libs/comms/test/teams-telegram-adapters.spec.ts` covers: the approval gate (an unapproved
   message never reaches the port), exactly-once send after approval, per-tenant "not configured"
   vs. resolver-failure distinction (FR-015/FR-018), channel-kind matching priority in
   `selectAdapter`, and Telegram's edit-target encoding. Neither this spec file nor the adapters
   themselves contain adapter-specific escaping logic — by design, the untrusted incident-notice
   text is escaped once, upstream, in `libs/oncall/src/paging.ts`'s `escapeUntrusted()`, and every
   chat adapter (Slack, Teams, Telegram — and Email, added by this spec) receives the same
   pre-escaped body. "Injection-safe rendering, same discipline as the Slack paging templates" is
   therefore already satisfied by construction: there is one place text is escaped, and every
   channel shares it.
6. **Old branches `origin/063-teams-send-adapter` and `origin/064-telegram-send-adapter` are stale
   and superseded.** They predate commit `761f555e` and are not ancestors of `origin/dev`. They
   are not resumed by this spec.
7. **Genuine remaining gap: email.** No `EmailCommsAdapter` exists anywhere in `libs/comms` or
   `apps/core-api`. `libs/email-templates` has only invite/reset/onboarding-shaped templates
   (`incident-invite`, `incident-resolved`, `integration-stale`, `invitation-accepted`,
   `organization-invitation`, `password-reset`, `welcome`) — no paging/notification-shaped
   template. Paging (`libs/oncall/src/paging.ts`'s `buildPagingNotification()`) is Slack-only
   end to end: it always emits a `slack:...` channel, falling back to a dead-end
   `slack:unmatched:<responderId>` sentinel for a responder whose Slack handle didn't resolve —
   even though `OnCallResponder`/`FallbackResponder` already carry an optional `email` field that
   today is used only to *fabricate* a fake Slack handle for the simulation adapter, never as a
   real, distinct delivery channel. This is the "paging fallback for tenants without Slack" the
   epic's own "Why" section names, and it is the one part of #197 not yet built.
8. **Existing outbound-mail plumbing to reuse (not reinvent):** `apps/core-api/src/mail/mail-transport.port.ts`
   (the `MailTransport` DI token, one global transport per process, SMTP by default),
   `apps/core-api/src/onboarding/mailer.service.ts` (`MailerService.send(to, RenderedEmail)`,
   never throws, logs and swallows failure), and `libs/email-templates`' `RenderedEmail`/layout/
   components/tokens machinery already used by every other template.

## Clarifications

### Session 2026-09-11

Resolved non-interactively by reading the codebase directly (autonomous SDD run; no user
questions needed — every open point below had a single reasonable answer already implied by
existing, consistent patterns in the code):

- Q: Is email already modeled as a provider in `@landfall/integrations` (like `slack`/`teams`/
  `telegram`/`pagerduty`), such that this feature should register a new integration provider
  rather than a bare comms channel? → A: No. `libs/integrations/src/*-adapter.ts` has no `email`
  provider id anywhere (checked every `readonly id = '...'` in the directory). Email is not a
  connectable third-party account with credentials to verify — it rides the platform's own
  always-on outbound mail transport. This feature adds `EmailCommsAdapter` directly to
  `libs/comms`, the same tier as `SlackCommsAdapter`/`TeamsCommsAdapter`, with **no** new
  `IntegrationAdapter`/`configSchema` entry and no per-tenant "connect email" UI. FR-001 updated
  to say this explicitly.
- Q: Does anything beyond the existing status-update / milestone / paging draft call sites need to
  change to "trigger" an email send? → A: No new trigger surface. `channel-mirror.service.ts` and
  `oncall.service.ts` already route every outbound message through `CommsService.draft()` →
  `approve()` → `send()`; an `email:<address>` channel reaches the new adapter through the exact
  same `selectAdapter()` dispatch Teams/Telegram already use. This feature is additive at the
  channel layer only.
- Q: What DI/resolver shape should `EmailCommsAdapter` take, to keep `libs/comms` free of Nest/mail
  internals (the same dependency-inversion posture `slack-comms-adapter.ts`/`teams-comms-adapter.ts`/
  `buzz-comms-adapter.ts` already hold)? → A: Simpler than Slack/Teams/Telegram/Buzz, not a variant
  of their per-tenant `ChatSendPortResolver`/`BuzzConfigResolver` shape. Those exist because a chat
  provider requires per-tenant credentials that may or may not be configured, so their resolvers
  return `Promise<Port | undefined>`. Email has no per-tenant credential at all — `MailTransport`
  is a single process-wide instance already used for invite/reset mail, so there is nothing to
  resolve per tenant and no "not configured" case to represent. `EmailCommsAdapter` instead takes
  one injected send port, `(to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>`,
  bound once in `comms.service.ts` to the existing `MailerService`, mirroring how `chat-send-port.ts`
  restates `ChatPort.sendMessage`'s shape without importing `@landfall/integrations`. The target
  address is parsed directly out of the `email:<address>` channel string — no resolver step needed
  to learn it. `libs/comms` already depends on one other pure `@landfall` lib
  (`@landfall/buzz-bridge`, for `buzz-comms-adapter.ts`'s payload building), so a second pure-lib
  dependency on `@landfall/email-templates` (to build the `RenderedEmail` from the plain-text
  message body) follows the same precedent rather than breaking it. FR-001/FR-003 updated to name
  this one-port shape explicitly.
- Q: Does the email body's HTML part need a new escaping helper, or does one already exist? → A:
  Reuse the existing one. `libs/email-templates/src/components.ts` already exports `escapeHtml()`
  (used by every existing template — `layout.ts`, the card/heading/link helpers) plus
  `escapeAttribute` from `pixel-art.ts` for attribute contexts. The new paging template must call
  `escapeHtml()` on every untrusted string it interpolates into the HTML part (the incident notice
  fields are already pre-escaped once for Slack via `escapeUntrusted()`, but that escaping targets
  Slack `mrkdwn`, not HTML, so the HTML part re-escapes the same underlying values with
  `escapeHtml()` rather than double-encoding the Slack-escaped string). No new escaping utility is
  needed. FR-005 updated to name `escapeHtml()` explicitly rather than describing a
  to-be-invented helper.

## Constitution Definition-of-Done Applicability (v1.2.0's four-part integration DoD)

Constitution v1.2.0 requires docs + dynamic agent discovery + incident-triggering + an
architecture-page update for a feature that "adds or materially changes an externally-facing
integration." Reasoned explicitly per item, because Teams/Telegram/Email here are **send-only
notification targets**, not read/query sources or signal sources:

- **Docs setup guide**: applies. Teams/Telegram already have docs pages (item 4 above); email
  needs no new "connect an account" flow (it reuses the platform's existing outbound mail
  transport, not a new per-tenant credential) but the existing docs architecture page and the
  on-call/paging docs section should say email is now a real delivery channel, not simulated-only.
- **Dynamic agent read/query surface (`get_signal_catalog`/`query_signals`)**: does not apply.
  These three channels are outbound notification targets the investigator agent never queries for
  data; nothing here is a signal source.
- **Can open an incident from its own signal**: does not apply, for the same reason — a comms
  channel that only sends has no inbound signal to trigger from. (Contrast with, say, a Slack
  *inbound* slash command or a PagerDuty webhook, which are triggers; this feature adds no new
  trigger surface.)
- **Integrations Architecture page update**: applies narrowly — the page should note that Teams,
  Telegram, and now Email are real send-capable comms channels behind the same per-tenant
  real-egress gate as Slack, not "docs-only" or "verify-only."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - On-call responder reachable by email gets paged for real (Priority: P1)

An organization has on-call responders configured (via PagerDuty or the org-fallback list) but a
particular responder's Slack handle doesn't resolve (they're not in the workspace, or the tenant
has no Slack connected at all). That responder has a known email address. When Landfall pages
them, the page is drafted against a real `email:<address>` channel instead of the previous
dead-end Slack sentinel, and — once a human approves the draft and the tenant has real egress
enabled — is actually delivered by email.

**Why this priority**: This is the literal "paging fallback for tenants without Slack" the epic
was written to close. Without it, an org with no Slack connected cannot receive a real page
through any channel yet.

**Independent Test**: Configure a tenant with real egress enabled, no Slack connection, and one
fallback responder with only an email address. Trigger `pageResponders`. Verify the draft's
channel is `email:<address>` (not a `slack:unmatched:` sentinel), approve it, and verify a real
email send is attempted through the mail transport with a rendered paging template.

**Acceptance Scenarios**:

1. **Given** a responder who is Slack-unreachable and has a known email, **When** the escalation
   or initial paging flow drafts their page, **Then** the draft's channel is `email:<address>`,
   not a `slack:unmatched:` sentinel.
2. **Given** a drafted email page has been approved by a human and the tenant has real egress
   enabled, **When** the send is processed, **Then** a real email is sent via the existing mail
   transport, carrying the same incident notice, dashboard link, onboarding snippet, and (when
   present) acknowledgement link that a Slack page would carry, rendered through a dedicated
   paging email template.
3. **Given** a tenant that has NOT enabled real egress, **When** the same page is drafted and
   approved, **Then** the send is simulated exactly as it is today for Slack/Teams/Telegram — no
   real email leaves the system.
4. **Given** a responder with neither a resolved Slack handle nor a known email, **When** a page
   is drafted for them, **Then** the system still records an honest "no reachable channel"
   outcome — it never silently drops the page and never fabricates a fake address.

---

### User Story 2 - A stakeholder update or milestone message can go out to an org's Teams/Telegram (Priority: P2)

An org has connected Teams and/or Telegram and enabled real egress. A drafted status-update or
milestone message, once approved, is delivered to whichever configured channel(s) the drafting
UI targets, exactly as it already is for Slack today.

**Why this priority**: Confirms the existing (already-shipped) Teams/Telegram send path continues
to work correctly and remains covered, since this spec's audit found it substantially complete —
this story exists to state the expected behavior explicitly and close out sub-issues #219/#220
rather than to build new behavior.

**Independent Test**: With Teams (or Telegram) configured and real egress enabled for a tenant,
draft a status update against a `teams:`/`telegram:` channel, approve it, and verify a real
Adaptive Card / Bot API message is sent, and that with real egress OFF the same draft simulates
instead.

**Acceptance Scenarios**:

1. **Given** Teams is configured and real egress is on, **When** an approved message targets a
   `teams:` channel, **Then** an Adaptive Card is posted to the tenant's configured webhook.
2. **Given** Telegram is configured and real egress is on, **When** an approved message targets a
   `telegram:` channel, **Then** the Bot API delivers the message to the configured chat.
3. **Given** either provider is NOT configured for the tenant, **When** a message targets its
   channel kind, **Then** the send is recorded as a failure naming "not configured" — never a
   silent drop and never another tenant's credentials.

---

### User Story 3 - An admin can tell from the docs/architecture pages that email, Teams, and Telegram are real channels (Priority: P3)

Someone evaluating or operating Landfall reads the integrations architecture page and the on-call/
paging documentation and can tell, without reading source code, that Teams, Telegram, and Email
are genuine delivery channels gated by the same per-tenant real-egress control as Slack — not
simulated-only or "coming soon."

**Why this priority**: Lower priority than the functional send paths themselves, but required by
the applicable slice of the constitution's integration Definition of Done (see above), and it is
the cheapest way to prevent the exact staleness this spec's own verification step found in the
epic's issue text.

**Independent Test**: Read the Integrations Architecture doc page and the on-call/paging doc
section; confirm they describe email/Teams/Telegram as real send channels under the real-egress
gate.

**Acceptance Scenarios**:

1. **Given** the Integrations Architecture doc page, **When** an admin reads it, **Then** it lists
   Teams, Telegram, and Email as send-capable comms channels behind the tenant real-egress
   control.
2. **Given** the on-call/paging documentation, **When** an admin reads it, **Then** it explains
   that a responder without a resolvable Slack handle but with a known email is paged by email
   rather than being silently un-paged.

### Edge Cases

- A responder has both a resolved Slack handle AND an email — Slack is preferred; the existing
  Slack-reachable behavior does not change.
- A responder's email is malformed (rare, since it typically comes from an identity system) — the
  page attempt is recorded as a failure naming the malformed address, never thrown as an unhandled
  exception up through the paging sweep.
- The mail transport itself is unreachable or errors — recorded as a `comms.message.failed` event
  naming the transport error, exactly as a Slack/Teams/Telegram delivery failure is today; the
  paging sweep must not crash or lose the fact that a page was attempted.
- A tenant has real egress enabled but has never actually needed to send an email before (no
  prior invite emails sent) — email delivery must not depend on any per-tenant email
  configuration state; it uses the same process-wide mail transport already used for invites.
- An escalation walks multiple levels and a later-level responder is also Slack-unreachable with
  an email — the same email-fallback logic applies at every escalation level, not just the
  initial page.
- A responder's display name or the incident's untrusted notice fields (severity/entity/impact)
  contain characters that would break HTML rendering in the email body — must be escaped for the
  HTML part of the email exactly as they already are for Slack/Teams/Telegram's text bodies
  (reusing `escapeUntrusted`, and additionally HTML-escaping for the email's HTML part
  specifically, since HTML has injection risks plain provider APIs don't).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a real, send-capable comms adapter for email (channel kind
  `email`, target shape `email:<address>`) implementing the same `CommsAdapter` interface used by
  Slack, Teams, Telegram, and Buzz, registered in `apps/core-api/src/comms/comms.service.ts`'s
  adapter chain. Unlike those four, email introduces **no new `@landfall/integrations` provider
  and no per-tenant `configSchema`/connection UI** (Clarifications, Session 2026-09-11) — it has
  no per-tenant credential to configure or verify; it rides the platform's existing process-wide
  mail transport.
- **FR-002**: The email comms adapter MUST be registered under the exact same per-tenant
  real-egress gate as the existing Slack/Teams/Telegram/Buzz adapters — present in the adapter
  list only when the tenant has explicitly enabled real egress; otherwise every email-targeted
  send falls through to the existing simulation adapter, unchanged from today's behavior for the
  other channels. **Blast-radius change this introduces (senior design review 2026-09-11, finding
  M3 — see plan.md), stated explicitly rather than left implicit**: today, a tenant that has real
  egress on but has configured zero real integrations sends NOTHING real on any channel (every
  adapter resolves an undefined per-tenant credential and records a failure) — real egress alone
  has never, until now, been *sufficient* to actually deliver anything. Because email needs no
  per-tenant credential, the SAME toggle a tenant may have already enabled now starts sending
  REAL EMAIL to responder addresses the moment this feature ships, with no separate opt-in and no
  new admin action required. This is a real, if narrow, change in what "real egress" already
  means for every existing tenant that has it on — not a new switch, but a new consequence of the
  existing one. See SC-006 below and the docs update (FR-011) for how this is disclosed.
- **FR-003**: The email comms adapter MUST deliver through the existing outbound-mail mechanism
  already used for invite/reset/onboarding email — it MUST NOT introduce a second, parallel
  email-sending path. It MUST take exactly one injected send port, shaped
  `(to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>`, bound once (in
  `comms.service.ts`) directly to `MailTransport` (the `@Global()`-exported, process-wide transport
  port at `apps/core-api/src/mail/mail-transport.port.ts`) — **not** to `MailerService` (the
  facade that wraps it for invite/reset callers). Senior design review finding M2 (2026-09-11, see
  plan.md): `MailerService.send()` catches and logs every delivery error internally and always
  resolves, so binding the adapter to `MailerService` would make `comms.message.failed`
  **unreachable** for email — every send would record `comms.message.sent`/`simulated:false`
  regardless of whether the mail transport actually accepted it, directly contradicting this
  feature's own failure-handling requirement. `MailTransport.send()` is the layer that actually
  throws (`MailTransportRejectedError` for a malformed/refused recipient, or any other transport
  error) — binding there makes failures honest, requires no new provider wiring (`MailTransport`
  is already `@Global()`, so `CommsModule` needs no import or provider change at all), and gets
  address well-formedness checking for free (`assertWellFormedAddress`, already enforced inside
  every transport) instead of a duplicated regex. This is **not** a per-tenant resolver like
  `ChatSendPortResolver`/`BuzzConfigResolver`, since there is no per-tenant email credential to
  resolve and therefore no "not configured" outcome to represent for this channel (Clarifications,
  Session 2026-09-11). The target address is parsed directly from the `email:<address>` channel
  string.
- **FR-004**: The system MUST add a paging/notification-shaped email template to
  `libs/email-templates`, rendered as a `RenderedEmail` (subject + text + html), following the
  existing template file pattern and reusing the existing layout/components/tokens machinery. The
  template takes the **single already-composed plain-text page body** as its input — the same
  string `libs/oncall/src/paging.ts`'s `buildPagingNotification()` already builds for Slack
  (incident notice, dashboard link, onboarding snippet, and, when present, the acknowledgement
  link, all in one string) — **not** separate structured fields for responder name, role,
  severity, entity, impact, dashboard URL, onboarding snippet, or acknowledgement link. Senior
  design review finding M1 (2026-09-11, see plan.md): the shared `OutboundEnvelope` port every
  comms adapter is called with (`libs/comms/src/adapter.ts`) carries exactly three fields —
  `channel`, `body`, `actions?` — and `CommsService.send()` never derives more than that from the
  incident timeline for any channel, so a template designed to receive structured fields could
  never actually be given them without a second, competing data flow into the approval gate. This
  is also a **gate-integrity requirement**, not only a technical one: the feature-009 approval gate
  exists so that what a human approved is what ships — a template that re-rendered different prose
  from re-derived structured fields would let the approved and the sent artifact diverge. Taking
  the same body string as-is is what keeps them identical.
- **FR-005**: The email comms adapter and template MUST NOT re-escape the page body for its HTML
  part. Senior design review finding S2 (2026-09-11, see plan.md): the body's only untrusted
  segment (the incident notice: severity/entity/impact) is already escaped once, upstream, by
  `libs/oncall/src/paging.ts`'s `escapeUntrusted()`, which encodes exactly the three characters
  that matter for safety in an HTML **text node** — `&`, `<`, `>` (a quote character has no special
  meaning there; it matters only inside an HTML attribute, which this template never builds from
  body content). Passing the body through `escapeHtml()` a second time would double-encode that
  already-escaped notice (`&amp;` → `&amp;amp;`), which is the actual hazard here — not, as an
  earlier reasoning pass in this feature's `research.md` R7 incorrectly stated, that
  `escapeUntrusted()` "does not touch quote characters." The template's own static, literal
  English labels (headings, section labels) MAY go through the existing per-helper escaping in
  `libs/email-templates/src/components.ts` (`heading`/`eyebrow`/`dataLine`/`linkFallback`/
  `transcript` each already call `escapeHtml()` internally on their text arguments) as normal,
  since those are compile-time-fixed strings with no double-escaping risk. The body itself is
  interpolated via `paragraph()`, which the codebase already documents as accepting "pre-escaped
  inline HTML" — exactly the pre-escaped state the body is already in. No new escaping utility is
  introduced; a regression test MUST assert no double-escaping occurs (a responder must never see
  `&amp;amp;` or similar in a rendered page email) and specifies newline handling explicitly: the
  body's line breaks are preserved visually via CSS (`white-space: pre-wrap`) rather than by
  converting `\n` to `<br>`, so no additional string transform of the already-escaped body is
  needed at all.
- **FR-006**: `libs/oncall/src/paging.ts`'s `buildPagingNotification()` — the single place a
  page's channel is decided, called by both `oncall.service.ts`'s `pageResponders()` and
  `sendEscalationPage()`; there is no second, duplicate copy of this logic anywhere else to fix
  (confirmed 2026-09-11; an earlier draft of this FR named "equivalent channel-construction logic
  in oncall.service.ts and escalation-sweep.service.ts" as if it were separate — narrowed here to
  avoid generating a phantom duplicate task) — MUST target a real `email:<address>` channel for a
  responder who is Slack-unreachable but has a known email address, instead of the current
  dead-end `slack:unmatched:<responderId>` sentinel. Separately, `escalation-sweep.service.ts`'s
  `widenFallbackResponder()` (which turns an org's fallback-responder list into `OnCallResponder`s
  for escalation) has its own, distinct pre-existing bug this feature also fixes: it fabricates
  `slackReachable: 'reachable'` from an email address unconditionally, with no real-egress check
  at all — see Edge Cases and plan.md's Design Review Finding 1 for the corrected description of
  what that bug actually does today.
- **FR-007**: Channel selection MUST preserve existing behavior for a Slack-reachable responder
  (Slack still wins when both are available) and MUST still produce an honest,
  loudly-recorded "no reachable channel" outcome for a responder with neither a resolved Slack
  handle nor a known email — never a silent drop, and never a fabricated address.
- **FR-008**: All sends on the new email channel MUST go through the existing feature-009
  draft → human-approval → send-at-most-once comms gate — no bypass and no parallel send path,
  identical to Slack/Teams/Telegram/Buzz today.
- **FR-009**: The default posture for every tenant, on every channel including email, MUST remain
  simulation-only until an admin has explicitly enabled real egress for that tenant.
- **FR-010**: A tenant with no known responder email and no Slack configured MUST NOT be worse off
  than today — the fallback introduced here is additive; it must not remove or degrade the
  existing Slack-only path when Slack is the only reachable channel.
- **FR-011**: The Integrations Architecture documentation page and the on-call/paging
  documentation MUST be updated to state that Teams, Telegram, and Email are real, send-capable
  comms channels gated by the same per-tenant real-egress control as Slack. The on-call/paging
  documentation specifically MUST also say, in words, that enabling real egress now enables real
  outbound email to responder addresses with no separate opt-in required (FR-002/SC-006 — the
  blast-radius disclosure senior design review finding M3 requires).
- **FR-012**: This spec's Verification Findings (Teams/Telegram already being real send paths)
  MUST be reflected by NOT re-implementing `TeamsCommsAdapter`/`TelegramCommsAdapter`,
  `libs/integrations/src/teams-adapter.ts`/`telegram-adapter.ts`, or their existing registration
  in `comms.service.ts` — only closing genuinely missing test/documentation slivers, if any are
  found during planning, and building the new email path.

### Key Entities *(include if feature involves data)*

- **Email comms channel target**: `email:<address>` — an address-shaped channel target, parallel
  to `slack:<handle>`, `teams:<label>`, `telegram:<chatId>`. Carries no separate per-tenant
  credential; it is served by the process-wide mail transport already used for other outbound
  mail.
- **Paging email template (`RenderedEmail`)**: subject + text + html, built from the single
  already-composed plain-text page body (which itself carries the incident notice, dashboard
  link, onboarding snippet, and optional acknowledgement link, exactly as it does for Slack) —
  not from separate structured fields (see FR-004's design-review note).
- **On-call responder email fallback**: the existing optional `email` field on `OnCallResponder`/
  `FallbackResponder`, newly used as a real distinct delivery channel rather than only a
  simulation-adapter stand-in for a Slack handle.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with no Slack connection, at least one fallback or provider-resolved
  responder with a known email, and real egress enabled receives an actual paging email when a
  page is approved — zero previously-unreachable responders remain unreachable solely for lack of
  a Slack handle.
- **SC-002**: 100% of paging drafts for a responder with neither a resolved Slack handle nor an
  email produce an explicit, readable "no reachable channel" record — none are silently dropped.
- **SC-003**: Every comms send on every channel (Slack, Teams, Telegram, Email) continues to
  require a human approval before any real external delivery is attempted, with zero exceptions,
  verified by the existing gate's test suite plus new coverage for email.
- **SC-004**: A tenant that has not explicitly enabled real egress sees zero real outbound sends
  on any channel, including the new email channel — every send simulates.
- **SC-005**: An admin reading the Integrations Architecture and on-call/paging docs can correctly
  state, without reading source code, which channels are real send paths and what gates them.
- **SC-006**: An admin reading the on-call/paging docs after this feature ships can correctly
  state that enabling real egress for their tenant now also enables real outbound paging email to
  responder addresses, with no separate opt-in — closing the blast-radius gap senior design review
  finding M3 identified (2026-09-11, see plan.md and FR-002/FR-011).

## Assumptions

- Email delivery reuses the existing process-wide `MailTransport` (SMTP by default) rather than
  introducing a per-tenant email credential/connection — there is no per-org "connect your own
  SMTP" flow in scope here, matching how invite/reset email already works today.
- "Real egress enabled" for a tenant is the single existing per-tenant switch
  (`integrations.isRealEgress`) already gating Slack/Teams/Telegram/Buzz; email does not get its
  own separate on/off switch.
- A responder's email address, when present, is already considered a trustworthy contact detail
  (it comes from the on-call provider or the org's own fallback-responder configuration), so no
  new email-verification step is introduced by this feature.
- Teams and Telegram require no further product changes beyond what already exists on `dev`;
  this spec's scope for them is limited to closing documentation/architecture-page gaps found
  during verification, not new adapter code.
- Rate limiting specifics per channel (e.g., a provider-side send-rate cap) are out of scope for
  this spec and are not escalated as `needs-human` — no evidence was found during verification
  that any of the three channels currently need bespoke rate-limit handling beyond what the
  existing gate and adapters already provide (each send is already at-most-once per approved
  message).
