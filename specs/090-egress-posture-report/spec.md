# Feature Specification: Report the egress posture of every registered provider

**Feature Branch**: `090-egress-posture-report`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Report the egress posture of every registered provider, not two hardcoded ones (GitHub issue #303, epic #300). As an organization administrator checking whether our outbound notifications are actually wired up, I want the egress posture to tell me about every provider I connected, so that I can see the state of the eight providers the current response does not mention instead of concluding from a Slack-shaped answer that we are covered."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See every connected provider's egress posture, not just Slack and PagerDuty (Priority: P1)

An organization administrator who has connected one or more outbound notification providers (Teams, Telegram, Opsgenie, Slack, PagerDuty, or any provider added later) opens the egress posture check to confirm the organization's outbound notifications are actually wired up. Today the check only ever reports on Slack and PagerDuty; an administrator whose organization uses Teams or Telegram instead gets an answer that looks like "not configured" regardless of what they actually connected, and has no way to tell the difference between "nothing is connected" and "the wrong two providers are being asked about."

**Why this priority**: This is the entire defect the story exists to fix. Without it, roughly half of the connectable outbound providers are structurally invisible to the one surface whose job is to answer "are we covered" — an administrator can be fully misled about their own organization's readiness.

**Independent Test**: Can be fully tested by configuring a Teams-only tenant (no Slack, no PagerDuty credentials anywhere), reading its egress posture, and confirming the response reports Teams as configured — the exact case the current two-boolean shape cannot express. Delivers value on its own: an administrator finally gets a truthful answer regardless of which provider they connected.

**Acceptance Scenarios**:

1. **Given** an organization has configured Teams and nothing else, **When** an administrator reads the egress posture, **Then** the response includes an entry showing Teams as configured, distinct from a hardcoded Slack/PagerDuty-only answer.
2. **Given** an organization has connected several different providers across categories (a chat provider, a paging provider, a telemetry-only provider), **When** an administrator reads the egress posture, **Then** every one of them appears in the response with its own configured/not-configured state.
3. **Given** a new provider is registered in the system after this feature ships, **When** an administrator reads the egress posture, **Then** that provider appears in the response automatically, with no further code change to the response's data shape.
4. **Given** an organization has configured nothing at all, **When** an administrator reads the egress posture, **Then** every registered provider appears, each reported as not configured (never omitted).

---

### User Story 2 - Tell "not applicable" apart from "not configured" (Priority: P2)

An administrator sees a telemetry-only provider (one that reads metrics/logs but was never built to send outbound notifications) listed as part of the posture check and needs to know whether it is simply unconnected or whether it could never have counted toward outbound coverage in the first place — two different facts that both currently look identical ("not mentioned").

**Why this priority**: Without this distinction, adding every provider to the report (User Story 1) creates a new confusion it didn't have before: an administrator staring at "Datadog: not configured" might reasonably try to configure Datadog for outbound paging, when Datadog was never capable of sending anything. This priority is second because it depends on User Story 1's collection existing first, but it is what makes that collection trustworthy rather than merely complete.

**Independent Test**: Can be fully tested by reading the posture for an organization that has a telemetry-only provider configured and confirming its entry is distinguishable — by an explicit capability marker, not by omission or by looking identical to an unconfigured outbound-capable provider — from a genuinely unconfigured outbound-capable provider.

**Acceptance Scenarios**:

1. **Given** an organization has configured a telemetry-only provider, **When** an administrator reads the egress posture, **Then** that provider's entry is marked as configured but distinguishable as not outbound-capable.
2. **Given** an organization has NOT configured an outbound-capable provider, **When** an administrator reads the egress posture, **Then** that provider's entry is marked as not configured and as outbound-capable — a different combination from any telemetry-only entry.

---

### User Story 3 - Trust that checking posture never exposes a credential (Priority: P3)

An administrator (or an automated check acting on their behalf) needs to be able to read the egress posture freely — including during a secrets-backend outage — without that read ever becoming a new way to leak a credential or add a new way for the check itself to fail.

**Why this priority**: This is a safety property of the existing surface, not new functionality, so it is lowest priority as a standalone story — but it must hold for every entry the newly-expanded response adds, since expanding a response is exactly the kind of change that could accidentally start including something that was previously out of reach.

**Independent Test**: Can be fully tested by configuring a provider with a known secret value, reading the posture, and confirming the value (or any fragment of it, or a reference to where it is stored) never appears in the response; and by forcing the secrets backend to fail and confirming the posture still returns in full.

**Acceptance Scenarios**:

1. **Given** a provider is configured with a specific secret value, **When** an administrator reads the egress posture, **Then** neither that value, any fragment of it, nor a secret-manager reference to it appears anywhere in the response.
2. **Given** the secrets backend is unreachable, **When** an administrator reads the egress posture, **Then** the full posture is still returned (every registered provider, each with its configured/not-configured state).

---

### Edge Cases

- A provider that exists only for internal testing purposes (not a real outbound destination a customer would use) is still returned by the same registry-derived collection used for every other provider — the response is not allowed to develop a second, hand-maintained exclusion list, since that reintroduces the same drift risk this story exists to close for the two originally-hardcoded providers. It appears in the collection labeled distinguishably by its own declared name.
- A provider that is capable of more than one kind of outbound behavior (for example, a provider that both pages and reports on-call schedules) is reported with all of its declared capabilities, not just one.
- An organization that has never touched any provider configuration sees a full list of "not configured" entries, never an empty list — a report with nothing in it must never be mistaken for "not connected to the registry" or "endpoint unavailable."
- Two different organizations' posture checks never influence one another — one organization's connected providers must never appear, in any form, in another organization's response.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The egress posture response MUST include one entry for every provider registered in the system, not a fixed subset chosen in advance.
- **FR-002**: Each entry MUST be derived from the system's own registered-provider list at request time, such that a provider added to the system in the future appears in the response with no change to the response's data shape.
- **FR-003**: Each entry MUST report, at minimum: the provider's identity, its display name, whether the requesting organization has configured it, and the categories of outbound (or non-outbound) behavior it is declared capable of.
- **FR-004**: A provider whose declared capabilities do not include any outbound-notification category MUST be reported distinguishably from a provider that is outbound-capable but simply unconfigured — "not applicable" and "not configured" MUST be different, observable answers.
- **FR-005**: The response MUST NOT contain a credential, a fragment of a credential, or a reference to where a credential is stored (such as a secret-manager path), for any provider, under any configuration state.
- **FR-006**: Producing the response MUST NOT require reading from wherever credential secret values are stored — the response MUST be derivable entirely from already-non-secret, already-persisted configuration state.
- **FR-007**: The response MUST be fully returnable even when the secret-storage system is unreachable, since it never needs to be read for this response.
- **FR-008**: The response MUST remain scoped to the requesting organization — no other organization's configured providers, or lack thereof, may appear in it.
- **FR-009**: The two existing named fields the current response provides (an overall Slack-configured indicator and an overall PagerDuty-configured indicator) MUST continue to be present and correct, OR every consumer of the current response shape MUST be updated in the same change so that no caller is left reading a field that silently stopped being populated.
- **FR-010**: The existing overall "real egress enabled" indicator in the response MUST continue to reflect the same enablement logic it does today; this feature changes what is reported about individual providers, not the conditions under which sends are actually armed.
- **FR-011**: A provider that exists solely for internal testing/template purposes MUST still appear in the per-provider collection (per FR-001's "no hand-picked subset" requirement) but MUST be labeled in a way that makes it recognizably distinct from a genuine outbound-notification provider, so an administrator does not mistake it for a real, usable channel.

### Key Entities

- **Provider egress entry**: One registered provider's outbound-notification posture as seen by a single organization — its identity, display name, the categories of behavior it declares itself capable of, and whether that organization has configured it. Carries no credential material of any kind.
- **Egress posture response**: The full, organization-scoped collection of provider egress entries, plus the existing overall indicators (Slack-configured, PagerDuty-configured, real-egress-enabled) already returned today.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator whose organization has connected any registered provider — not only Slack or PagerDuty — can see that provider's configured status in the egress posture response, for 100% of currently-registered providers.
- **SC-002**: Adding a new provider to the system changes the egress posture response to include it automatically, verified without editing the response's data definition.
- **SC-003**: Zero credential values, fragments, or storage references appear in the egress posture response across every tested configuration state, including a forced secrets-backend failure.
- **SC-004**: The egress posture response is returned successfully in 100% of cases where the secrets backend is unavailable, with the same completeness as when it is available.
- **SC-005**: Existing automated checks and any current consumer of the egress posture response continue to pass unmodified, or are updated in the same change with no observed regression.
- **SC-006**: An administrator can distinguish, for every provider in the response, whether it is "not configured" or "not applicable to outbound notifications" without needing to consult anything outside the response itself.

## Assumptions

- "Provider" in this story means the same thing "registered adapter" means elsewhere in the integrations surface today — the full set already includes Slack, PagerDuty, Opsgenie, Telegram, Teams, Datadog, Coralogix, Azure, GCP, AWS, and an internal test/template provider; this story does not add or remove any provider from that set.
- The "categories of outbound (or non-outbound) behavior" a provider declares (chat-style messaging, paging, telemetry-reading, etc.) already exist as a per-provider declaration in the system today; this story surfaces that existing declaration rather than inventing a new classification scheme.
- The internal test/template provider (Edge Case above) is included in the response like any other registered provider rather than silently hidden, consistent with how the rest of the registered-provider list is already handled elsewhere in the system; it is labeled distinctly by its own already-existing display name rather than through a new hand-maintained exclusion list.
- This story changes what the posture-reporting surface *reports*. It does not change which providers are permitted to actually send a real outbound notification, nor how an administrator grants or revokes that permission — those are separately scoped, sibling efforts (GitHub issues #301, #302).
- No new way to reach this information is introduced; this story changes the content of an existing, already-admin-gated response.
- No web-application consumer of this response exists yet (the current UI does not read the egress posture endpoint), so this story has no user-interface component to update — its scope is the response shape and its automated-test consumers only.
