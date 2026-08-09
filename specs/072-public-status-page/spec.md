# Feature Specification: Public Status Page + Subscribers

**Feature Branch**: `072-public-status-page`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Public status page fed by approved updates + subscribers" (Story #241, Epic #204)

## Research grounding (read before planning)

This is genuinely new work — unlike sibling story #205, no prior implementation
exists. It rides an existing mechanism cheaply rather than inventing one:

- Feature 009's comms pipeline (`apps/core-api/src/comms/`) already has an
  event-sourced, per-incident **draft → human-approve → gated-send** flow for
  stakeholder updates (`CommsService.draft/approve/send`, events
  `comms.message.drafted/approved/sent/failed`). `approve()` requires a human
  session (`req.user.sub`) — an agent cannot approve a stakeholder message.
- "Send" in that pipeline specifically means "pushed through an external
  adapter" (Slack, a webhook mock, or the always-present dry-run simulation
  adapter) — it is not a general "make this visible" action, and no adapter
  today writes to a public destination.
- `Organization` already carries a precedent for an admin-toggleable,
  default-OFF per-org feature flag stored as a plain column
  (`guestJoinEnabled`), and a precedent for reusing a single-use hashed token
  for an email-driven confirm flow (`PasswordResetToken`:
  `email`/`tokenHash`/`expiresAt`/`consumedAt`).
- `MailerService` (`apps/core-api/src/onboarding/mailer.service.ts`) is a
  shared, already-adopted outbound-mail transport that only accepts a
  `RenderedEmail` from `@landfall/email-templates` — no caller composes a raw
  email — so new subscriber emails render through that library, not ad hoc.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A visitor reads an organization's public status without an account (Priority: P1)

As a customer, prospect, or anyone the organization has pointed at its status
page, I want to see the organization's recent, approved incident updates
without signing in, so that I can tell whether a problem I'm experiencing is
known and being worked, without needing to be a Landfall user.

**Why this priority**: This is the feature's entire reason to exist — a
public page with nothing to show is not a status page. Every other story
depends on there being approved content to show.

**Independent Test**: With status-page enablement on for a scratch
organization and at least one comms message drafted, approved, and marked for
public visibility, an unauthenticated request to the org's public status URL
returns that update; before approval, the same request returns nothing for
it.

**Acceptance Scenarios**:

1. **Given** an organization has enabled its public status page and a
   stakeholder comms message has been drafted and marked for public
   visibility but not yet approved, **When** an unauthenticated visitor loads
   the status page, **Then** that message does not appear.
2. **Given** the same message has since been approved by a human, **When**
   the visitor reloads the page, **Then** the message appears with its
   approved text, a timestamp, and no incident id, internal severity code, or
   any other raw incident field the author did not put in the approved text.
3. **Given** an organization has never enabled its public status page (or
   does not exist), **When** a visitor requests its status URL, **Then** the
   response is byte-identical whether the org is unknown or simply hasn't
   opted in — never distinguishing "no such org" from "org exists but has
   this off."
4. **Given** the visitor makes repeated rapid requests, **When** the request
   rate exceeds a sane per-IP threshold, **Then** further requests are
   rejected with a rate-limit response rather than degrading the service for
   everyone, and a normal single visitor's page load is unaffected.

---

### User Story 2 - An admin decides which comms updates are public, and turns the page on (Priority: P1)

As an organization admin, I want to explicitly opt my organization into a
public status page and mark specific stakeholder updates as intended for
that public audience, so that nothing becomes publicly visible by accident
and I control the organization's public narrative during an incident.

**Why this priority**: Without an explicit admin opt-in and an explicit
per-message public-visibility marker, this feature is a data-leak risk, not a
trust-building one — this story is what keeps User Story 1 safe.

**Independent Test**: An admin can enable the status page for an org via the
existing admin settings surface and see the setting persist and reflect back
via a read endpoint, independent of any comms message existing yet.

**Acceptance Scenarios**:

1. **Given** an organization has never enabled its public status page,
   **When** an admin enables it, **Then** the organization's public status
   URL starts serving (an empty page, if nothing has been approved for public
   visibility yet) and a non-admin member cannot toggle this setting.
2. **Given** a stakeholder comms message is drafted for an incident, **When**
   the drafting participant marks it as intended for the public status page
   (as opposed to an internal-only or Slack-bound message), **Then** that
   intent is recorded and does not change any other behavior of the existing
   draft/approve/send flow for that message.
3. **Given** an admin disables the public status page after it was on,
   **When** a visitor requests the status URL, **Then** they get the same
   response as an org that never enabled it (Scenario 3 of User Story 1) —
   previously-approved public content is not still servable through the
   disabled toggle.

---

### User Story 3 - A subscriber gets emailed when a new public update is approved (Priority: P2)

As a customer who wants to be told about status changes without checking the
page, I want to subscribe my email address, confirm it, and receive an email
whenever a new update is approved for public visibility, so that I don't have
to poll the page myself, and can stop receiving mail whenever I choose.

**Why this priority**: Named explicitly in the acceptance criteria, and adds
real value, but the page itself (User Story 1) is useful without it — a
visitor can always just look.

**Independent Test**: Subscribing an email address, confirming it via the
emailed link, then approving a new public-visibility comms message for that
org results in exactly one notification email to that address; unsubscribing
stops further email without needing to delete the underlying history.

**Acceptance Scenarios**:

1. **Given** a visitor submits an email address to subscribe, **When** they
   have not yet clicked the confirmation link sent to that address, **Then**
   they receive no status-update notifications — an unconfirmed subscription
   is inert.
2. **Given** a visitor confirms their subscription, **When** a new comms
   message is approved for public visibility on that organization, **Then**
   they receive exactly one email containing that update, and re-approving or
   re-reading the same message does not send a second email for it.
3. **Given** a confirmed subscriber clicks their unsubscribe link, **When**
   another update is later approved, **Then** they receive no further email,
   and clicking an already-used or unrelated unsubscribe link produces no
   observable difference in behavior (no confirmation of whether an address
   was ever subscribed at all — never an email-enumeration channel).
4. **Given** the same email address is submitted twice for the same
   organization, **When** the second submission arrives before the first is
   confirmed, **Then** at most one active subscription and one pending
   confirmation exist for that (organization, email) pair — never duplicate
   notification emails for one address.

### Edge Cases

- What happens when a comms message marked for public visibility is later
  quarantined/retracted at the source (an incident-level correction)? Out of
  this story's v1 scope (no retraction/edit mechanism is asked for in the
  acceptance criteria) — recorded as a known follow-up, not silently ignored:
  the public page shows what was approved, as-is, matching how a real status
  page's history behaves.
- What happens if the organization that owns a subscriber's pending
  confirmation is deleted, or disables its status page, before the
  subscriber confirms? The confirmation link should still resolve (confirming
  an inert subscription is harmless) but no notification is ever sent while
  the org's status page is disabled — covered by User Story 2's Scenario 3
  behavior applying uniformly to the notification path too.
- What happens to the rate limiter under a legitimate traffic spike (e.g. the
  org's own real outage driving visitors to the status page)? The limit is
  per-IP, not global, and generous enough that a single visitor refreshing
  during an outage is not the target — the target is automated scraping/abuse
  (see FR for the concrete threshold).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST expose a public, unauthenticated read surface
  per organization showing only comms messages that have (a) been marked by
  their author as intended for public visibility, AND (b) been approved by a
  human — both conditions required, neither alone sufficient.
- **FR-002**: The public read surface MUST NOT expose any incident field
  beyond what is contained in the approved message text itself and its
  approval timestamp — no incident id, no severity, no entity name, no
  participant identity, no raw UUID of any kind (consistent with this
  platform's existing never-a-raw-UUID identity discipline).
- **FR-003**: The public read surface MUST be gated by an explicit, per-org,
  admin-controlled, default-OFF opt-in setting. While the setting is off (or
  the organization does not exist), a request MUST receive a byte-identical
  response to any other disabled/unknown organization — no enumeration
  channel for organization existence.
- **FR-004**: Only an organization admin MAY change the public-status-page
  opt-in setting; the existing admin-permission gate this platform already
  uses for comparable settings (e.g. guest-join) MUST be reused, not
  reimplemented.
- **FR-005**: The system MUST let the drafting participant mark a stakeholder
  comms message as intended for public visibility at draft time, without
  changing the behavior of the existing draft/approve/send flow for messages
  not so marked.
- **FR-006**: The public read surface MUST be rate-limited per client and
  MUST declare itself cacheable (an explicit caching directive), since it is
  unauthenticated and its content changes only on a human approval action,
  not continuously.
- **FR-007**: The system MUST let a visitor submit an email address to
  subscribe to an organization's public updates, and MUST require
  confirmation (a single-use, time-limited confirmation link delivered by
  email) before that address receives any notification.
- **FR-008**: The system MUST send at most one notification email per
  confirmed subscriber per newly-approved public-visibility comms message —
  never a duplicate for the same message, never a notification for an
  unconfirmed or unsubscribed address.
- **FR-009**: The system MUST let a subscriber unsubscribe via a link
  requiring no authentication beyond possessing that link, and unsubscribing
  MUST NOT reveal whether the underlying address was ever subscribed (an
  already-unsubscribed or bogus link produces the same outward response as a
  successful one).
- **FR-010**: Submitting the same (organization, email) pair more than once
  before confirmation MUST NOT create more than one active pending
  confirmation or result in more than one notification email per approved
  update once confirmed.
- **FR-011**: No notification email MAY be sent for an organization whose
  public-status-page setting is currently off, even if it was on when the
  underlying message was approved.

### Key Entities *(include if feature involves data)*

- **Public status setting** (extends `Organization`): a per-org boolean
  opt-in for whether the public status page and subscriber notifications are
  active. Off by default.
- **Public-visibility marker** (extends the existing comms message shape): a
  per-message flag, set at draft time, distinguishing "intended for the
  public status page" from every other existing message kind/channel; does
  not replace or alter the existing approve/send state machine.
- **Status Page Subscriber**: one row per (organization, email) — pending or
  confirmed, with the tokens needed to confirm or unsubscribe without
  authentication, and enough state to guarantee FR-008/FR-010's at-most-once
  notification guarantee.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An unauthenticated visitor can load an opted-in organization's
  status page and see its most recent approved public update within a normal
  page-load time, with no sign-in step anywhere in the path.
- **SC-002**: 100% of fields returned by the public read surface trace to
  either the approved message text or its timestamp — verified structurally
  (no incident-scoped raw data model is reachable from the public code path).
- **SC-003**: A subscriber who confirms receives exactly one email per
  newly-approved public update, verified by an automated test that approves
  the same message object twice (e.g. a retry) and asserts exactly one email
  was sent.
- **SC-004**: An organization that has never opted in, and one that opted in
  and later opted out, are indistinguishable to an outside visitor — verified
  by an automated test asserting byte-identical responses across "never
  existed", "exists, opted out", and "exists, never opted in".
- **SC-005**: A sustained burst of requests from a single source is rejected
  before it can degrade the page for other visitors, while a normal visitor's
  single request always succeeds.

## Assumptions

- "Approved" (not "sent") is the gate for public visibility. This platform's
  existing `send()` step specifically means "pushed through an external
  adapter" (Slack, webhook, or simulation) — the public status page is
  Landfall's own read surface, not an external system Landfall pushes
  content to, so requiring a message to also be "sent" (which would today
  route it through the dry-run simulation adapter, since no adapter claims a
  public-status channel) would conflate two different meanings of
  "delivered" and add a confusing, unnecessary extra step for something that
  is really just "is this approved for this audience." Approval is already
  the human-in-the-loop gate (Principle V) this feature needs.
- The public-visibility marker is a new reserved value alongside the
  existing free-text `channel` field the comms draft API already accepts
  (e.g. a distinguished channel value), not a new top-level field — reusing
  the existing discriminator rather than adding a second one that could
  disagree with it.
- Component/uptime modeling is explicitly out of scope for v1, per the
  epic's own text ("deliberately minimal") — the page is a reverse-
  chronological feed of approved updates, not a status-per-component grid.
- No SMS, Slack-channel, or RSS subscription channel is in scope — email
  only, per the acceptance criteria's explicit "email subscriber list."
- Existing outbound mail infrastructure (`MailerService` +
  `@landfall/email-templates`) is reused for confirmation and notification
  emails; no new mail-sending mechanism is introduced.
- This story does not require a real-time (WebSocket/SSE) status page —
  visitors load or refresh the page; "notify on new approved update" is
  satisfied by email, not a live-updating page, consistent with the epic's
  "minimal v1" framing.
