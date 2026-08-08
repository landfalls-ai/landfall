# Feature Specification: Teams Comms Adapter — Promote Verify-Only to a Real Send Path

**Feature Branch**: `063-teams-send-adapter`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Teams: promote verify-only adapter to a real send path — `teams-adapter.ts` verifies by posting a test card but no product code ever sends through it. Register a Teams comms adapter in the same per-tenant, admin-gated chain as `SlackCommsAdapter`. Approved pages/status updates deliver as Teams cards when the tenant has Teams configured + real egress enabled; injection-safe rendering (same discipline as the Slack paging templates); simulation default preserved." (GitHub issue #219, part of Epic #197 "P1-5 · Notification channel breadth")

## User Scenarios & Testing *(mandatory)*

Landfall already drafts stakeholder status updates and on-call pages and gates every send through an approval-gated, dry-run-by-default egress (feature 009), and already delivers real Slack sends the same way once a tenant configures Slack credentials and explicitly turns on real egress (feature 028). A Microsoft Teams integration exists (`TeamsIntegrationAdapter`) but today it is verify-only: connecting Teams only proves the incoming webhook works by posting a one-off visible test card. No approved page or status update has ever actually been delivered to Teams. This feature closes that gap by promoting Teams to a send-capable channel using the exact same safe pattern already proven for Slack: real sends only when a tenant has both configured Teams **and** explicitly turned on real egress; everything else stays a labelled dry run.

### User Story 1 - An approved page or status update is delivered to Teams (Priority: P1)

As a tenant that uses Microsoft Teams (not Slack) for incident communication, I want an approved page or stakeholder status update to actually post to our configured Teams channel — so the team that lives in Teams gets the same real-time incident visibility Slack-using tenants already get.

**Why this priority**: This is the entire point of the story — without it, Teams remains a verify-only stub and every Teams-only tenant is paged through simulation only, i.e. paged nowhere. It is independently demonstrable and delivers the whole feature's value on its own.

**Independent Test**: Configure a tenant's Teams incoming-webhook credential, turn on real egress for that tenant, draft and approve a page or status update targeted at Teams, send it, and confirm a real HTTP call posts a Teams-renderable card to the configured webhook — and that the send is recorded as non-simulated.

**Acceptance Scenarios**:

1. **Given** a tenant with a verified Teams webhook configured and real egress enabled, **When** a drafted message is approved and sent to a Teams-targeted channel, **Then** the system posts a Teams-renderable card to that tenant's webhook and records the send as real (not simulated).
2. **Given** the same tenant, **When** the delivered card is inspected, **Then** it contains the same substantive content an equivalent Slack delivery would carry (the incident notice, dashboard link, and — for a page — the agent-onboarding snippet), formatted for Teams.
3. **Given** the Teams webhook call fails (non-2xx response or network error), **When** a send is attempted, **Then** the failure is recorded event-sourced (not silently dropped) and surfaced the same way an adapter failure is surfaced today.
4. **Given** a tenant with Teams configured, **When** an approved message targets a **different** channel type (e.g. Slack), **Then** the Teams adapter is not invoked for that message — each configured channel is only ever reached by messages actually targeted at it.

---

### User Story 2 - Teams sends stay simulated until a tenant explicitly opts in (Priority: P1)

As a platform operator, I want Teams delivery to remain a safe, clearly-labelled dry run for every tenant until that tenant has both configured a real Teams webhook **and** explicitly enabled real egress — so no tenant is ever surprised by an unannounced real post to their Teams channel, and a tenant that has only configured Slack (or nothing) is never silently switched to a live Teams call.

**Why this priority**: This is the safety invariant the whole feature depends on — it must hold from the first line of code, not be bolted on after US1 ships, and it mirrors the exact posture Slack already established (028's default-OFF real egress). Equal priority to US1 because shipping US1 without this is unacceptable.

**Independent Test**: With Teams unconfigured, or configured but real egress not enabled, attempt to send an approved message to a Teams-targeted channel and confirm it is delivered via the dry-run simulation path only, with no outbound HTTP call to any Teams webhook, and the result is clearly labelled simulated.

**Acceptance Scenarios**:

1. **Given** a tenant that has never configured Teams, **When** an approved message targets a Teams channel, **Then** the send falls through to the dry-run simulation adapter — no real webhook call is attempted.
2. **Given** a tenant that has configured a Teams webhook but has not explicitly enabled real egress, **When** an approved message targets a Teams channel, **Then** the send is still simulated, exactly as before this feature shipped.
3. **Given** a tenant that previously enabled real egress for Slack only, **When** that tenant has not separately configured a working Teams webhook, **Then** Teams sends for that tenant are still simulated (enabling egress for one provider never implicitly arms another).
4. **Given** real egress is enabled and Teams is configured, **When** the tenant later removes their Teams configuration, **Then** subsequent Teams-targeted sends immediately fall back to simulation rather than reusing a stale webhook.

---

### User Story 3 - Incident-derived text cannot corrupt or hijack the rendered Teams card (Priority: P2)

As a security-conscious operator, I want any incident-derived text (entity name, impact description, severity label) that ends up inside a Teams card to be rendered as inert display text — so an attacker-influenced or unusually-formatted incident field can't break the card's structure, inject misleading formatting, or make the card link/act somewhere the operator didn't intend.

**Why this priority**: Builds directly on the same discipline already shipped for Slack paging (`escapeUntrusted`); it is a hardening/safety story rather than the core delivery value, so it is next after the two P1s, but it must land before Teams delivery is considered production-ready.

**Independent Test**: Construct an incident whose entity name, impact text, or severity label contains characters meaningful to Teams' card/markdown rendering (e.g. markdown link syntax, asterisks, underscores, control characters) or oversized text, send an approved message through the real Teams path against a test webhook, and confirm the delivered card renders that content as plain, inert text — not as altered formatting, a hyperlink, or truncated/broken card JSON.

**Acceptance Scenarios**:

1. **Given** an incident whose entity/impact/severity text contains Teams-markdown-significant characters, **When** a page or status update is built and delivered, **Then** those characters are neutralized in the delivered card so they render as literal text, not live formatting or links.
2. **Given** the same untrusted text also contains control characters, **When** the card is delivered, **Then** the control characters are stripped rather than passed through.
3. **Given** untrusted text longer than the platform's existing per-field cap, **When** the card is delivered, **Then** it is truncated the same way the existing Slack paging template truncates, rather than producing malformed card JSON or an oversized request that the webhook rejects.
4. **Given** the fixed, non-user-authored parts of a message (e.g. the agent-onboarding snippet), **When** the card is delivered, **Then** those parts are passed through unmodified — sanitization applies only to untrusted, incident-derived fields, not to the whole message.

### Edge Cases

- **Webhook URL becomes invalid after configuration** (revoked/deleted in Teams): the send fails, is recorded as a failure event, and does not fall back to simulation silently mislabeled as a real attempt — the failure is honest about what was tried and what happened.
- **Multiple Teams channels for one tenant**: out of scope for this feature (Slack's own single-workspace-default posture is mirrored — no multi-connection Teams routing is introduced here); a tenant has at most one active Teams destination.
- **Teams and Slack both configured and real-egress-enabled for the same tenant**: each message is delivered to the provider matching its own targeted channel; configuring one provider never affects delivery to another.
- **A message with no Teams-shaped channel target reaches send() when only Teams is real-egress-enabled**: it is not claimed by the Teams adapter and continues down the existing adapter chain (falls through to simulation, as it does today for any unmatched channel).
- **Teams webhook is slow or times out**: treated as a send failure like any other transport error — recorded, surfaced, not retried automatically within the same send call (matches existing adapter failure handling).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a Teams comms adapter capable of delivering an approved, drafted message as a Teams-renderable card via a tenant's configured Teams incoming webhook.
- **FR-002**: The system MUST register the Teams comms adapter for a tenant only when that tenant has BOTH a working Teams webhook configured AND real egress explicitly enabled for that tenant — mirroring the existing Slack registration rule.
- **FR-003**: The system MUST preserve the existing dry-run simulation default: any tenant without both conditions in FR-002 satisfied MUST have Teams-targeted sends served by the simulation adapter, with no outbound call to any Teams webhook.
- **FR-004**: The system MUST distinguish, for routing purposes, messages targeted at a Teams destination from messages targeted at Slack or any other configured channel, so each configured provider only ever receives the sends actually meant for it.
- **FR-005**: The delivered Teams card MUST carry the same substantive content as the equivalent Slack delivery for that message kind (incident notice for a status update; incident notice + dashboard link + agent-onboarding snippet for a page), formatted appropriately for Teams.
- **FR-006**: The system MUST neutralize (escape and length-cap) any untrusted, incident-derived text before it is placed into a Teams card, using a discipline equivalent to the existing Slack paging template's `escapeUntrusted` — so incident data can never alter card structure, inject markdown/link formatting, or exceed a bounded length.
- **FR-007**: The system MUST NOT apply that same untrusted-text sanitization to the fixed, non-user-authored parts of a message (e.g. the agent-onboarding snippet), which continue to pass through verbatim as they do for Slack today.
- **FR-008**: A failed Teams send (non-2xx webhook response, network error, or timeout) MUST be recorded event-sourced as a failure and surfaced the same way any other adapter failure is today — never silently dropped and never silently downgraded to a false "sent" result.
- **FR-009**: Enabling real egress for one provider (e.g. Slack) MUST NOT implicitly enable real Teams delivery for a tenant that has not itself configured a working Teams webhook, and vice versa.
- **FR-010**: Removing or invalidating a tenant's Teams configuration MUST cause subsequent Teams-targeted sends for that tenant to fall back to the simulation adapter rather than continuing to use a stale credential.
- **FR-011**: The Teams send path MUST reuse the existing per-tenant credential-resolution and approval-gate mechanisms (draft → human approval → at-most-once send) unchanged — this feature adds a delivery adapter, not a new comms pipeline.

### Key Entities

- **Teams comms adapter**: the new send-capable implementation of the existing comms-adapter contract, parallel to `SlackCommsAdapter`; owns turning an approved outbound message into a Teams-card HTTP post against a tenant's configured incoming webhook.
- **Teams-targeted channel reference**: the value distinguishing "this message is meant for Teams" from Slack/other channels within the existing outbound-message model; used to route a send to the correct adapter.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A tenant that has configured Teams and enabled real egress sees 100% of subsequently approved messages targeted at Teams actually delivered to their real Teams channel (or honestly recorded as a failure if the webhook itself rejects the call) — none silently remain simulated.
- **SC-002**: A tenant that has not completed both configuration steps sees 100% of Teams-targeted sends remain simulated, with zero outbound calls to any Teams webhook, verified across the full matrix of "not configured", "configured, egress off", and "egress on for another provider only".
- **SC-003**: Every incident-derived field observed in a delivered (or test-harness-captured) Teams card renders as inert text for at least the same adversarial input set already used to validate the Slack paging template's injection safety, with zero cases of altered card formatting, an unintended link, or malformed card JSON.
- **SC-004**: A simulated Teams send and a real Teams send are each unambiguously labelled as such in the recorded outcome, with no case where a simulated send is reported as real or vice versa.

## Assumptions

- Teams delivery uses the existing `TeamsIntegrationAdapter`'s incoming-webhook transport (the credential is the webhook URL itself, as already implemented for verification) — this feature does not introduce a new Teams authentication mechanism.
- A tenant has at most one active Teams destination, matching the existing single-connection assumption `TeamsIntegrationAdapter` was built under; multi-connection Teams routing (paralleling feature 046's multi-connection work for other providers) is out of scope.
- "Real egress enabled" reuses the tenant's existing single real-egress posture/flag rather than introducing a new, Teams-specific toggle — a later, already-tracked story (per-provider/per-capability egress consent) may generalize this; this feature does not need to wait for it, matching how Slack's real egress shipped under the same shared flag.
- The Teams card format (simple MessageCard-style text vs. a richer Adaptive Card) is an implementation detail resolved during planning; the specification only requires that the delivered card is Teams-renderable and carries the content in FR-005.
- The fallback ordering between Teams, Slack, and email when several channels are configured for the same tenant is explicitly out of scope here (tracked by a sibling story on email paging); this feature only concerns whether a message already targeted at Teams is delivered for real or simulated.
