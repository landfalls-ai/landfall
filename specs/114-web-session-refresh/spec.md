# Feature Specification: Web Session Silent Refresh

**Feature Branch**: `114-web-session-refresh`
**Created**: 2026-08-14
**Status**: Draft
**Input**: User description: "The web app's browser session silently breaks on every user after 1 hour with no warning... extend the same already-proven, already-audited refresh mechanism the CLI already has (spec 104) to cover the web SPA's own session, so a person actively using the war room never sees a forced logout mid-incident. Platform-wide, not per-organization."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A long-running investigation never gets interrupted by a forced logout (Priority: P1)

A responder signs into Landfall and works an incident in the war room for longer than
an hour — reading the timeline, posting findings, uploading artifacts, chatting with
the agent. Today, at almost exactly the one-hour mark, every one of those actions
starts failing with an authentication error, and reloading the page throws them out
to the sign-in screen entirely — losing their place mid-incident. This must stop:
the session should renew itself in the background, invisibly, so the only limit on
how long someone can work is how long they choose to.

**Why this priority**: This is the entire feature, reproduced live and directly
observed this session: a real authenticated action (opening a shared artifact) failed
with `authentication_failed` at minute 65 of an otherwise normal session, and a page
reload did not recover — it hard-redirected to sign-in. This happens to every user,
in every organization, roughly once an hour, without exception.

**Independent Test**: Sign in, wait past the access token's lifetime while remaining
on the page, then perform any authenticated action (e.g. open an artifact, post a
message). It must succeed with no visible interruption and no re-entered credentials.

**Acceptance Scenarios**:

1. **Given** a person has been signed in and idle-but-open past the access token's
   lifetime, **When** they take any authenticated action, **Then** it succeeds
   transparently — no error shown, no redirect to sign-in, no re-entered credentials.
2. **Given** a person's session has silently renewed itself once already, **When**
   they continue working past a second expiry boundary, **Then** it renews again —
   this must work repeatedly, not just once.
3. **Given** an organization administrator revokes all sessions for their
   organization (an existing capability), **When** a signed-in member of that
   organization's browser next tries to renew its session, **Then** the renewal is
   refused and they are returned to sign-in — the same immediacy this revocation
   already guarantees for every other session today, not weakened by silent renewal
   existing.
4. **Given** a person's session belongs to no single pinned organization (an account
   that spans multiple organizations), **When** any other organization revokes all
   of ITS sessions, **Then** this person's session is unaffected — revocation stays
   scoped exactly as it already is today.
5. **Given** a person explicitly signs out, **When** their browser (or any other
   device that had the same session) subsequently tries to silently renew, **Then**
   the renewal is refused — signing out must durably end the session, not just clear
   what's visible on the one tab that clicked it.

### Edge Cases

- What happens if a renewal is attempted twice in quick succession (e.g. two browser
  tabs open to the same incident both notice the expiry around the same moment)? Only
  one may succeed with the ordinary "renew and continue" outcome; the system must not
  treat this as an attack and lock the person out of their own second tab.
- What happens if a renewal capability itself is somehow replayed by an attacker who
  captured an old value (e.g. from a shared computer's browser history)? It must be
  detected and treated as a compromise signal — the entire session lineage, not just
  the replayed attempt, is invalidated, matching how the same class of problem is
  already handled elsewhere in this product.
- What happens to a person's session if their account is removed from an organization
  they were pinned to mid-session? Out of scope for this feature (the existing session
  model does not react to a mid-session membership change today, and silent renewal
  does not need to change that — recorded as a pre-existing limitation, not introduced
  here).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow an authenticated web session to renew itself
  without requiring the person to re-enter credentials, before or immediately after
  the original session's expiry.
- **FR-002**: Session renewal MUST happen automatically and invisibly during normal
  use — no interruption, no visible prompt, no action required from the person.
- **FR-003**: Session renewal MUST be available uniformly to every organization on
  the platform — never a capability some organizations have and others don't.
- **FR-004**: A session pinned to a single organization (established via that
  organization's own sign-in method) MUST have its renewal refused, as a revocation,
  the moment that organization's "revoke all sessions" action has been taken —
  checked fresh at renewal time, never against a stale/cached signal.
- **FR-005**: A session NOT pinned to a single organization MUST be unaffected by any
  one organization's own revocation action — renewal continues to succeed exactly as
  it does today for a non-renewed session in the same situation.
- **FR-006**: A renewal capability MUST be single-use: once exercised, the value used
  becomes invalid, and a subsequent attempt to reuse it MUST be treated as a possible
  compromise and invalidate the entire chain of sessions descended from it, not merely
  refuse the one reuse attempt.
- **FR-007**: A person explicitly signing out MUST durably end their ability to
  silently renew — a device or tab that still holds the old renewal capability must
  not be able to use it afterward.
- **FR-008**: Renewal MUST NOT widen what the session is authorized to do relative to
  the original sign-in — the same organization pin (or absence of one) and the same
  authentication method carry forward unchanged.
- **FR-009**: The system MUST NOT change how long an initial session lasts before it
  first needs renewal — the fix is renewal itself, not a longer-lived initial session.
- **FR-010**: Renewal activity MUST be recorded in the same durable, reviewable record
  every other security-relevant session event already uses (mint, revoke, reuse
  detected) — an operator investigating a compromised account must be able to see it.

### Key Entities

- **Session renewal capability**: A credential distinct from the session itself,
  issued alongside it, that can be exchanged — once — for a fresh session plus a new
  renewal capability. Tied to the same person and (when applicable) the same
  organization pin as the session it renews. Never valid after it has been used once,
  after it expires on its own much longer timescale, or after an explicit sign-out.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of authenticated web sessions that remain open past the original
  session's expiry continue working with zero visible interruption, across
  repeated expiry boundaries (not just the first).
- **SC-002**: 0% of organizations experience a delay, beyond what already exists
  today, between an administrator revoking all sessions and a pinned member's
  session actually ending.
- **SC-003**: 100% of detected renewal-capability reuse attempts result in the full
  session chain being invalidated, verified across repeated tests.
- **SC-004**: 100% of explicit sign-outs durably prevent any later renewal attempt
  using that session's capability, from any device.
- **SC-005**: 0% regression in the existing CLI session-refresh capability (spec 104)
  — its own success criteria continue to pass unmodified.

## Assumptions

- "The web app" refers to the primary `apps/web` single-page application signed into
  via any of its existing native sign-in paths (password, magic-link, tenant-OIDC
  callback, invitation acceptance, incident share redemption, organization switch) —
  every path that currently ends in a session being established.
- The existing one-hour lifetime of a freshly-issued session is unchanged by this
  feature; renewal is what makes that short lifetime invisible to the person using
  the product, not something this feature trades away for a longer initial session.
- This feature does not change or introduce any new identity-provider integration
  (e.g. Keycloak) — it is entirely about renewing Landfall's own existing native
  session, regardless of which method originally established it.
- Per-organization opt-out or configuration of this capability is out of scope —
  it is a uniform platform capability, consistent with the existing design principle
  that the session's own shape does not vary by which credential established it.
