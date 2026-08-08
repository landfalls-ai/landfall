# Feature Specification: Telegram Comms Adapter — Promote Verify-Only to a Real Send Path

**Feature Branch**: `064-telegram-send-adapter`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Telegram: promote verify-only adapter to a real send path — `telegram-adapter.ts` only calls `getMe` today. Wire `sendMessage` through the draft→approve→send pipeline; `chatId` config field already exists. Approved pages deliver to the configured Telegram chat; missing `chatId` → honest not-configured, never a silent drop; simulation default preserved." (GitHub issue #220, part of Epic #197 "P1-5 · Notification channel breadth")

## User Scenarios & Testing *(mandatory)*

Landfall already drafts stakeholder status updates and on-call pages and gates every send through an approval-gated, dry-run-by-default egress (feature 009), and already delivers real sends the same way once a tenant configures credentials and explicitly turns on real egress — first for Slack (feature 028), then for Teams (sibling story #219, same pattern). A Telegram integration exists (`TelegramIntegrationAdapter`) but today it is verify-only: connecting Telegram only proves the bot token works by calling `getMe`. No approved page or status update has ever actually been delivered to Telegram, even though the `chatId` config field needed to address a send already exists on the integration's config schema. This feature closes that gap using the same proven pattern: real sends only when a tenant has both configured Telegram (bot token **and** a destination chat id) **and** explicitly turned on real egress; everything else stays a labelled dry run, and a tenant that configured a bot token but never supplied a chat id gets an honest "not configured" outcome rather than a broken or silently-dropped send.

### User Story 1 - An approved page or status update is delivered to the configured Telegram chat (Priority: P1)

As a tenant that uses Telegram for incident communication, I want an approved page or stakeholder status update to actually post to our configured Telegram chat — so the team that watches Telegram gets the same real-time incident visibility Slack- and Teams-using tenants already get.

**Why this priority**: This is the entire point of the story — without it, Telegram remains a verify-only stub and every Telegram-only tenant is paged through simulation only. Independently demonstrable and delivers the whole feature's value on its own.

**Independent Test**: Configure a tenant's Telegram bot token and chat id, turn on real egress for that tenant, draft and approve a page or status update targeted at Telegram, send it, and confirm a real call reaches the Telegram Bot API's `sendMessage` endpoint for the configured chat id — and that the send is recorded as non-simulated.

**Acceptance Scenarios**:

1. **Given** a tenant with a verified Telegram bot token and a configured chat id, and real egress enabled, **When** a drafted message is approved and sent to a Telegram-targeted channel, **Then** the system calls the Telegram Bot API to deliver the message text to that tenant's configured chat, and records the send as real (not simulated).
2. **Given** the same tenant, **When** the delivered message is inspected, **Then** it contains the same substantive content an equivalent Slack/Teams delivery would carry (the incident notice, dashboard link, and — for a page — the agent-onboarding snippet).
3. **Given** the Telegram API call fails (non-2xx / API error response), **When** a send is attempted, **Then** the failure is recorded event-sourced (not silently dropped) and surfaced the same way any other adapter failure is today.
4. **Given** a tenant with Telegram configured, **When** an approved message targets a **different** channel type (e.g. Slack or Teams), **Then** the Telegram adapter is not invoked for that message.

---

### User Story 2 - Telegram sends stay simulated — and a missing chat id is reported honestly, not silently dropped (Priority: P1)

As a platform operator, I want Telegram delivery to remain a safe, clearly-labelled dry run for every tenant until that tenant has genuinely completed Telegram configuration (a working bot token **and** a destination chat id) **and** explicitly enabled real egress — and if a tenant has a bot token but never supplied a chat id, I want that surfaced as an honest "not configured" state rather than a send that silently does nothing or throws an unexplained error.

**Why this priority**: This is the safety invariant the whole feature depends on, and it directly encodes the story's own acceptance criterion ("missing `chatId` → honest not-configured, never a silent drop") — a subtlety specific to Telegram, since `chatId` is an optional field on the existing config schema (used at verify-time only) but becomes load-bearing the moment sends are wired up. Equal priority to US1 because shipping US1 without this is unacceptable.

**Independent Test**: Exercise three configurations — no Telegram configured at all; a bot token configured but no chat id; a fully configured tenant with real egress not yet enabled — and confirm all three result in a simulated (or explicitly not-configured) outcome, with zero outbound Telegram API calls, and that the "bot token but no chat id" case is distinguishable in its recorded outcome from "nothing configured at all".

**Acceptance Scenarios**:

1. **Given** a tenant that has never configured Telegram, **When** an approved message targets a Telegram channel, **Then** the send falls through to the dry-run simulation adapter — no real API call is attempted.
2. **Given** a tenant that has configured a bot token but has NOT supplied a chat id, **When** an approved message targets a Telegram channel, **Then** the system records an honest not-configured outcome — it does not attempt a `sendMessage` call with an empty/undefined chat id, and it does not silently discard the message without any recorded outcome.
3. **Given** a tenant that has fully configured Telegram (bot token + chat id) but has not explicitly enabled real egress, **When** an approved message targets a Telegram channel, **Then** the send is still simulated.
4. **Given** a tenant that previously enabled real egress for Slack or Teams only, **When** that tenant has not separately configured Telegram, **Then** Telegram sends for that tenant are still simulated.
5. **Given** real egress is enabled and Telegram is fully configured, **When** the tenant later removes the chat id (or the whole Telegram configuration), **Then** subsequent Telegram-targeted sends immediately fall back to the not-configured/simulated outcome rather than reusing a stale value.

---

### User Story 3 - Delivered message text cannot be reinterpreted as formatting or markup (Priority: P3)

As a security-conscious operator, I want incident-derived text delivered to Telegram to always render as plain, literal text — so an incident field is never able to trigger unintended Telegram message formatting (bold/italic/links/code) or otherwise change how the message is interpreted, even if a future change to this code path is tempted to opt into Telegram's optional formatting modes.

**Why this priority**: Telegram's `sendMessage` API, unlike Slack and Teams, treats text as **plain and inert by default** — formatting only activates if the caller explicitly sets a `parse_mode` parameter. The safe behavior therefore comes largely "for free" from the platform, so this is a lower-priority hardening/documentation story rather than net-new defensive code, but it is still worth an explicit, tested guarantee so the safety property doesn't erode when someone later wants richer formatting.

**Independent Test**: Send an approved message whose incident-derived text contains characters meaningful to Telegram's optional Markdown/HTML formatting (e.g. `*bold*`, `_italic_`, `` `code` ``, `<b>html</b>`) through the real Telegram path against a test double for the Bot API, and confirm the call is made without any `parse_mode` parameter (or with one whose semantics still keep those characters literal), and control characters are stripped and length is capped consistently with the platform's existing untrusted-text discipline.

**Acceptance Scenarios**:

1. **Given** incident-derived text containing Telegram Markdown/HTML-significant characters, **When** the message is delivered, **Then** the Telegram API call is made in a way that renders those characters as literal text, not live formatting.
2. **Given** the send path is later modified, **When** it is reviewed, **Then** a structural test fails if a `parse_mode` is introduced without an accompanying escaping strategy for untrusted text — so this guarantee cannot silently regress.
3. **Given** untrusted text longer than Telegram's message-length limit, **When** the message is delivered, **Then** it is truncated to a safe length rather than causing the API call to fail outright.
4. **Given** the fixed, non-user-authored parts of a message (e.g. the agent-onboarding snippet), **When** the message is delivered, **Then** those parts are passed through unmodified.

### Edge Cases

- **Bot token becomes invalid after configuration** (revoked in Telegram): the send fails, is recorded as a failure event, and does not fall back to simulation silently mislabeled as a real attempt.
- **Multiple Telegram chats for one tenant**: out of scope for this feature (mirrors Teams' single-destination posture) — a tenant has at most one configured default chat id.
- **Telegram, Slack, and Teams all configured and real-egress-enabled for the same tenant**: each message is delivered to the provider matching its own targeted channel; configuring one provider never affects delivery to another.
- **A message with no Telegram-shaped channel target reaches send() when only Telegram is real-egress-enabled**: it is not claimed by the Telegram adapter and continues down the existing adapter chain (falls through to simulation, as today for any unmatched channel).
- **Telegram API returns a rate-limit response**: treated as a send failure like any other transport/API error — recorded, surfaced, not silently retried within the same send call.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a Telegram comms adapter capable of delivering an approved, drafted message as plain text via the Telegram Bot API's message-send operation, addressed to a tenant's configured chat id.
- **FR-002**: The system MUST register the Telegram comms adapter for a tenant only when that tenant has a working bot token **AND** a configured chat id **AND** real egress explicitly enabled for that tenant — mirroring the existing Slack/Teams registration rule.
- **FR-003**: The system MUST preserve the existing dry-run simulation default: any tenant without all three conditions in FR-002 satisfied MUST have Telegram-targeted sends served by the simulation adapter (or an explicit not-configured outcome per FR-004), with no outbound call to the Telegram API.
- **FR-004**: When a tenant has a bot token configured but no chat id, the system MUST record an honest, distinguishable "not configured" outcome rather than attempting a `sendMessage` call with a missing chat id, and rather than silently discarding the message with no recorded outcome at all.
- **FR-005**: The system MUST distinguish, for routing purposes, messages targeted at a Telegram destination from messages targeted at Slack, Teams, or any other configured channel.
- **FR-006**: The delivered Telegram message MUST carry the same substantive content as the equivalent Slack/Teams delivery for that message kind (incident notice for a status update; incident notice + dashboard link + agent-onboarding snippet for a page).
- **FR-007**: The system MUST deliver message text to Telegram in a way that renders as literal, non-formatted text by default — the send path MUST NOT set a Telegram `parse_mode` unless it also applies an escaping strategy equivalent in spirit to the platform's existing untrusted-text discipline (`escapeUntrusted`/its Teams analogue).
- **FR-008**: Untrusted, incident-derived text placed into a Telegram message MUST be stripped of control characters and capped at a safe length before being sent, independent of whether `parse_mode` is used.
- **FR-009**: A failed Telegram send (non-2xx/API error response, network error, or timeout) MUST be recorded event-sourced as a failure and surfaced the same way any other adapter failure is today.
- **FR-010**: Enabling real egress for one provider (Slack or Teams) MUST NOT implicitly enable real Telegram delivery for a tenant that has not itself completed Telegram configuration, and vice versa.
- **FR-011**: Removing or invalidating a tenant's Telegram configuration (bot token or chat id) MUST cause subsequent Telegram-targeted sends for that tenant to fall back to the simulation/not-configured outcome rather than continuing to use a stale value.
- **FR-012**: The Telegram send path MUST reuse the existing per-tenant credential-resolution and approval-gate mechanisms (draft → human approval → at-most-once send) unchanged.

### Key Entities

- **Telegram comms adapter**: the new send-capable implementation of the existing comms-adapter contract, parallel to `SlackCommsAdapter` and sibling story #219's `TeamsCommsAdapter`; owns turning an approved outbound message into a Telegram Bot API `sendMessage` call for a tenant's configured chat id.
- **Telegram-targeted channel reference**: the value distinguishing "this message is meant for Telegram" from Slack/Teams/other channels within the existing outbound-message model.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A tenant that has fully configured Telegram (bot token + chat id) and enabled real egress sees 100% of subsequently approved messages targeted at Telegram actually delivered (or honestly recorded as a failure if the Telegram API itself rejects the call) — none silently remain simulated.
- **SC-002**: A tenant that has not completed full configuration sees 100% of Telegram-targeted sends remain simulated or explicitly not-configured, with zero outbound calls to the Telegram API, verified across the matrix: "nothing configured", "bot token only, no chat id", "fully configured, egress off", and "egress on for another provider only".
- **SC-003**: A tenant with a bot token but no chat id gets an outcome distinguishable from "Telegram never touched at all" in 100% of attempts — i.e. the "not configured because of a missing chat id" case is never indistinguishable from total silence.
- **SC-004**: Every adversarial Telegram-formatting-significant input used in testing renders as literal text with zero cases of unintended live formatting, verified against the same adversarial input class already used to validate sibling story #219's Teams injection-safety tests.

## Assumptions

- Telegram delivery uses the existing `TelegramIntegrationAdapter`'s bot-token transport (already implemented for `getMe` verification) — this feature does not introduce a new Telegram authentication mechanism.
- A tenant has at most one configured default chat id, matching the existing single-`chatId`-field assumption already present on `TelegramIntegrationAdapter`'s config schema; multi-chat routing is out of scope.
- "Real egress enabled" reuses the tenant's existing single real-egress posture/flag rather than introducing a new, Telegram-specific toggle — consistent with how Slack (028) and Teams (sibling story #219) both shipped under the same shared flag; a later, already-tracked story (per-provider/per-capability egress consent, #301–#303) may generalize this.
- The Telegram send is plain-text by default (no `parse_mode`); this specification does not require adding rich formatting (bold/links) as a feature — only that IF formatting is ever added, it must come with an escaping strategy (FR-007).
- The fallback ordering between Telegram, Slack, Teams, and email when several channels are configured for the same tenant is out of scope here (tracked by sibling story #223, email paging); this feature only concerns whether a message already targeted at Telegram is delivered for real or simulated.
