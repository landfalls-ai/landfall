# Feature Specification: Telemetry Integration Readable-Source Honesty

**Feature Branch**: `073-telemetry-readable-check`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Story #276 (epic #275, landfalls-ai/landfall): [Story][P1] A telemetry integration with no readable source must not present as usable — an operator connecting Coralogix (or any telemetry-capable provider) sees it configure and health-check green, but the diagnosis agent can never read from it because no read plugin exists for that source. The integrations surface must distinguish 'connected and readable' from 'connected but not readable', derived from the actual provider/plugin definitions rather than a hand-maintained list, without changing what is stored or what the agent is offered."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See the truth about a connected telemetry provider (Priority: P1)

An operator who administers Landfall's integrations connects a telemetry provider (for example Coralogix): they enter credentials, the connection verifies successfully against the real provider, and it is saved. Today the integrations page then shows the same "connected" status it would show for a provider the investigator can actually query — nothing distinguishes "the agent will use this during an incident" from "this is stored and verified but the agent has no way to query it." This story makes that distinction visible.

**Why this priority**: This is the core defect the epic exists to close. Every other consequence (wasted incident time, operator confusion, an agent that silently never uses paid-for telemetry) traces back to this one honesty gap at the surface an operator actually looks at.

**Independent Test**: Can be fully tested by configuring a telemetry-capable provider that has no read plugin (Coralogix, today) and confirming the integrations listing reports a status distinguishable from a fully-usable connection, with a reason an operator can act on — without touching any plugin code.

**Acceptance Scenarios**:

1. **Given** an organization with no integrations configured, **When** an operator configures and successfully verifies Coralogix, **Then** the integration is saved exactly as before (config persists, verification succeeds, secret is stored) and the integrations listing shows it as configured.
2. **Given** Coralogix is configured and verified for an organization, **When** the operator views the integrations listing, **Then** the entry is marked as "connected but not readable by the investigator" (or equivalent wording) rather than presented identically to a provider the agent can query, and the entry carries a human-readable reason.
3. **Given** a provider that both declares the telemetry capability and has a working read plugin (for example Datadog or CloudWatch), **When** the operator views the integrations listing, **Then** that entry is shown as fully connected and readable, with nothing suggesting a gap.
4. **Given** Coralogix is configured but currently failing its health check (bad/expired key), **When** the operator views the listing, **Then** the existing "failed" health status is still shown, and it remains distinguishable from the new "connected but not readable" status — these are different problems (a broken credential vs. no plugin at all) and must not be collapsed into one message.

---

### User Story 2 - The gap cannot silently reopen (Priority: P2)

A future engineer adds a new telemetry-capable adapter (or a new source-to-plugin mapping) without wiring up the read side. Today nothing catches this — the exact defect this story fixes was itself invisible until someone read the code by hand. This story adds a standing, automated guard so the same class of gap is caught before it reaches a customer.

**Why this priority**: Fixing the current instance (Coralogix) without a standing guard just delays the next occurrence of the same bug to the next adapter — the story's own design constraints call this out explicitly ("a hand-maintained list of known unreadable providers reproduces the same drift one layer up").

**Independent Test**: Can be fully tested by asserting, via an automated check that reads the real provider registry and the real source-resolution mapping, that every telemetry-declaring provider maps to a source with a working plugin — and confirming that check fails if a provider is added (or a mapping removed) that breaks the invariant.

**Acceptance Scenarios**:

1. **Given** the current shipped state (Coralogix declares `telemetry` with no plugin), **When** the standing check runs before this story's fix lands, **Then** it fails, proving it actually detects the defect rather than vacuously passing.
2. **Given** the fix from User Story 1 is in place, **When** the standing check runs, **Then** it passes because every telemetry-declaring provider now has an honest, correctly-reported readable/unreadable state.
3. **Given** a hypothetical future provider that declares `telemetry` but has no matching plugin, **When** the standing check runs, **Then** it fails, catching the regression automatically rather than relying on a human noticing.

---

### Edge Cases

- What happens when a provider health check is failing (bad credential) at the same time it has no read plugin? Both facts must be visible and distinguishable — "not readable" is a property of whether a plugin exists at all, not of whether the last health check passed (see US1 Scenario 4).
- What happens for a provider whose declared capability is `cloud` rather than `telemetry` (Azure, GCP)? Out of scope for this story — the epic treats that as a separate, weaker asymmetry addressed by its own follow-up stories; this story's derived-subset check is scoped to the `telemetry` capability only.
- What happens to an organization that configured Coralogix before this story shipped? Nothing about their stored configuration changes; the next time they (or anyone on their team) views the integrations listing, the corrected status is simply computed and shown — no migration, no re-entry of credentials.
- What happens if a provider later gains a read plugin (e.g., a future story ships the Coralogix plugin)? The "connected but not readable" status must disappear automatically the moment the plugin exists and is wired into the source-resolution mapping — the status is computed fresh each time, never cached as a fact about the provider.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST derive the set of providers that declare the `telemetry` capability from the live provider registry at read time, not from a separately maintained list.
- **FR-002**: The system MUST derive the set of sources that resolve to a working read plugin from the live source-resolution mapping at read time, not from a separately maintained list.
- **FR-003**: The system MUST determine, for every configured provider that declares the `telemetry` capability, whether it corresponds to a source with a working read plugin.
- **FR-004**: When a configured, successfully-verified telemetry-capable provider has no corresponding readable source, the integrations listing MUST report a status distinguishable from a fully connected-and-readable provider, accompanied by a reason a human can act on.
- **FR-005**: A telemetry-capable provider that does have a working read plugin MUST continue to be reported as fully connected with no such caveat.
- **FR-006**: Configuring, verifying, and persisting a telemetry provider's credentials (including Coralogix specifically) MUST behave exactly as it does today — this story changes only what is reported, never what is stored or how verification runs.
- **FR-007**: The set of sources offered to the diagnosis agent (the capability list used for discovery/querying) MUST remain unchanged by this story — a source with no read plugin MUST continue to never be offered to the agent.
- **FR-008**: The system MUST NOT introduce a new resolution-outcome value into the existing source-resolution refusal vocabulary (`not-configured` / `ambiguous` / `unknown-connection` / `unknown-source` / `invalid-config`); the new "connected but not readable" status is surfaced only at the configuration/listing surface, not as a sixth outcome of source resolution itself.
- **FR-009**: The in-code documentation asserting that a source absent from the source-resolution mapping "is not a telemetry source an organization can configure, and is therefore never offered" MUST be corrected to accurately describe the guarantee the shipped code provides once this story lands.
- **FR-010**: The system MUST include an automated check that asserts every provider declaring the `telemetry` capability maps to a source with a working read plugin, deriving both sets from their real definitions in code, and that fails when a future change reintroduces the gap.
- **FR-011**: The "connected but not readable" determination MUST apply generically to any provider declaring the `telemetry` capability that lacks a matching plugin — it MUST NOT be special-cased to the name "Coralogix" — so it continues to work correctly if Coralogix later gains a plugin or if a different provider ships without one.
- **FR-012**: The distinction between "connected but not readable" (no plugin exists for this source) and "connected but currently failing its health check" (a plugin exists but the last verification failed) MUST remain visible and separate; this story MUST NOT collapse the two into a single status.

### Key Entities

- **Telemetry-capable provider**: An integration adapter that declares the `telemetry` capability (e.g., Coralogix, Datadog, AWS/CloudWatch). Distinguished by whether it has a corresponding readable source.
- **Readable source**: A signals source that resolves, through the existing source-resolution mapping, to a working read plugin the diagnosis agent can query.
- **Readability status**: A computed (not stored) property of a configured provider connection — "connected and readable" or "connected but not readable" — shown on the integrations listing alongside the existing health status.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of telemetry-capable providers shown on the integrations listing carry an explicit, correct readable/not-readable indication — none are shown ambiguously.
- **SC-002**: An operator who has connected a telemetry-capable provider with no working read plugin sees a status other than plain "connected", with an actionable reason, in every case (not just for Coralogix by name).
- **SC-003**: A provider that declares a telemetry capability with no matching read plugin causes an automated pre-merge check to fail, so the defect this story fixes cannot silently reappear.
- **SC-004**: Every existing configure/verify/list flow for currently-configured providers (Coralogix included) continues to produce identical stored results before and after this change.
- **SC-005**: The diagnosis agent's advertised capability list for every organization is byte-for-byte unchanged by this story, verified by the existing regression suite for that behavior passing unmodified.

## Assumptions

- Scope is limited to the `telemetry` capability; the epic's weaker `cloud`-capability asymmetry (Azure, GCP) is explicitly out of scope and left to its own follow-up stories.
- "Readable" means resolves to a source with a registered plugin in the existing source-resolution mapping — it does not mean the connection is currently healthy; health (verification) status is an orthogonal, already-existing signal this story leaves untouched.
- No new database column, migration, or event type is needed: readability is derived at read time from the provider registry and the source-resolution mapping, both already in memory, so nothing needs to be persisted about it.
- The existing five-value source-resolution refusal vocabulary is unaffected; this story surfaces information at the configuration/listing surface only, not inside the resolution path the agent's queries go through.
- This story does not implement a Coralogix (or any other) read plugin — it only ensures the absence of one is reported honestly. Building the plugin is the separate, sibling story (#277).
