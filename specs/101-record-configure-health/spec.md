# Feature Specification: Record Health at Configure Time

**Feature Branch**: `101-record-configure-health`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "`configure` verifies the credential and throws the result away — record it (GitHub issue #326, epic #324)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The integrations page reflects what the product already verified (Priority: P1)

An administrator connects a cloud or telemetry provider (for example, AWS) through the setup wizard. The wizard's own verification step succeeds — the product actually contacted the provider and confirmed the credential works — before the connection is saved. Today, after that successful save, the integrations page shows the new connection with no health indicator at all, as if nothing had ever been checked. This story makes the page immediately show the connection as healthy, using exactly the verification the product just performed, instead of appearing unverified.

**Why this priority**: This is the core defect the story exists to fix — a real verification the product already has is silently discarded, leaving the administrator's most common path (connecting something new) with a worse displayed state than a connection nobody has touched in months.

**Independent Test**: Configure a connection for a provider whose credentials are verified before saving, using a credential known to be valid; immediately read the connection's health back and confirm it shows as recently and successfully checked, with no separate manual re-check action taken.

**Acceptance Scenarios**:

1. **Given** an administrator submits valid credentials for a provider that is verified before saving, **When** the connection is saved, **Then** the connection's health is immediately recorded as successful, timestamped from that same verification.
2. **Given** the connection from Scenario 1, **When** the administrator immediately views the integrations page, **Then** the connection displays as recently verified — never as "never checked."

---

### User Story 2 - A connection that was never actually checked keeps saying so (Priority: P1)

Not every provider is verified at configure time (some providers' setup doesn't include a live verification step). For those, the story must not invent a result. An administrator connecting one of these providers should continue to see an honest "never checked" state after saving — exactly what happens today — rather than a fabricated "healthy" status the product never earned.

**Why this priority**: The fix for User Story 1 is only trustworthy if it does not overreach. A system that shows "healthy" for a connection it never actually verified would be worse than showing nothing, because it would look authoritative while being wrong.

**Independent Test**: Configure a connection for a provider whose setup does not include verification before saving; confirm its health continues to read as never having been checked, both immediately after save and on a subsequent page load.

**Acceptance Scenarios**:

1. **Given** an administrator configures a provider whose setup does not verify credentials before saving, **When** the connection is saved, **Then** its health remains in the same "never checked" state it would have had before this feature existed.

---

### User Story 3 - Re-connecting an existing integration refreshes its health, not just its credentials (Priority: P2)

An administrator updates the credentials on a connection they configured previously (for example, rotating an API key through the same wizard). The update includes the same live verification step the original setup did. The connection's displayed health should reflect this newest check, not a stale result left over from whenever it was last manually checked or automatically swept.

**Why this priority**: Without this, an administrator who rotates credentials could be shown an old health result next to a brand-new credential, which is misleading in either direction — an old "failing" badge beside a credential that now works, or an old "healthy" badge that predates a credential that may not.

**Independent Test**: Configure a connection, then reconfigure the same connection with different (still valid) credentials; confirm the displayed health timestamp advances to reflect the second verification, not the first.

**Acceptance Scenarios**:

1. **Given** a connection that was previously configured and verified, **When** an administrator reconfigures it with new credentials that are also verified successfully, **Then** the connection's recorded health is replaced with the result of the newest verification.

---

### Edge Cases

- What happens when the credentials submitted fail verification? Nothing about today's existing behavior may change: no connection is saved, no credential is stored, and — new to this story — no health result is recorded either, since there is nothing to attach it to.
- What happens if an administrator configures a provider, that provider's setup did not include verification, and later a different mechanism (a manual check, or the scheduled sweep from the sibling story) verifies it for the first time? That later result must be recorded exactly as it always has been — this story only changes what happens at the moment of configuring, not any other health-recording path.
- What happens if the exact same credentials are re-submitted for an already-configured, already-healthy connection? The health record should still refresh to the newest check's timestamp, even though the outcome doesn't change — "recently re-confirmed" is meaningfully different information from "confirmed once, a while ago."

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: When a connection is successfully configured through a path that verifies its credentials before saving, the system MUST record that verification's outcome as the connection's health, using the exact same mechanism that already records a manually-triggered health check's outcome.
- **FR-002**: The recorded health outcome and its timestamp MUST come from the very verification that was performed as part of that configure action — not a separate, newly-triggered check.
- **FR-003**: The health record MUST be written only after the connection itself has been successfully saved; the system MUST NOT create a health record for a connection that was not saved.
- **FR-004**: When a connection is configured through a path that does NOT verify credentials before saving, the system MUST NOT record any health outcome — the connection's health must remain in its pre-existing, never-checked state.
- **FR-005**: When a configure action's verification step fails, the system MUST preserve all existing behavior exactly: no connection row is written, no credential is stored, and (newly explicit) no health record is written.
- **FR-006**: When an already-configured connection is reconfigured (its credentials replaced) through a path that verifies before saving, the system MUST overwrite the connection's previously recorded health with the outcome of the new verification, rather than leaving the prior result in place.
- **FR-007**: This feature MUST NOT alter the set of providers whose configuration includes credential verification, nor any other externally-observable behavior of configuring a connection besides the health record now being written — the acceptance/rejection of credentials on configure is unchanged.
- **FR-008**: This feature MUST NOT introduce a second mechanism for recording connection health; it uses the single existing recording mechanism already used by manual checks (and, from the sibling scheduled-sweep story, the automated sweep).

### Key Entities

- **Integration Connection**: An organization's configured credential for a specific external provider. Already carries a recorded health status and last-checked timestamp; this feature is the first source of those fields being populated at the moment of initial configuration, rather than only in response to a later, separate check.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator who successfully connects a credential-verified provider sees that connection reporting as recently and successfully verified on the very next view of the integrations page — with no additional action taken.
- **SC-002**: An administrator who connects a provider whose setup does not verify credentials continues to see that connection reporting as never checked — identical to today's behavior — with zero instances of a fabricated healthy or failing status.
- **SC-003**: A credential that fails verification during configuration results in the same outcome as today — no connection appears, and nothing about it (including no health entry) is recorded — in 100% of cases.
- **SC-004**: Reconfiguring an existing, already-verified connection with new, valid credentials updates its displayed health to reflect the moment of the newest verification, not the original one.

## Assumptions

- This feature only changes what happens at the moment a connection is configured (created or updated) through a verifying path; it does not change how health is displayed, how staleness is computed, or how automated re-verification works — those are separate, already-existing or separately-tracked (sibling story) concerns.
- "Verifies credentials before saving" refers to whatever set of providers already have that property today; this feature does not expand or contract that set.
- No new data field or storage location is introduced — the health outcome is recorded using the fields and mechanism that already exist for this exact purpose.
- The relevant verification result is already available in-process at the moment the connection is saved (it is what gates whether the save is allowed to proceed at all), so recording it costs no additional external call to the provider.
