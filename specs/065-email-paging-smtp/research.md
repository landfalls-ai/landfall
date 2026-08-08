# Phase 0 Research: Email Paging via Existing SMTP Mailer

## R1: Mail transport

**Decision**: Reuse `apps/core-api/src/onboarding/mailer.service.ts` (`MailerService`, nodemailer over `AppConfigService.smtp`) as-is. No new transport, provider, or npm dependency.

**Rationale**: The story's own acceptance criteria say "via existing SMTP mailer." `MailerService.send(to, RenderedEmail)` already accepts an arbitrary `RenderedEmail` from `@landfall/email-templates` and already swallows/logs transport failures without throwing — but for paging we need the failure to be visible as a `failed` comms outcome (FR-011), so the new `EmailCommsAdapter` will call a slightly different entry point (see R4) rather than swallow-and-log.

**Alternatives considered**:
- A dedicated paging-only SMTP relay/provider (e.g. SendGrid transactional API) — rejected: no product need for deliverability guarantees beyond what onboarding/reset email already gets, and it would be a second mail provider (Principle I: adopt one, not two).

## R2: Where the email-sending logic lives (adapter shape)

**Decision**: A new `EmailCommsAdapter implements CommsAdapter` (the `libs/comms` port), following the exact shape of `SlackCommsAdapter` — dependency-inverted, taking an injected "send" port and a per-tenant "is this responder's email channel real-egress-enabled" resolver, so `libs/comms` still performs no I/O and stays framework-free. The adapter's `supports(channel)` recognizes an `email:<address>` channel prefix (see R3).

**Rationale**: `CommsService.adaptersFor()` already has the exact extension point (`baseAdapters` + a conditionally-prepended real adapter) that `SlackCommsAdapter` uses; adding `EmailCommsAdapter` the same way requires no change to the approval-gate/send pipeline (FR-002), only registration.

**Alternatives considered**:
- Sending email directly from `OnCallService`/`CommsService.send()` as a special case bypassing the adapter port — rejected: breaks the "the adapter port is the ONLY egress boundary" invariant `libs/comms/src/adapter.ts` documents, and would make the send path inconsistent between Slack and email for no benefit.

## R3: Channel target encoding for email

**Decision**: `email:<address>` (e.g. `email:oncall@acme.example`), a new channel-string convention alongside the existing Slack conventions (`U…`/`C…`/`#channel`, `slack:unmatched:<id>`).

**Rationale**: `CommsAdapter.supports(channel)` already dispatches purely on the channel string's shape (see `SlackCommsAdapter.supports`); a stable, unambiguous prefix lets `EmailCommsAdapter` claim exactly the targets meant for it and lets `SimulationCommsAdapter` remain the safe fallback for everything else, unchanged.

**Alternatives considered**: Reusing the existing `slack:unmatched:<id>` sentinel and resolving the email address inside the adapter from `responderId` — rejected: would require the email adapter to re-look-up roster data it has no access to (adapters are I/O-boundary components, not roster-aware); putting the address directly in the channel string keeps the adapter a pure "given this exact address, send this exact body" component, matching how Slack's `channelRef` already carries the resolved target.

## R4: Recording adapter failures without swallowing them

**Decision**: `EmailCommsAdapter.send()` calls a new, narrow `MailSendPort.sendMail({to, subject, text, html}): Promise<{ok: boolean; error?: string}>` — a thin wrapper the `apps/core-api` layer implements over `MailerService`'s transporter, distinct from `MailerService.send()`'s existing swallow-and-log behavior (which exists for invite/reset mail's own UX reasons and must not change for those callers).

**Rationale**: FR-011 requires SMTP failures to surface as a `failed` comms outcome, which only `CommsService.send()`'s existing try/catch (already used by `SlackCommsAdapter`) can do — the adapter must be able to observe a failure, not have it logged-and-hidden two layers down.

**Alternatives considered**: Changing `MailerService.send()` itself to rethrow — rejected: would change behavior for the existing invite/reset/incident-invite callers, which is out of this story's scope and risks an unrelated regression.

## R5: Choosing email as the target channel (fallback ordering)

**Decision**: Extend `buildPagingNotification` (`libs/oncall/src/paging.ts`) so a responder who is not Slack-reachable AND has an `email` on their roster record targets `email:<address>` instead of the `slack:unmatched:<id>` sentinel. A responder who is Slack-reachable is unaffected (still targets their Slack handle) — this story does not change ordering for tenants that already have a working chat channel (spec User Story 3, Scenario 2).

**Rationale**: `PagingInput`/`OnCallResponder` (`libs/oncall/src/types.ts`) already carries `email?: string` and `slackReachable: SlackReachable` — the data needed for this decision already exists on the responder record; only the channel-selection branch in `buildPagingNotification` needs a new case. This is the single decision point that makes "email is the paging floor" (spec SC-002) true without duplicating roster-resolution logic anywhere else.

**Alternatives considered**:
- A separate, second draft/send call per responder trying Slack then falling back to email at the `OnCallService` layer — rejected: more moving parts (two idempotency keys, two `comms.message.*` drafts per responder) for a decision that is fully determined at build time from data already on the responder record.
- Leaving `paging.ts` untouched and instead making `CommsService.adaptersFor()` guess an email address from `slack:unmatched:<id>` — rejected: adapters don't have roster access (see R3).

**Known adjacent work**: Sibling stories #219 (Teams) and #220 (Telegram) also touch channel selection in this same area on their own branches. This plan does not attempt to unify Slack/Teams/Telegram/email selection into one preference order — it adds exactly one new fallback branch (Slack unreachable → email if available) and leaves Teams/Telegram's own targeting decisions to those stories. A full multi-channel preference order, if wanted later, is a follow-up, not blocking here.

## R6: Real-egress gating for the email channel

**Decision**: Add a new, narrow admin-toggle flag scoped to email paging — `emailPagingRealEgressEnabled` — stored as an additional `nonSecrets` key on the existing `EGRESS_FLAG_ID` marker row (`apps/core-api/src/integrations/integrations.service.ts`), read by a new `isEmailRealEgress(slug)` alongside the existing `isRealEgress(slug)` (which stays Slack-scoped and unchanged). `EmailCommsAdapter` is prepended to `baseAdapters` only when this flag is true for the tenant — mirroring exactly how `SlackCommsAdapter` is conditionally prepended today.

**Rationale**: Unlike Slack (which needs tenant-supplied OAuth/webhook credentials before it can be "configured" at all), email paging uses the platform's own shared SMTP transport — there is no per-tenant credential to configure. So the existing `slackConfigured && flag` formula doesn't transfer as-is; the email gate is just the admin's explicit opt-in, no "configured" precondition. This keeps default-OFF (FR-009) and per-tenant admin control (spec Assumptions) without waiting on the broader per-capability egress-consent rework tracked separately in stories #301/#302 ("derive the egress gate from what the tenant configured, not from Slack" / "per-capability egress consent"). Those stories, once implemented, are expected to absorb this flag into whatever general mechanism they introduce — this plan deliberately keeps the email-specific addition minimal (one new boolean, reusing the existing marker row) rather than pre-building that generalization here.

**Alternatives considered**: Blocking this story on #301/#302 landing first — rejected: they are not yet implemented (no spec/plan exists for either as of this writing) and this story does not need their generalized mechanism to deliver a working, safely-gated email channel today.

## R7: Email template

**Decision**: A new `libs/email-templates/src/templates/oncall-page.ts`, built from the existing `layout.ts`/`components.ts` primitives, following `incident-invite.ts`'s conventions exactly: human-readable incident id only (never a UUID), `singleLine()`-bounded sanitization of every incident-derived string (title, severity, entity, impact) before it reaches the subject or any header, a primary "Open the war room" button (the join link), and — only when an ack link is supplied — a secondary "Acknowledge" action.

**Rationale**: FR-003/FR-005/FR-006 require design-system consistency and header-injection safety; `incident-invite.ts` already solved exactly this problem (untrusted incident text → safe subject/preheader) and `singleLine()` (from `../components` or a sibling helper) is the existing, proven primitive — no new sanitization code needed.

**Alternatives considered**: A generic "paging" template shared verbatim across Slack/Teams/Telegram/email bodies — rejected: email has structural needs (subject line, HTML layout, a real button vs. a Slack action link) that don't fit the plain-text `buildPagingNotification` body; the existing codebase already treats each channel's rendering as its own concern (Slack's `renderNotice` vs. `incident-invite.ts`'s HTML template), and this story follows that precedent.

## R8: Acknowledgement link (User Story 2 / FR-007)

**Decision**: The email template accepts an optional `ackUrl?: string` input. `EmailCommsAdapter`/the paging draft-building code passes `ackUrl` only when story #209's acknowledgement-link-minting mechanism exists and is invokable; when it is not (yet) present, the template renders without the acknowledgement section — no broken link, no placeholder.

**Rationale**: Directly satisfies FR-007 and spec User Story 2 Scenario 2 (graceful degradation). Since #209 is itself only spec-drafted (not implemented) as of this plan, this story cannot assume its concrete API shape; making the input an optional, additive parameter means this story ships independently and story #209's implementation (whichever lands first) only has to wire one new optional argument through, not restructure this template.

**Alternatives considered**: Blocking this story until #209 ships — rejected by the spec's own Assumptions section: the two stories are not sequenced as a hard dependency in either direction.

## Summary of resolved unknowns

No `NEEDS CLARIFICATION` markers remain. All Technical Context fields below are resolved from the existing codebase (TypeScript/NestJS monorepo, Jest, no new dependency, no new storage).
