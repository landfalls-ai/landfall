# Feature Specification: Email Paging via Existing SMTP Mailer

**Feature Branch**: `065-email-paging-smtp`
**Created**: 2026-08-08
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#223, "Email paging via existing SMTP mailer" (part of Epic #197, P1-5 · Notification channel breadth — Teams, Telegram, email send paths)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An approved page reaches a responder by email (Priority: P1)

**As an** on-call responder whose tenant has not configured Slack, **I want** an approved page to arrive in my inbox with a way to join the incident, **so that** I am not left unreachable just because my organization has no chat integration configured.

**Why this priority**: This is the whole story. Without a working send path, email paging is not a real fallback — it is a form that silently drops the page. Everything else (ack link, header safety, fallback ordering) exists to make this one delivery trustworthy.

**Independent Test**: Draft and approve a page for a responder on a tenant with no Slack configured (or with the email channel explicitly targeted), send it, and verify an email arrives at the responder's address containing a working link into the incident's war room — fully testable against the existing draft → approve → send comms pipeline with a test SMTP sink, no other story required.

**Acceptance Scenarios**:

1. **Given** an approved page addressed to a responder's email channel, **When** the comms send path runs, **Then** an email is delivered (or, absent real-egress configuration, simulated) to that responder containing a link that opens the war room for the paging incident.
2. **Given** the incident has a human-readable display id and title, **When** the page email is composed, **Then** the email shows the human-readable incident id (never a raw UUID or internal identifier) and, when available, the title and severity — consistent with how the existing incident-invite email presents incident identity.
3. **Given** a page is approved and sent twice for the same paging round (a retried send), **When** both sends are processed, **Then** the responder is not paged twice in a way that violates the paging pipeline's existing per-round idempotency (feature 028's `{incident, responder, resolutionSeq}` key) — sending the same drafted message again does not draft or send a second, independent message.

---

### User Story 2 - The page email includes a one-click acknowledgement link (Priority: P2)

**As a** paged responder reading the email, **I want** an acknowledgement link in the same email, **so that** I can register "I've seen this" without first opening the war room.

**Why this priority**: Named explicitly in the story's acceptance criteria, and it is what makes the email channel a first-class peer of Slack (story #209 gives Slack a one-click ack link; email should not be a second-class page that only offers a join link). Ranked below User Story 1 because a working join link alone already delivers the core value — the story is genuinely useful without the ack link the moment the underlying acknowledgement mechanism (story #209) exists, and must not be blocked waiting on it.

**Independent Test**: With story #209's acknowledgement mechanism available, send a page email and verify it contains both a join link and a distinct acknowledgement link; clicking the acknowledgement link produces the same `oncall.page.acknowledged` event and idempotency behavior #209 defines for its other surfaces. Independently verifiable by asserting the email's rendered content and link targets without needing to click through in an integration test.

**Acceptance Scenarios**:

1. **Given** story #209's acknowledgement link mechanism is available at send time, **When** a page email is composed, **Then** the email includes both a join-the-room link and a separate one-click acknowledgement link, each clearly labeled.
2. **Given** the acknowledgement mechanism is not yet available (this story ships independently of #209's landing order), **When** a page email is composed, **Then** the email still contains a working join link and omits the acknowledgement link entirely rather than rendering a broken or placeholder one.
3. **Given** a responder clicks the acknowledgement link from the email, **When** the click is processed, **Then** it produces the identical `oncall.page.acknowledged` event and per-round idempotency behavior as the Slack and room acknowledgement paths defined in story #209 — no email-specific acknowledgement state exists.

---

### User Story 3 - Email is documented and behaves as the paging floor (Priority: P2)

**As a** platform operator configuring a new tenant, **I want** it to be documented and observably true that email paging works even when no chat channel is configured, **so that** every tenant has a working paging floor from day one, matching Opsgenie/PagerDuty parity.

**Why this priority**: The story explicitly calls out documenting fallback ordering as an acceptance criterion. This is lower priority than the send path itself because it is validation/documentation of behavior User Story 1 already provides, not new behavior — but it is what makes the guarantee trustworthy rather than incidental.

**Independent Test**: With a tenant that has no chat channel (Slack/Teams/Telegram) configured for any responder, page a responder and verify the send path resolves to the email channel without operator intervention; verify this ordering is stated in the comms/oncall documentation.

**Acceptance Scenarios**:

1. **Given** a tenant with no chat channel configured for a responder, **When** that responder is paged, **Then** the page is delivered by email without any special-case configuration being required.
2. **Given** a tenant does have a chat channel configured for a responder, **When** that responder is paged, **Then** the existing channel-resolution behavior (chat channel preferred) is unchanged by this story — email addition does not alter today's ordering for tenants that already have Slack.
3. **Given** the documentation for paging channels, **When** an operator reads it, **Then** it states plainly that email is the paging floor / fallback channel available to every tenant regardless of chat integration.

---

### Edge Cases

- What happens when the responder has no email address on record (e.g., a guest or partially-onboarded user) AND is not reachable on any other channel either? The responder is never targeted at the email channel in the first place (there is no address to build); paging falls back to the same simulated, clearly-labeled "unreachable" behavior that already applies today to a responder reachable by no channel at all — this is not a new failure state introduced by this story. What email delivery MUST NOT do, defensively, is ever attempt a send to an empty or malformed address if it is somehow invoked with one — that case fails closed with a recorded failure rather than sending to a bad address.
- What happens when the incident's title, severity, or entity contains characters that could break an email subject line or header (e.g., newlines, encoded header-injection sequences)? Those values must be sanitized into a single bounded line before reaching the subject header or any other header field, the same way the existing incident-invite email already sanitizes untrusted incident text.
- What happens when the tenant's real-egress posture for email is OFF (the default)? The send is simulated exactly like every other comms adapter's default behavior — nothing is actually delivered, and the response is clearly marked as simulated.
- What happens when SMTP delivery itself fails (transport error, bad credentials)? The failure is recorded as a `failed` outcome on the drafted message (mirroring how every other adapter failure is recorded today), not silently swallowed and not thrown uncaught.
- What happens when the same page email is opened and its join link clicked multiple times? Each click behaves like any other join-link click today (idempotent join, no duplicate side effects) — this story does not change join-link semantics.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST be able to deliver an approved page to a responder by email, reusing the existing SMTP transport already used for invite/reset email.
- **FR-002**: The email send path MUST participate in the existing draft → human-approval → send-at-most-once comms pipeline (feature 009) exactly as the Slack paging path does — an email page is never sent without having gone through approval.
- **FR-003**: The email page MUST be built from a template in `libs/email-templates`, consistent with the existing email design system (layout, components, tone) rather than a bespoke one-off message.
- **FR-004**: The page email MUST contain a working link that opens the war room for the paging incident (the same dashboard link already carried in the Slack paging notification).
- **FR-005**: The page email MUST present the incident using its human-readable identity (display id, title, severity as available) and MUST NOT expose a raw incident UUID or other internal identifier.
- **FR-006**: Any incident-derived free text used in the email (title, severity, entity, impact) MUST be sanitized to a single bounded line before it is interpolated into the subject header or any other email header field, so that no incident text can inject additional headers or otherwise malform the message.
- **FR-007**: When an acknowledgement-link mechanism (story #209) is available, the page email MUST include a one-click acknowledgement link that is distinct from the join link and produces the same `oncall.page.acknowledged` event and idempotency guarantees as #209's other ack surfaces (Slack, room). When that mechanism is not available, the email MUST still be sent with a working join link and no broken/placeholder acknowledgement link.
- **FR-008**: The email channel MUST be reachable as an ordinary comms-adapter target: the system MUST register an email-capable `CommsAdapter` (implementing the existing `libs/comms` adapter port) so paging can select it the same way it selects Slack.
- **FR-009**: Default posture MUST be simulation — no real email is sent unless the tenant has explicitly enabled real egress for the email channel, mirroring how real Slack egress is gated per-tenant today (feature 028/046).
- **FR-010**: A responder with no usable email address on file MUST NOT be targeted at the email channel at all (paging falls back to today's existing simulated "unreachable" behavior for such a responder, unchanged by this story). Defensively, the email send path MUST NOT ever attempt delivery to an empty or malformed address — if it is ever invoked with one, that MUST fail with a recorded failure, not a silent no-op and not an unhandled error that aborts the rest of the paging round.
- **FR-011**: An SMTP delivery failure MUST be recorded as a failed outcome on the drafted message, consistent with how other adapter failures are recorded in the comms event history.
- **FR-012**: The system MUST document that email is the paging floor/fallback channel available to every tenant regardless of whether a chat integration (Slack/Teams/Telegram) is configured, and that this story does not change channel-preference ordering for tenants that already have a chat channel configured.

### Key Entities

- **Page email**: A rendered `libs/email-templates` message (subject/text/html) representing one paging notification to one responder for one paging round; carries a join link and, when available, a distinct acknowledgement link. Not a new persisted entity — it is a projection of the existing `comms.message.*` timeline events (feature 009/028), the same as every other channel's page.
- **Email comms adapter**: A new `CommsAdapter` implementation (alongside the existing Slack adapter) that resolves an email-shaped channel target to an SMTP send via the existing mailer, gated by the same per-tenant real-egress posture pattern already used for Slack.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An approved page addressed to a responder's email is delivered (or, by default, simulated) without any additional manual step beyond the existing approve action.
- **SC-002**: A tenant with zero chat-channel configuration can still page every responder who has an email address on file — 100% of such responders remain reachable.
- **SC-003**: No incident-derived free text ever reaches an email header unsanitized — verified structurally (a test asserting header fields are always drawn from the bounded/sanitized helper, never raw incident state).
- **SC-004**: When story #209's acknowledgement mechanism is present, 100% of page emails include a working acknowledgement link; when it is absent, 0% include a broken or placeholder one.
- **SC-005**: Real email egress remains OFF by default for every tenant until an admin explicitly enables it — verified the same way feature 028's Slack real-egress default is verified today.

## Assumptions

- The existing SMTP transport (`apps/core-api/src/onboarding/mailer.service.ts`, backed by `AppConfigService.smtp`) is reused as-is; this story does not introduce a second mail transport or provider.
- The existing `libs/email-templates` layout/component system (as used by `incident-invite.ts`) is reused for the page template, including its existing untrusted-text sanitization helpers (e.g., single-line/length-bounded rendering) — no new sanitization primitive is introduced.
- "Real egress" gating for email follows the same per-tenant, admin-toggle-gated pattern the Slack `CommsAdapter` already uses (`IntegrationsService.isRealEgress`), extended to cover the email channel rather than replaced.
- Story #209 (page acknowledgement) may land before or after this story; this story's acknowledgement link is an additive, optional element of the email template that degrades gracefully (omitted, not broken) when #209's mechanism is not yet available — the two stories are not sequenced as a hard dependency in either direction, but User Story 2's acceptance scenarios assume #209 exists for the "link present" case.
- "Responder's email address" resolves from the same identity data source used elsewhere for a user's contact info (no new profile field is introduced by this story).
- No new persisted entity or migration is required — the page email is a rendering of existing paging/comms state, the same as the Slack paging notification.
